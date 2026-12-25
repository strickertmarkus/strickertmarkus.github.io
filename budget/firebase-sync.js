/**
 * Firebase Realtime Sync Module v10
 * 
 * Syncs localStorage keys to Firebase Realtime Database for multi-device updates.
 * Self-contained: does NOT depend on indexeddb-fallback.js.
 * Realtime listeners for the keys this page uses, plus polling as a fallback:
 *   - Reads from Firebase every 3s while the WebSocket is down, every 30s while it is up
 *   - Checks localStorage every 1s for changes to push (local → remote)
 * Nothing polls while the page is hidden. The polling avoids depending on
 * monkey-patching localStorage.setItem, which fails silently on iOS Safari.
 *
 * Unsent edits survive a closed app: the value an edit started from is kept in
 * localStorage ('fb_pending_v1:<key>') until the server has confirmed the edit, and
 * every push is a three-way merge in a transaction, so changes made on another
 * device in the meantime are kept.
 */

let firebaseInitialized = false;
let authReady = false;
let authUser = null;
let db = null;
let syncEnabled = true;
const syncQueue = {};      // key -> debounce timer of a push that has not started
const pushing = {};        // key -> true while a transaction runs
let remotePollTimer = null;
let localPollInterval = null;
let remotePolling = null;
let lastRemotePollAt = 0;
// True while the realtime WebSocket is up (Firebase '.info/connected'). Polling is then only a slow safety net.
let realtimeConnected = false;
const lastKnownValues = {};
// Keys whose server value was actually read this session. A key the first load never
// reached (e.g. the request failed) is not pushed from the local copy, which may be old.
const remoteCheckedKeys = new Set();
const isDailyPlannerPage = /\/daily-planner(?:\/|$)/i.test(window.location.pathname);
const isShoppingPage = /\/(?:budget\/)?shopping\.html$/i.test(window.location.pathname);
console.log('[Firebase] firebase-sync.js v10 loaded');

// Save REAL localStorage methods before any monkey-patching.
const _realSetItem = localStorage.setItem.bind(localStorage);
const _realGetItem = localStorage.getItem.bind(localStorage);
const _nativeStorageGetItem = Storage.prototype.getItem;
const _nativeStorageSetItem = Storage.prototype.setItem;

const EXERCISE_KEYS = [
  'ex_wk',
  'ex_goals',
  'ex_templates',
  'ex_weekTemplates',
  'ex_plannedSessions',
  'ex_weekPlans',
  'ex_prs',
  'ex_plan',
  'ex_vo2',
  'ex_hiddenExerciseNamesV1',
  'ex_gyms'          // gym profiles and their equipment (exercise explorer programme filter)
];
const isPulseFieldPage = /\/training-pulse-field\.html$/i.test(window.location.pathname);
const isExercisePage = /\/(?:exercise|training-pulse-field)\.html$/i.test(window.location.pathname);
const requestedExerciseUser = new URLSearchParams(window.location.search).get('user');
const exerciseUser = requestedExerciseUser && requestedExerciseUser.toLowerCase() === 'maja' ? 'maja' : 'markus';

function scopedExerciseKey(key) {
  if (!isExercisePage || !EXERCISE_KEYS.includes(key)) return key;
  return exerciseUser === 'maja' ? `${key}_maja` : key;
}

function logicalExerciseKey(key) {
  if (!isExercisePage || exerciseUser !== 'maja' || !key.endsWith('_maja')) return key;
  const baseKey = key.slice(0, -5);
  return EXERCISE_KEYS.includes(baseKey) ? baseKey : key;
}

// Scope exercise storage before exercise.html's inline script runs. Markus keeps the
// original keys; Maja receives a completely separate *_maja data set.
Storage.prototype.getItem = function(key) {
  const stringKey = String(key);
  if (this !== localStorage) return _nativeStorageGetItem.call(this, stringKey);
  const mappedKey = scopedExerciseKey(stringKey);
  if (!SYNC_KEYS.includes(mappedKey)) return _nativeStorageGetItem.call(this, mappedKey);
  const value = mappedKey in heldValues ? heldValues[mappedKey]
    : mappedKey in unsavedValues ? unsavedValues[mappedKey]
    : _nativeStorageGetItem.call(this, mappedKey);
  seenValues[mappedKey] = value;
  return value;
};

const firebaseConfig = window.FIREBASE_CONFIG || {
  apiKey: "AIzaSyCgGL762gcglRpix4-akfP7NydFj5ChxfM",
  authDomain: "frick-budget.firebaseapp.com",
  projectId: "frick-budget",
  storageBucket: "frick-budget.firebasestorage.app",
  messagingSenderId: "231130144804",
  appId: "1:231130144804:web:49ad446a858c585d2838b1",
  databaseURL: "https://frick-budget-default-rtdb.europe-west1.firebasedatabase.app"
};

const SYNC_KEYS = isDailyPlannerPage ? [] : [
  "budgetTracker",
  "budgetTracker_maja",
  "savingsGoals",
  "savingsGoals_maja",
  "familjebudget_data",
  "home_transfer_income_v1",
  "darkMode",
  "sh_lists",
  "sh_saved_templates",
  "sh_active_template_id",
  "sh_header_title",
  "sh_store_places",      // where items go in each shop, learned from dragging (shopping-store-sort-v1.js)
  "pay_merchant_rules",   // which budget post each shop goes to, learned in the Apple Pay inbox (budget-pay-inbox-v1.js)
  "pay_recurring_done",   // fixed ICA-card costs already sorted this month in the Apple Pay inbox
  "ica_card_v1",          // shared ICA-card month: categories and sorted purchases (familjebudget.html)
  "cal_events",
  "cal_todos",
  "cal_notif",
  "cal_trip",
  ...EXERCISE_KEYS,
  ...EXERCISE_KEYS.map(key => `${key}_maja`)
];

/*
 * Keys this page actually shows and edits. Realtime listeners and polling only cover these;
 * the one-time load at start still reads every key, so other pages open with fresh data.
 * Training pages: the active profile's training keys. Shopping: the list keys. Others: all.
 */
const LIVE_KEYS = isExercisePage
  ? EXERCISE_KEYS.map(key => exerciseUser === 'maja' ? `${key}_maja` : key).concat('darkMode')
  : isShoppingPage
    ? SYNC_KEYS.filter(key => key.startsWith('sh_')).concat('darkMode')
    : SYNC_KEYS.slice();
const REMOTE_POLL_OFFLINE_MS = 3000;   // WebSocket down (seen on iOS): poll as before
const REMOTE_POLL_ONLINE_MS = 30000;   // WebSocket up: listeners deliver, poll only as a safety net

const PENDING_PREFIX = 'fb_pending_v1:';
const RETRY_MS = 15000;
const seenValues = {};     // the value this page last read or wrote, i.e. what its edits build on
const heldValues = {};     // what the page keeps seeing while a newer stored value waits for a text field
const unsavedValues = {};  // values localStorage refused (full or blocked)
let retryTimer = null;

/** The value an unsent edit started from: {base} or null when nothing is waiting. */
const pendingInMemory = {}; // only when localStorage refused the mark
function readPending(key) {
  try { return JSON.parse(_realGetItem(PENDING_PREFIX + key) || 'null') || pendingInMemory[key] || null; }
  catch (_) { return pendingInMemory[key] || null; }
}
function movePending(key, base) {
  const mark = { base: base == null ? null : base };
  if (safeSetLocal(PENDING_PREFIX + key, JSON.stringify(mark))) delete pendingInMemory[key];
  else { try { localStorage.removeItem(PENDING_PREFIX + key); } catch (_) {} pendingInMemory[key] = mark; }
}
function markPending(key, base) { if (!readPending(key)) movePending(key, base); }
function clearPending(key) {
  delete pendingInMemory[key];
  try { localStorage.removeItem(PENDING_PREFIX + key); } catch (_) {}
}
function currentLocal(key) {
  if (key in unsavedValues) return unsavedValues[key];
  try { return _realGetItem(key); } catch (_) { return null; }
}

/** How the records in a list are told apart; null when they cannot be (then a list is one value). */
function recordKey(lists) {
  const ways = [x => x.id, x => x.key, x => x.year != null && x.month != null ? x.year + '|' + x.month : null, x => x.name];
  return ways.find(way => lists.every(list => {
    const seen = new Set();
    return list.every(x => {
      if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
      const id = way(x);
      if (id == null || id === '' || seen.has(String(id))) return false;
      seen.add(String(id));
      return true;
    });
  })) || null;
}
/**
 * Three-way merge: only what changed locally since base is laid over remote. An edit beats
 * a deletion; if both sides changed the same value the local one is kept, and if both
 * sides added the same record the one on the server is kept.
 */
function mergeValues(base, local, remote) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (same(base, local)) return remote;
  if (same(base, remote) || same(local, remote)) return local;
  if (local === undefined) return remote;
  if (remote === undefined) return local;
  if (Array.isArray(local) && Array.isArray(remote)) {
    const start = Array.isArray(base) ? base : [];
    const way = recordKey([start, local, remote]);
    if (!way) return base === undefined ? remote : local;
    const id = x => String(way(x));
    const map = list => Object.fromEntries(list.map(x => [id(x), x]));
    const [b, l, r] = [map(start), map(local), map(remote)];
    // A reordering made here wins, otherwise the server's order is kept.
    const order = same(start.map(id), local.map(id)) ? [remote, local] : [local, remote];
    return [...new Set(order.flat().map(id))].map(k => mergeValues(b[k], l[k], r[k])).filter(x => x !== undefined);
  }
  if (local && remote && typeof local === 'object' && typeof remote === 'object' && !Array.isArray(local) && !Array.isArray(remote)) {
    const start = base && typeof base === 'object' && !Array.isArray(base) ? base : {};
    const out = {};
    for (const k of new Set([...Object.keys(remote), ...Object.keys(local)])) {
      const value = mergeValues(start[k], local[k], remote[k]);
      if (value !== undefined) out[k] = value;
    }
    // Purchases sorted on both phones at once: the post's amount gets both.
    if (!same(start.payments, local.payments) && !same(start.payments, remote.payments) && !same(local.payments, remote.payments)
        && [local.actual, remote.actual].every(Number.isFinite)) {
      out.actual = local.actual + remote.actual - (Number(start.actual) || 0);
    }
    return out;
  }
  return base === undefined ? remote : local;
}
/** The same for the stored strings. Without a known start value the server's copy is kept. */
function mergeStored(base, local, remote) {
  if (remote == null) return local;
  if (local == null || local === remote || local === base || base == null) return remote;
  if (remote === base) return local;
  try {
    const merged = JSON.stringify(mergeValues(JSON.parse(base), JSON.parse(local), JSON.parse(remote)));
    return merged === undefined ? local : merged;
  } catch (_) { return local; /* plain text such as the list title */ }
}

/** Safe write to localStorage (won't throw even if blocked on iOS) */
function safeSetLocal(key, value) {
  try { _realSetItem(key, value); return true; }
  catch (e) { return false; }
}

/** Initialize Firebase and start syncing */
async function initFirebaseSync() {
  if (isDailyPlannerPage) return; // Account-scoped planner API below owns this page.
  if (firebaseInitialized) return;
  try {
    if (typeof firebase === 'undefined') {
      console.log('[Firebase] Waiting for SDK...');
      await new Promise((resolve, reject) => {
        const iv = setInterval(() => {
          if (typeof firebase !== 'undefined') { clearInterval(iv); resolve(); }
        }, 100);
        setTimeout(() => { clearInterval(iv); reject(new Error('SDK timeout')); }, 5000);
      });
    }
    const app = (firebase.apps && firebase.apps.length)
      ? firebase.app()
      : firebase.initializeApp(firebaseConfig);

    if (firebase.auth && !authReady) {
      const auth = firebase.auth(app);
      try {
        await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);
      } catch (error) {
        console.warn('[Firebase] Auth persistence fallback:', error.message);
      }
      auth.onAuthStateChanged((user) => {
        authUser = user || null;
        authReady = true;
        if (user && !firebaseInitialized) {
          bootstrapFirebaseSync(app);
        }
      });
      if (!auth.currentUser) {
        console.log('[Firebase] Waiting for auth user before starting sync');
        return;
      }
      authUser = auth.currentUser;
      authReady = true;
    }

    bootstrapFirebaseSync(app);
  } catch (error) {
    console.warn('[Firebase] ✗ Failed to initialize:', error.message);
    syncEnabled = false;
  }
}

async function bootstrapFirebaseSync(app) {
  if (firebaseInitialized) return;
  db = firebase.database(app);
  firebaseInitialized = true;
  console.log('[Firebase] ✓ Connected to Realtime Database');

  if (!authUser && firebase.auth && firebase.auth(app).currentUser) {
    authUser = firebase.auth(app).currentUser;
  }

  if (!authUser && firebase.auth) {
    console.log('[Firebase] Sync paused until login');
    return;
  }

  await loadAllFromFirebase();
  // Pages that must build on fresh remote data (budget auto months) wait for this.
  window.__firebaseInitialLoadDone = true;
  window.dispatchEvent(new Event('firebase-initial-load'));
  await runBodyweight78Migration();
  setupRealtimeListeners();
  scheduleRemotePoll();
  startLocalPolling();
}

/**
 * One-time data fix for Markus: every strength exercise he logged at exactly
 * 78 kg was really bodyweight. Convert those to weightMode 'bodyweight' and keep
 * the 78 kg as the session's body mass so volume stays the same. Idempotent:
 * once converted nothing matches any more, so other devices can safely re-run it.
 */
const MARKUS_BODY_MASS = 78;
function isMass78(v) { return Number(v) === MARKUS_BODY_MASS; }
function bodyweight78Exercise(ex) {
  if (!ex || typeof ex !== 'object' || ex.weightMode === 'bodyweight') return false;
  if ((ex.kind || ((ex.distance || ex.time) ? 'cardio' : 'strength')) !== 'strength') return false;
  const logs = Array.isArray(ex.logs) ? ex.logs : [];
  const logWeights = logs.map(log => Number(log && log.actualWeight) || 0).filter(Boolean);
  if (logWeights.length) return logWeights.every(isMass78) && (!Number(ex.weight) || isMass78(ex.weight));
  return isMass78(ex.weight);
}
function convertBodyweight78(ex) {
  ex.weightMode = 'bodyweight';
  ex.weight = 0;
  if (Array.isArray(ex.logs)) ex.logs.forEach(log => { if (log) { log.actualWeight = 0; log.weightMode = 'bodyweight'; } });
}
function migrateBodyweight78(store) {
  const names = new Set();
  let changed = false;
  const fixList = (list, workout) => (Array.isArray(list) ? list : []).forEach(ex => {
    if (!bodyweight78Exercise(ex)) return;
    convertBodyweight78(ex);
    names.add(String(ex.name || '').trim().toLocaleLowerCase('sv-SE'));
    if (workout && !(Number(workout.bodyweightKg) > 0)) workout.bodyweightKg = MARKUS_BODY_MASS;
    changed = true;
  });
  (Array.isArray(store.ex_wk) ? store.ex_wk : []).forEach(w => w && fixList(w.exercises, w));
  const templates = store.ex_templates;
  (Array.isArray(templates) ? templates : Object.values(templates || {})).forEach(t => t && fixList(t.exercises));
  Object.values(store.ex_plannedSessions || {}).forEach(day => day && fixList(day.exercises));
  if (store.ex_prs && typeof store.ex_prs === 'object') Object.keys(store.ex_prs).forEach(name => {
    if (isMass78(store.ex_prs[name]) && names.has(name.trim().toLocaleLowerCase('sv-SE'))) { delete store.ex_prs[name]; changed = true; }
  });
  if (changed && store.ex_goals && typeof store.ex_goals === 'object' && !(Number(store.ex_goals.bodyweightKg) > 0)) store.ex_goals.bodyweightKg = MARKUS_BODY_MASS;
  return changed;
}
/**
 * One-time import for Markus: outdoor runs from his watch that he asked to have
 * in the training log. Each run has a fixed id (its start time), so it is only
 * added once, and it is skipped if a run of about the same distance is already
 * logged that day.
 */
const WATCH_RUNS_2026 = [{"id":1777661160000,"date":"2026-05-01","type":"Löpning","exercises":[{"kind":"cardio","name":"Löpning","distance":2.34,"time":16.0667}],"duration":16,"hrAvg":150,"hrMax":159,"hrMin":85,"vo2":null,"runDistance":2.34,"runTime":16.0667,"avgPaceKm":6.8667,"runMetricsDerived":false,"notes":"Utomhuslöpning","source":"apple-watch","startTime":"20:46","kcalActive":146,"kcalTotal":171,"elevationM":7,"powerW":186,"cadenceSpm":159,"splits":[{"km":1,"timeSec":408,"paceSec":408,"hr":143},{"km":2,"timeSec":408,"paceSec":408,"hr":155},{"km":3,"timeSec":143,"paceSec":421,"hr":154}]},{"id":1777829460000,"date":"2026-05-03","type":"Löpning","exercises":[{"kind":"cardio","name":"Löpning","distance":1.73,"time":12.9167}],"duration":13,"hrAvg":157,"hrMax":169,"hrMin":84,"vo2":null,"runDistance":1.73,"runTime":12.9167,"avgPaceKm":7.45,"runMetricsDerived":false,"notes":"Utomhuslöpning","source":"apple-watch","startTime":"19:31","kcalActive":126,"kcalTotal":147,"powerW":107,"cadenceSpm":149,"splits":[{"km":1,"timeSec":426,"paceSec":426,"hr":152},{"km":2,"timeSec":337,"paceSec":458,"hr":164}]},{"id":1778004840000,"date":"2026-05-05","type":"Löpning","exercises":[{"kind":"cardio","name":"Löpning","distance":4.39,"time":26.8}],"duration":27,"hrAvg":165,"hrMax":null,"hrMin":null,"vo2":null,"runDistance":4.39,"runTime":26.8,"avgPaceKm":6.1,"runMetricsDerived":false,"notes":"Utomhuslöpning","source":"apple-watch","startTime":"20:14","kcalActive":295,"kcalTotal":337,"elevationM":14,"powerW":207,"cadenceSpm":160},{"id":1778261940000,"date":"2026-05-08","type":"Löpning","exercises":[{"kind":"cardio","name":"Löpning","distance":3.81,"time":22.55}],"duration":23,"hrAvg":168,"hrMax":182,"hrMin":106,"vo2":null,"runDistance":3.81,"runTime":22.55,"avgPaceKm":5.9333,"runMetricsDerived":false,"notes":"Utomhuslöpning","source":"apple-watch","startTime":"19:39","elevationM":27,"powerW":212,"splits":[{"km":1,"timeSec":349,"paceSec":349,"hr":152},{"km":2,"timeSec":346,"paceSec":346,"hr":172},{"km":3,"timeSec":362,"paceSec":362,"hr":174},{"km":4,"timeSec":296,"paceSec":366,"hr":175}]},{"id":1779094680000,"date":"2026-05-18","type":"Löpning","exercises":[{"kind":"cardio","name":"Löpning","distance":4.65,"time":29.4833}],"duration":29,"hrAvg":167,"hrMax":183,"hrMin":117,"vo2":null,"runDistance":4.65,"runTime":29.4833,"avgPaceKm":6.3333,"runMetricsDerived":false,"notes":"Utomhuslöpning","source":"apple-watch","startTime":"10:58","kcalActive":348,"kcalTotal":394,"elevationM":26,"powerW":204,"cadenceSpm":162,"effort":8,"splits":[{"km":1,"timeSec":357,"paceSec":357,"hr":144},{"km":2,"timeSec":388,"paceSec":388,"hr":167},{"km":3,"timeSec":377,"paceSec":377,"hr":175},{"km":4,"timeSec":383,"paceSec":383,"hr":177},{"km":5,"timeSec":261,"paceSec":399,"hr":176}]},{"id":1782926760000,"date":"2026-07-01","type":"Löpning","exercises":[{"kind":"cardio","name":"Löpning","distance":3.09,"time":20.9833}],"duration":21,"hrAvg":158,"hrMax":172,"hrMin":102,"vo2":null,"runDistance":3.09,"runTime":20.9833,"avgPaceKm":6.7667,"runMetricsDerived":false,"notes":"Utomhuslöpning","source":"apple-watch","startTime":"19:26","kcalActive":212,"kcalTotal":245,"elevationM":15,"powerW":189,"cadenceSpm":158,"effort":6,"splits":[{"km":1,"timeSec":395,"paceSec":395,"hr":146},{"km":2,"timeSec":405,"paceSec":405,"hr":163},{"km":3,"timeSec":413,"paceSec":413,"hr":164},{"km":4,"timeSec":43,"paceSec":429,"hr":164}]}];
const WATCH_RUNS_MARK = 'watchRunsImported20261102';
function addWatchRuns(store) {
  // Imported once per account: a synced mark in the goals keeps a run he later
  // deletes from coming back on the next load or on another device.
  if (store.ex_goals && store.ex_goals[WATCH_RUNS_MARK]) return false;
  if (!Array.isArray(store.ex_wk)) store.ex_wk = [];
  store.ex_goals = Object.assign({ weeklyWk: 4, runDistanceGoal: 10, vo2Goal: 45 }, store.ex_goals || {}, { [WATCH_RUNS_MARK]: true });
  let changed = true;
  WATCH_RUNS_2026.forEach(run => {
    if (store.ex_wk.some(w => w && String(w.id) === String(run.id))) return;
    const sameDay = store.ex_wk.some(w => w && w.date === run.date && (w.exercises || []).some(ex => ex && Math.abs((Number(ex.distance) || 0) - run.runDistance) < 0.2));
    if (sameDay) return;
    store.ex_wk.push(JSON.parse(JSON.stringify(run)));
    changed = true;
  });
  return changed;
}
/**
 * One-time: Markus' weekly VO2 max from the watch's fitness view. Each week's value
 * goes on the cardio passes logged that week (where none is set) and into the VO2
 * history, unless that week already has a VO2 entry. A synced mark keeps it to once.
 */
const WATCH_VO2_WEEKS = [
  ['2026-04-27', 41.9], ['2026-05-04', 43.7], ['2026-05-11', 43.6], ['2026-05-18', 43.8],
  ['2026-06-01', 42.9], ['2026-06-15', 42.9], ['2026-06-22', 42.9], ['2026-06-29', 42.5],
  ['2026-08-24', 42.1], ['2026-08-31', 42.8], ['2026-09-21', 43.7]
];
const WATCH_VO2_MARK = 'watchVo2Imported20261102';
function isoPlusDays(iso, days) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); }
function isCardioWorkout(w) {
  return !!w && (Number(w.runDistance) > 0 || (w.exercises || []).some(ex => ex && (ex.kind === 'cardio' || Number(ex.distance) > 0)));
}
function isRunWorkout(w) {
  if (!w) return false;
  const words = [w.type, w.name].concat((w.exercises || []).map(ex => ex && ex.name)).join(' ');
  return /löp|run|jogg/i.test(words);
}
function addWatchVo2(store) {
  // Only running passes without a VO2 of their own get the week's value.
  if (store.ex_goals && store.ex_goals[WATCH_VO2_MARK]) return false;
  if (!Array.isArray(store.ex_wk)) store.ex_wk = [];
  WATCH_VO2_WEEKS.forEach(([monday, score]) => {
    const sunday = isoPlusDays(monday, 6);
    store.ex_wk.forEach(w => {
      if (w && String(w.date) >= monday && String(w.date) <= sunday && isRunWorkout(w) && !(Number(w.vo2) > 0)) w.vo2 = score;
    });
  });
  store.ex_goals = Object.assign({ weeklyWk: 4, runDistanceGoal: 10, vo2Goal: 45 }, store.ex_goals || {}, { [WATCH_VO2_MARK]: true, [WATCH_VO2_FIX_MARK]: true });
  return true;
}
/**
 * Undo the first VO2 import's extras: the history entries it added for each week and
 * the week values it put on cardio passes that are not runs.
 */
const WATCH_VO2_FIX_MARK = 'watchVo2Fixed20261102';
function fixWatchVo2(store) {
  if (!store.ex_goals || !store.ex_goals[WATCH_VO2_MARK] || store.ex_goals[WATCH_VO2_FIX_MARK]) return false;
  const workouts = Array.isArray(store.ex_wk) ? store.ex_wk : [];
  WATCH_VO2_WEEKS.forEach(([monday, score]) => {
    const sunday = isoPlusDays(monday, 6);
    const inWeek = date => String(date) >= monday && String(date) <= sunday;
    workouts.forEach(w => { if (w && inWeek(w.date) && isCardioWorkout(w) && !isRunWorkout(w) && Number(w.vo2) === score) w.vo2 = null; });
    const cardioDates = workouts.filter(w => w && inWeek(w.date) && isCardioWorkout(w)).map(w => String(w.date));
    if (Array.isArray(store.ex_vo2)) store.ex_vo2 = store.ex_vo2.filter(e => !(e && inWeek(e.date) && Number(e.score) === score && (String(e.date) === sunday || cardioDates.includes(String(e.date)))));
  });
  store.ex_goals[WATCH_VO2_FIX_MARK] = true;
  return true;
}
/**
 * One-time backfill for Markus: workouts saved before body mass was stored per
 * session (or while no mass was set) get his current body mass, so bodyweight
 * exercises count in total volume. Only adds fields; nothing is removed, and
 * sessions that already hold a mass keep it. Maja's data is never touched.
 */
const BODYWEIGHT_BACKFILL_MARK = 'bodyweightBackfill20261105';
function backfillBodyweight(store) {
  if (store.ex_goals && store.ex_goals[BODYWEIGHT_BACKFILL_MARK]) return false;
  if (!Array.isArray(store.ex_wk)) return false;
  const mass = Number(store.ex_goals && store.ex_goals.bodyweightKg) > 0 ? Number(store.ex_goals.bodyweightKg) : MARKUS_BODY_MASS;
  let count = 0;
  store.ex_wk.forEach(w => {
    if (!w || typeof w !== 'object' || Number(w.bodyweightKg) > 0) return;
    const usesBodyweight = (w.exercises || []).some(ex => ex && ex.weightMode === 'bodyweight'
      && (ex.kind || ((ex.distance || ex.time) ? 'cardio' : 'strength')) === 'strength');
    if (!usesBodyweight) return;
    w.bodyweightKg = mass;
    w.bodyweightBackfilled = true;
    count++;
  });
  store.ex_goals = Object.assign({ weeklyWk: 4, runDistanceGoal: 10, vo2Goal: 45 }, store.ex_goals || {}, { [BODYWEIGHT_BACKFILL_MARK]: { date: '2026-11-05', mass, workouts: count } });
  return true;
}

async function runBodyweight78Migration() {
  if (!isExercisePage || !db || !syncEnabled) return;
  const keys = ['ex_wk', 'ex_templates', 'ex_plannedSessions', 'ex_prs', 'ex_goals', 'ex_vo2'];
  if (keys.some(readPending)) return; // unsent training edits go first; the fixes run next time
  const before = {}, store = {};
  // Work only on what the server holds right now. A device whose first load failed
  // or that has an old local copy must never push that copy back over newer data.
  try {
    for (const key of keys) {
      const snapshot = await db.ref(key).get();
      before[key] = snapshot.exists() ? snapshot.val() : null;
      store[key] = before[key] ? JSON.parse(before[key]) : null;
    }
  } catch (error) {
    console.warn('[Firebase] Training data fixes skipped, server read failed:', error.message);
    return;
  }
  const fixed = migrateBodyweight78(store);
  const added = addWatchRuns(store);
  const vo2Fixed = fixWatchVo2(store);
  const vo2Added = addWatchVo2(store);
  const backfilled = backfillBodyweight(store);
  if (!fixed && !added && !vo2Added && !vo2Fixed && !backfilled) return;
  // Keep the untouched workout list on this device before anything is written.
  if (backfilled && before.ex_wk) safeSetLocal('ex_wk_backup_before_bodyweight_backfill', before.ex_wk);
  let workoutsFailed = false;
  for (const key of keys) {
    if (store[key] == null) continue;
    // If the workouts could not be written, leave the backfill unmarked so it runs again.
    if (key === 'ex_goals' && workoutsFailed && backfilled) delete store.ex_goals[BODYWEIGHT_BACKFILL_MARK];
    const value = JSON.stringify(store[key]);
    if (value === before[key]) continue;
    try {
      // Commit only if the server still holds the value the fix was computed from.
      const result = await db.ref(key).transaction(current => (current == null || current === before[key]) && (before[key] != null || current == null) ? value : undefined);
      if (!result || !result.committed) { if (key === 'ex_wk') workoutsFailed = true; console.warn('[Firebase] Training data fix skipped, data changed meanwhile:', key); continue; }
    } catch (error) { if (key === 'ex_wk') workoutsFailed = true; console.warn('[Firebase] Training data fix failed', key, error.message); continue; }
    if (isBusy(key)) continue; // edited meanwhile: that push merges the fix in
    safeSetLocal(key, value);
    lastKnownValues[key] = value;
    if (exerciseUser === 'markus') window.dispatchEvent(new CustomEvent('firebase-sync', { detail: { key, value } }));
  }
  console.log('[Firebase] One-time training data fixes applied', { fixed, added, vo2Added, vo2Fixed, backfilled });
}

/**
 * Load all keys from Firebase (one-time REST-like fetch), all at once and each on its own,
 * so one failed read does not leave the rest of the page on old data.
 */
async function loadAllFromFirebase() {
  if (!db) return;
  await Promise.all(SYNC_KEYS.map(async key => {
    try {
      const snapshot = await db.ref(key).get();
      remoteCheckedKeys.add(key);
      const pending = readPending(key);
      if (!snapshot.exists()) {
        if (pending && currentLocal(key) !== null) queuePush(key);
        return;
      }
      const value = snapshot.val();
      if (!pending) { handleRemoteUpdate(key, value); return; }
      // Edits from last time (or from while this loaded) that never reached the server.
      const local = currentLocal(key);
      const merged = mergeStored(pending.base, local, value);
      if (merged === value) { clearPending(key); handleRemoteUpdate(key, value); return; }
      movePending(key, value);
      if (merged !== local) deliver(key, merged);
      lastKnownValues[key] = merged;
      queuePush(key);
    } catch (error) {
      console.warn(`[Firebase] Load failed '${key}':`, error.message);
    }
  }));
}

/**
 * Real-time listeners (WebSocket-based) for this page's keys.
 * May not work on iOS Safari — polling acts as fallback.
 */
function setupRealtimeListeners() {
  if (!db) return;
  for (const key of LIVE_KEYS) {
    db.ref(key).on('value', (snapshot) => {
      if (!snapshot.exists()) return;
      handleRemoteUpdate(key, snapshot.val());
    }, (error) => {
      console.warn(`[Firebase] Listener error '${key}':`, error.message);
    });
  }
  try {
    db.ref('.info/connected').on('value', (snapshot) => {
      const connected = snapshot.val() === true;
      if (connected === realtimeConnected) return;
      realtimeConnected = connected;
      if (connected) pushWaiting();
      scheduleRemotePoll();
    });
  } catch (_) { realtimeConnected = false; }
  console.log(`[Firebase] Real-time listeners active (${LIVE_KEYS.length} keys)`);
}

/**
 * Read this page's keys once from Firebase. A key with a local edit waiting to be pushed,
 * or edited while the read ran, keeps the local value.
 */
async function pollRemoteOnce() {
  if (!db) return;
  if (remotePolling) return remotePolling;
  lastRemotePollAt = Date.now();
  remotePolling = (async () => {
    for (const key of LIVE_KEYS) {
      if (isBusy(key)) continue;
      const before = lastKnownValues[key];
      try {
        const snapshot = await db.ref(key).get();
        if (snapshot.exists() && !isBusy(key) && lastKnownValues[key] === before) {
          handleRemoteUpdate(key, snapshot.val());
        }
      } catch (error) { break; /* offline: retry next round */ }
    }
  })();
  try { await remotePolling; } finally { remotePolling = null; }
}

/**
 * Remote polling (fallback for a broken WebSocket on iOS). Every 3 s while the realtime
 * connection is down, every 30 s while it is up, and not at all while the page is hidden.
 */
function scheduleRemotePoll() {
  clearTimeout(remotePollTimer);
  remotePollTimer = null;
  if (!db || document.hidden) return;
  const delay = realtimeConnected ? REMOTE_POLL_ONLINE_MS : REMOTE_POLL_OFFLINE_MS;
  remotePollTimer = setTimeout(async () => {
    await pollRemoteOnce();
    scheduleRemotePoll();
  }, delay);
}

/**
 * Push local changes that the setItem patch could not catch (iOS tracking prevention
 * can make it fail silently; edits may then sit in IndexedDB via indexeddb-fallback.js).
 */
async function flushLocalChanges() {
  if (!db || !syncEnabled) return;
  for (const key of LIVE_KEYS) {
    if (key in unsavedValues) continue; // localStorage still holds the older value
    let currentValue = null;
    try {
      currentValue = _realGetItem(key);
    } catch (e) { /* blocked */ }

    if ((currentValue === null || currentValue === lastKnownValues[key])
         && typeof fallbackGetItem !== 'undefined') {
      try {
        const idbValue = await fallbackGetItem(key);
        if (idbValue !== null && idbValue !== lastKnownValues[key]) {
          currentValue = idbValue;
        }
      } catch (e) { /* IndexedDB read failed */ }
    }

    if (currentValue !== null && currentValue !== lastKnownValues[key]) {
      console.log(`[Firebase] Local change detected: '${key}'`);
      markPending(key, lastKnownValues[key]);
      lastKnownValues[key] = currentValue;
      queuePush(key);
    }
  }
}

/** Check for local changes every second while the page is visible. */
function startLocalPolling() {
  if (localPollInterval || document.hidden) return;
  for (const key of LIVE_KEYS) {
    if (lastKnownValues[key] === undefined && !remoteCheckedKeys.has(key)) {
      try { lastKnownValues[key] = _realGetItem(key); } catch (_) {}
    }
  }
  localPollInterval = setInterval(flushLocalChanges, 1000);
}

function stopLocalPolling() {
  clearInterval(localPollInterval);
  localPollInterval = null;
}

/*
 * Hidden page (another tab, locked phone, Home Screen app in the background): push what is
 * waiting and stop all polling. Back in view: read the latest once, then resume.
 * This also covers the old shopping-only refresh on resume.
 */
function onPageHidden() {
  if (!db) return;
  flushLocalChanges();
  for (const key of Object.keys(syncQueue)) pushKey(key); // iOS may freeze the page before a timer runs
  stopLocalPolling();
  clearTimeout(remotePollTimer);
  remotePollTimer = null;
}
async function onPageShown() {
  if (!db || document.hidden) return;
  startLocalPolling();
  pushWaiting();
  if (Date.now() - lastRemotePollAt > 2000) await pollRemoteOnce();
  scheduleRemotePoll();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) onPageHidden(); else onPageShown(); });
window.addEventListener('pagehide', onPageHidden);
window.addEventListener('pageshow', onPageShown);
window.addEventListener('focus', onPageShown);

/** A text field in this page has focus: a re-render now would throw away what is being typed. */
function isTyping() {
  const el = document.activeElement;
  if (!el || !document.hasFocus()) return false;
  return el.isContentEditable || el.tagName === 'TEXTAREA'
    || (el.tagName === 'INPUT' && !/^(button|checkbox|radio|range|color|file|submit|reset|image)$/i.test(el.type));
}

function store(key, value) {
  if (safeSetLocal(key, value)) { delete unsavedValues[key]; return true; }
  unsavedValues[key] = value;
  return false;
}

/** Store a value that came from the server and let the page show it. */
function deliver(key, value) {
  if (isTyping() && key in seenValues) {
    // The page keeps working on what it has shown; the new value follows when the field is left.
    if (!(key in heldValues)) heldValues[key] = seenValues[key];
    store(key, value);
    return;
  }
  delete heldValues[key];
  store(key, value);
  const eventKey = logicalExerciseKey(key);
  if (isExercisePage && exerciseUser === 'maja' && EXERCISE_KEYS.includes(key)) return;
  if (isExercisePage && exerciseUser === 'markus' && key.endsWith('_maja')) return;
  window.dispatchEvent(new CustomEvent('firebase-sync', { detail: { key: eventKey, value } }));
}
function deliverHeld() {
  if (isTyping()) return;
  for (const key of Object.keys(heldValues)) deliver(key, currentLocal(key));
}
document.addEventListener('focusout', () => setTimeout(deliverHeld, 0));

/** Handle a remote update from Firebase (via listener OR polling). */
function handleRemoteUpdate(key, value) {
  if (lastKnownValues[key] === value) return;
  // A local edit is on its way: the push merges it with what the server holds.
  if (isBusy(key)) return;
  const changed = currentLocal(key) !== value || (key in seenValues && seenValues[key] !== value);
  lastKnownValues[key] = value;
  if (changed) { console.log(`[Firebase] Remote update: '${key}'`); deliver(key, value); }
}

function isBusy(key) { return !!(syncQueue[key] || pushing[key] || readPending(key)); }

/** Push a key 500 ms after its last edit. */
function queuePush(key) {
  if (!syncEnabled || !db) return; // the pending mark brings the edit along at the next load
  clearTimeout(syncQueue[key]);
  syncQueue[key] = setTimeout(() => pushKey(key), 500);
}
function pushWaiting() {
  for (const key of SYNC_KEYS) if (!syncQueue[key] && !pushing[key] && readPending(key)) queuePush(key);
}

async function pushKey(key) {
  clearTimeout(syncQueue[key]);
  delete syncQueue[key];
  if (pushing[key]) return; // the running push picks up newer edits when it is done
  const sent = currentLocal(key);
  if (sent === null || !db) { clearPending(key); return; }
  const pending = readPending(key);
  const base = pending ? pending.base : null;
  pushing[key] = true;
  try {
    const result = await db.ref(key).transaction(remote => mergeStored(base, sent, remote), undefined, false);
    if (!result || !result.committed) throw new Error('not committed');
    const server = result.snapshot.val();
    const now = currentLocal(key);
    if (now === sent) {
      clearPending(key);
      lastKnownValues[key] = server;
      if (server !== sent) deliver(key, server);
    } else {
      // Edited again while this was sent: lay the newer edit over what the server now holds.
      const merged = mergeStored(sent, now, server);
      movePending(key, server);
      lastKnownValues[key] = merged;
      if (merged !== now) deliver(key, merged);
      queuePush(key);
    }
    console.log(`[Firebase] Synced '${key}'`);
  } catch (error) {
    console.warn(`[Firebase] Sync failed '${key}', will retry:`, error.message);
    clearTimeout(retryTimer);
    retryTimer = setTimeout(pushWaiting, RETRY_MS);
  } finally {
    delete pushing[key];
  }
}

/** Scope localStorage writes and auto-sync tracked keys to Firebase. */
Storage.prototype.setItem = function(key, rawValue) {
  const stringKey = String(key);
  const mappedKey = this === localStorage ? scopedExerciseKey(stringKey) : stringKey;
  if (this !== localStorage || !SYNC_KEYS.includes(mappedKey)) {
    try { _nativeStorageSetItem.call(this, mappedKey, rawValue); }
    catch (error) {
      if (this === localStorage && typeof fallbackSetItem !== 'undefined') fallbackSetItem(mappedKey, rawValue).catch(() => {});
    }
    return;
  }
  const value = String(rawValue);
  const stored = currentLocal(mappedKey);
  const base = mappedKey in seenValues ? seenValues[mappedKey] : stored;
  if (value === base) {
    if (stored === null) safeSetLocal(mappedKey, value);
    return; // nothing edited: never send an unchanged, possibly older copy
  }
  // Something newer may have been stored since the page read it: lay the edit over that.
  const next = stored === null || stored === base ? value : mergeStored(base, value, stored);
  // What a page writes by itself before the first read is only for show; the read replaces it.
  const activation = navigator.userActivation;
  if (remoteCheckedKeys.has(mappedKey) || !activation || activation.hasBeenActive) markPending(mappedKey, stored);
  if (mappedKey in heldValues) heldValues[mappedKey] = value;
  seenValues[mappedKey] = value;
  if (!store(mappedKey, next) && typeof fallbackSetItem !== 'undefined') fallbackSetItem(mappedKey, next).catch(() => {});
  if (readPending(mappedKey) || mappedKey in unsavedValues) {
    lastKnownValues[mappedKey] = next;
    queuePush(mappedKey);
  }
  if (next !== value) {
    // The page must show the other change too (at once, or when its text field is left).
    setTimeout(() => { if (seenValues[mappedKey] !== currentLocal(mappedKey)) deliver(mappedKey, currentLocal(mappedKey)); }, 0);
  }
};

// Another part of the app (a page inside Home, another tab) saved something: show it here too.
window.addEventListener('storage', event => {
  const key = event.key;
  if (!db || event.storageArea !== localStorage || event.newValue === null || !LIVE_KEYS.includes(key)) return;
  if (lastKnownValues[key] === event.newValue) return;
  // The embedded pass builder has no sync of its own, so its page sends for it at once.
  if (isExercisePage) { flushLocalChanges(); return; }
  lastKnownValues[key] = event.newValue;
  if (seenValues[key] !== event.newValue) deliver(key, event.newValue);
});

/** Force reload all data from Firebase */
async function forceSyncFromFirebase() {
  console.log('[Firebase] Forcing full sync...');
  for (const key of SYNC_KEYS) if (!isBusy(key)) delete lastKnownValues[key];
  await loadAllFromFirebase();
  window.dispatchEvent(new Event('firebase-force-sync'));
}

function isFirebaseConnected() {
  return syncEnabled && firebaseInitialized && db !== null;
}

function switchExerciseUser(user) {
  if (!isExercisePage || !['markus', 'maja'].includes(user)) return;
  const url = new URL(window.location.href);
  url.searchParams.set('user', user);
  window.location.href = url.toString();
}

function applyExerciseUserToggle() {
  // Pulse Field owns its profile switch and title; only share data scoping here.
  if (!isExercisePage || isPulseFieldPage) return;

  document.title = `${exerciseUser === 'maja' ? 'Maja' : 'Markus'} Träning`;
  const brandSub = document.querySelector('.brand-text p');
  if (brandSub) brandSub.textContent = exerciseUser === 'maja' ? 'Maja' : 'Markus';

  const header = document.querySelector('.app-header');
  const brand = document.querySelector('.app-header .brand');
  if (!header || !brand || document.getElementById('exercise-user-toggle')) return;

  const style = document.createElement('style');
  style.id = 'exercise-user-toggle-style';
  style.textContent = `
    .exercise-user-toggle {
      display:flex;
      align-items:center;
      flex-shrink:0;
      height:30px;
      max-height:30px;
      padding:2px;
      gap:1px;
      border:1px solid var(--profile-border,var(--border));
      border-radius:9px;
      background:rgba(255,255,255,.035);
    }
    .exercise-user-option {
      display:flex;
      align-items:center;
      justify-content:center;
      min-width:0 !important;
      min-height:26px !important;
      height:26px !important;
      margin:0 !important;
      border:0;
      background:transparent;
      color:var(--profile-muted,var(--text-sec));
      border-radius:7px;
      padding:0 8px !important;
      font:600 10px/1 'Inter',sans-serif;
      cursor:pointer;
      transition:background .15s,color .15s,box-shadow .15s;
    }
    #exercise-user-toggle .exercise-user-option.active {
      background:var(--profile-soft,var(--accent-dim));
      color:var(--profile-accent,var(--accent));
      box-shadow:inset 0 0 0 1px var(--profile-border,var(--border-a)),0 0 12px var(--profile-glow,transparent);
    }
    @media(max-width:430px) {
      .app-header { gap:7px !important; padding-left:12px !important; padding-right:12px !important; }
      .exercise-user-option { min-height:24px !important; height:24px !important; padding:0 7px !important; font-size:9px !important; }
      .streak-badge { padding-left:8px !important; padding-right:8px !important; }
    }
  `;
  document.head.appendChild(style);

  const toggle = document.createElement('div');
  toggle.id = 'exercise-user-toggle';
  toggle.className = 'exercise-user-toggle';
  toggle.setAttribute('role', 'group');
  toggle.setAttribute('aria-label', 'Välj träningsprofil');
  toggle.innerHTML = `
    <button type="button" class="exercise-user-option${exerciseUser === 'markus' ? ' active' : ''}" data-user="markus">Markus</button>
    <button type="button" class="exercise-user-option${exerciseUser === 'maja' ? ' active' : ''}" data-user="maja">Maja</button>
  `;
  toggle.addEventListener('click', event => {
    const button = event.target.closest('[data-user]');
    if (!button || button.dataset.user === exerciseUser) return;
    switchExerciseUser(button.dataset.user);
  });
  brand.insertAdjacentElement('afterend', toggle);
}

// Exercise page layout correction for native date controls.
function applyExerciseLogDateFieldFix() {
  if (!isExercisePage || isPulseFieldPage) return;
  const style = document.createElement('style');
  style.id = 'exercise-log-date-field-fix';
  style.textContent = `
    .log-detail-row .form-group {
      min-width: 0 !important;
      overflow: visible !important;
    }
    .log-detail-row input {
      display: block !important;
      width: 100% !important;
      max-width: 100% !important;
      min-width: 0 !important;
      text-align: left !important;
    }
    .log-detail-row input[type="date"] {
      text-align: left !important;
      direction: ltr !important;
    }
    .log-detail-row input[type="date"]::-webkit-datetime-edit,
    .log-detail-row input[type="date"]::-webkit-datetime-edit-fields-wrapper {
      text-align: left !important;
      padding: 0 !important;
    }

    @media (max-width: 430px) {
      .log-detail-box {
        overflow-x: visible !important;
      }
      .log-detail-box .log-detail-row {
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important;
        gap: 6px !important;
      }
      .log-detail-row .form-group {
        min-width: 0 !important;
        width: 100% !important;
        overflow: visible !important;
      }
      .log-detail-row input[type="date"] {
        display: block !important;
        box-sizing: border-box !important;
        width: 100% !important;
        max-width: 100% !important;
        min-width: 0 !important;
        padding: 6px 7px !important;
        text-align: left !important;
        direction: ltr !important;
        -webkit-appearance: none !important;
        appearance: none !important;
      }
      .log-detail-row input[type="date"]::-webkit-date-and-time-value,
      .log-detail-row input[type="date"]::-webkit-datetime-edit,
      .log-detail-row input[type="date"]::-webkit-datetime-edit-fields-wrapper {
        display: block !important;
        width: 100% !important;
        min-width: 0 !important;
        text-align: left !important;
        padding: 0 !important;
        margin: 0 !important;
      }
      .log-detail-row input[type="date"]::-webkit-calendar-picker-indicator {
        margin-left: auto !important;
        flex: 0 0 auto !important;
      }
    }
  `;
  document.head.appendChild(style);
}

// Auto-init when DOM is ready
document.addEventListener('DOMContentLoaded', initFirebaseSync, { once: true });
document.addEventListener('DOMContentLoaded', applyExerciseUserToggle, { once: true });
document.addEventListener('DOMContentLoaded', applyExerciseLogDateFieldFix, { once: true });

/** Dayline: account-scoped state, durable pending writes and record-level merging.
 * This page deliberately opts out of the household key/migration/polling pipeline.
 */
window.createDailyPlannerSync = function ({emptyState, validateState, mergeStates, onChange, onStatus}) {
  const legacyKey = 'dayline.planner.v1';
  const cachePrefix = 'dayline.firebase.v1.';
  const guestKey = () => localStorage.getItem('dayline.legacy-owner') ? 'dayline.guest.v1' : legacyKey;
  let user = null, ref = null, connection = null, listener = null, epoch = 0;
  let current = emptyState(), base = emptyState(), ready = false, connected = false;
  let pending = false, writing = false, blocked = false, timer = null, initialTimer = null;
  let migrating = false;
  const copy = value => structuredClone(value);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const decode = value => value == null ? emptyState() : validateState(typeof value === 'string' ? JSON.parse(value) : value);
  function status(kind, label, detail) { onStatus({kind, label, detail, user: user?.email || user?.uid || null}); }
  function report() {
    if (blocked) return;
    if (!user) return status('local', 'Logga in för synk', 'Logga in med samma konto som på dina andra sidor. Utan inloggning sparas planeringen bara här.');
    if (!ready) return status('loading', 'Hämtar planering…', 'Hämtar din planering från Firebase. Lokala ändringar väntar tills hämtningen är klar.');
    if (!connected) return status('offline', 'Sparat lokalt · offline', 'Ändringar sparas på enheten och synkas när anslutningen återkommer.');
    if (pending || writing) return status('saving', 'Synkar…', 'Ändringarna är sparade på enheten och väntar på bekräftelse från Firebase.');
    status('synced', 'Synkat med Firebase', `Inloggad som ${user.email || 'ditt konto'}. Samma konto på telefon och dator visar samma planering.`);
  }
  function persist() {
    if (user) localStorage.setItem(cachePrefix + user.uid, JSON.stringify({base, current}));
    else localStorage.setItem(guestKey(), JSON.stringify(current));
  }
  function fail(error) {
    blocked = true;
    const denied = /permission|denied/i.test(error?.code || error?.message || '');
    status('error', denied ? 'Firebase nekar åtkomst' : 'Synkningen pausad', denied
      ? 'Dina lokala ändringar är kvar. Firebase-reglerna behöver tillåta daily_planner_v1 för ditt konto. Välj Synka igen efter att reglerna uppdaterats.'
      : 'Planeringen kunde inte synkas. Lokala data behålls. Kontrollera anslutningen och välj Synka igen.');
  }
  function queue() {
    clearTimeout(timer);
    if (pending && ready && connected && !blocked && !writing) timer = setTimeout(flush, 350);
    report();
  }
  async function flush() {
    if (!ref || !pending || !ready || !connected || writing || blocked) return;
    const generation = epoch, sent = copy(current), before = copy(base), target = ref;
    writing = true; report();
    try {
      // applyLocally=false: never report an optimistic Firebase event as confirmed.
      const result = await target.transaction(value => JSON.stringify(mergeStates(before, sent, decode(value))), undefined, false);
      if (generation !== epoch) return;
      if (!result.committed) throw Error('Transaction aborted');
      base = decode(result.snapshot.val());
      current = mergeStates(sent, current, base); // retain edits made during this write
      pending = !same(current, base);
      persist();
      if (migrating) {
        // Keep the original as an exportable backup, but never import it into another account.
        localStorage.setItem('dayline.legacy-owner', user.uid);
        migrating = false;
      }
      onChange(copy(current));
    } catch (error) { if (generation === epoch) fail(error); }
    finally { if (generation === epoch) { writing = false; queue(); } }
  }
  function accept(snapshot) {
    if (writing) return;
    try {
      const remote = decode(snapshot.val());
      current = pending ? mergeStates(base, current, remote) : remote;
      base = remote; ready = true; clearTimeout(initialTimer);
      pending = !same(current, base);
      persist(); onChange(copy(current)); queue();
    } catch (error) { fail(error); }
  }
  function attach() {
    if (!ref) return;
    const generation = epoch;
    if (listener) ref.off('value', listener);
    listener = snapshot => { if (generation === epoch) accept(snapshot); };
    ref.on('value', listener, error => { if (generation === epoch) fail(error); });
    clearTimeout(initialTimer);
    initialTimer = setTimeout(() => {
      if (generation === epoch && !ready && !blocked) status('offline', 'Sparat lokalt · väntar', 'Firebase svarar inte ännu. Lokala ändringar behålls tills anslutningen är tillbaka.');
    }, 12000);
  }
  function switchUser(next) {
    epoch++; clearTimeout(timer); clearTimeout(initialTimer);
    if (ref && listener) ref.off('value', listener);
    if (connection) connection.off();
    user = next; ref = null; listener = null; connection = null;
    current = emptyState(); base = emptyState();
    ready = connected = pending = writing = blocked = migrating = false;
    try {
      if (!user) {
        // A claimed legacy backup belongs to its original account, not the guest session.
        current = decode(localStorage.getItem(guestKey()));
        onChange(copy(current)); report(); return;
      }
      const raw = localStorage.getItem(cachePrefix + user.uid);
      if (raw) {
        const cached = JSON.parse(raw);
        current = decode(cached.current); base = decode(cached.base);
      } else if (!localStorage.getItem('dayline.legacy-owner')) {
        current = decode(localStorage.getItem(legacyKey));
        migrating = !same(current, emptyState());
        // Claim before the first write, so an account switch cannot migrate twice.
        if (migrating) localStorage.setItem('dayline.legacy-owner', user.uid);
      }
      pending = !same(current, base); persist(); onChange(copy(current));
      const database = firebase.database();
      ref = database.ref('daily_planner_v1/' + user.uid);
      const generation = epoch;
      connection = database.ref('.info/connected');
      connection.on('value', snapshot => {
        if (generation !== epoch) return;
        connected = snapshot.val() === true; queue();
      });
      attach(); report();
    } catch (error) { fail(error); }
  }
  const api = {
    save(next) {
      current = copy(validateState(next));
      pending = !!user && !same(current, base);
      persist(); queue();
    },
    retry() {
      if (!user) { location.href = '../budget/login.html?next=%2Fdaily-planner%2F'; return; }
      blocked = false; attach(); queue();
    }
  };
  // Re-read on resume as a fallback for suspended mobile WebSockets; no background polling.
  function resume() {
    if (document.hidden || !ref || blocked) return;
    const generation = epoch;
    ref.get().then(snapshot => { if (generation === epoch) accept(snapshot); }).catch(error => { if (generation === epoch) fail(error); });
  }
  window.addEventListener('online', () => { if (user) api.retry(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) resume(); else flush(); });
  window.addEventListener('pagehide', flush);
  window.addEventListener('storage', event => {
    // Another tab's durable pending queue is merged with this tab's edits.
    if (!user || event.key !== cachePrefix + user.uid || !event.newValue) return;
    try {
      const cached = JSON.parse(event.newValue);
      const other = decode(cached.current), otherBase = decode(cached.base);
      current = mergeStates(otherBase, other, current);
      pending = !same(current, base);
      onChange(copy(current)); queue();
    } catch (error) { fail(error); }
  });
  try {
    if (typeof firebase === 'undefined' || !firebase.auth || !firebase.database) throw Error('Firebase SDK unavailable');
    const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(firebaseConfig);
    // Same default Firebase app/persistence as budget/login.html.
    firebase.auth(app).onAuthStateChanged(switchUser, fail);
  } catch (error) {
    try { current = decode(localStorage.getItem(legacyKey)); } catch (_) {}
    fail(error);
  }
  return api;
};
