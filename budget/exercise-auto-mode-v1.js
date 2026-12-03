/*
 * Training session: automatic mode ("Auto").
 * A round toggle in the session's top bar, next to the 5 s start timer, styled like it (same
 * class, so it follows the session theme). A tap opens a small card: on/off and the time per set.
 *
 * While Auto is on and the pass is running:
 * - every strength set gets the chosen time (default 60 s); when it runs out the set is
 *   completed as if "Klar med set" was tapped, with soft ticks the last 4 s and a chime at 0;
 * - the next step is then started by itself: "Starta nästa set" between sets, "Övning klar" after
 *   the last set, and the following "Starta set"; rests and between exercises (Hopprep …) run
 *   through the existing flow, a between exercise ends after its own time;
 * - after a between exercise that is not a rest, a 20 s rest comes before the next set, in the
 *   session's own rest timer (exercise-session-transition-stability-v142.js beginRest with onDone);
 * - the toggle shows the seconds left of the set as a ring;
 * - nothing advances while the set is paused, while the cardio distance sheet or the end of the
 *   pass is open, or before the first set of the pass has been started by hand.
 * Timed cardio keeps its own time; "Ta tid" cardio is never ended automatically.
 * Settings per profile in localStorage `ex_auto_mode_v1_<user>` = { on, seconds }.
 * Drives the session through its own buttons in #session-controls, so every existing layer
 * (rest overlay, between exercises, 5 s start timer, logging) behaves exactly as for a tap.
 */
(function () {
  'use strict';
  if (window.__exerciseAutoModeV1) return;
  window.__exerciseAutoModeV1 = true;

  var profile = (new URLSearchParams(location.search).get('user') || 'markus').toLowerCase();
  var KEY = 'ex_auto_mode_v1_' + profile;
  var PRESETS = [30, 45, 60, 90, 120];

  // Settings per pass (date) from exercise-auto-config-v1.js: { on, seconds, exerciseRest, betweenRest }.
  // Read once a second at most; writes go to the pass being run.
  function fallback() {
    var d = null;
    try { d = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) {}
    d = d && typeof d === 'object' ? d : {};
    return { on: !!d.on, seconds: Math.min(600, Math.max(10, Math.round(Number(d.seconds) || 60))), exerciseRest: Math.max(0, Math.round(Number(d.exerciseRest) || 0)), betweenRest: d.betweenRest == null ? 20 : Math.max(0, Math.round(Number(d.betweenRest) || 0)) };
  }
  var cfgDate = null, cfgAt = 0;
  function refresh(date) {
    if (date === cfgDate && Date.now() - cfgAt < 1000) return;
    cfgDate = date; cfgAt = Date.now();
    settings = window.ExAutoConfig ? window.ExAutoConfig.get(date) : fallback();
  }
  function write(d) {
    if (window.ExAutoConfig) settings = window.ExAutoConfig.set(cfgDate, d);
    else try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (_) {}
    cfgAt = Date.now();
  }
  var settings = window.ExAutoConfig ? window.ExAutoConfig.get('') : fallback();

  function getState() { try { return typeof sessionState !== 'undefined' ? sessionState : null; } catch (_) { return null; } }
  function current(state) { return state && Array.isArray(state.exercises) ? state.exercises[Number(state.exerciseIndex) || 0] || null : null; }
  function elapsed(state) {
    var end = state.__hypePaused && state.__hypePausedAt ? Number(state.__hypePausedAt) : Date.now();
    return Math.max(0, (end - Number(state.setStartedAt)) / 1000);
  }
  function visible(id) { var el = document.getElementById(id); return !!(el && (el.classList.contains('show') || el.classList.contains('active'))); }
  function controlButton(re) {
    var controls = document.getElementById('session-controls');
    if (!controls) return null;
    return Array.prototype.slice.call(controls.querySelectorAll('button')).find(function (b) { return re.test(String(b.textContent || '').trim()); }) || null;
  }
  function blocked() {
    var modal = document.getElementById('session-modal');
    if (!modal || !modal.classList.contains('show') || modal.classList.contains('session-overview-mode')) return true;
    if (visible('session-pre-timer') || visible('session-between-overlay-v2') || visible('session-complete-box')) return true;
    if (document.getElementById('cardio-finish-v1') || document.getElementById('session-end-choice') && document.getElementById('session-end-choice').classList.contains('show')) return true;
    return false;
  }

  /* ── styles (theme vars from the session, like the 5 s toggle) ── */
  function installStyle() {
    if (document.getElementById('exercise-auto-mode-v1-style')) return;
    var st = document.createElement('style');
    st.id = 'exercise-auto-mode-v1-style';
    st.textContent = '' +
      '#session-auto-toggle-v1{position:relative}' +
      '#session-auto-toggle-v1[aria-pressed="true"] .am-ico{color:var(--pf-soft,#FED7AA)}' +
      '#session-modal.show .session-top > #session-energy-toggle{justify-self:end}' +
      // The label sits centred over the whole circle (not inside the button padding) at a size that fits a 34–40 px circle; the session typography sets larger text on buttons, so this wins on specificity.
      'html body #session-modal #session-auto-toggle-v1{padding:0!important;overflow:visible}' +
      'html body #session-modal #session-auto-toggle-v1 .am-ico{position:absolute;inset:0;display:grid;place-items:center;font:800 9.5px/1 Inter,system-ui,sans-serif!important;letter-spacing:.04em!important;white-space:nowrap}' +
      '#session-auto-toggle-v1 .am-ring{position:absolute;inset:-1px;border-radius:50%;pointer-events:none;opacity:0;transition:opacity .2s;' +
        'background:conic-gradient(rgb(var(--pf-rgb,251,146,60)) calc(var(--am-p,0)*1turn),transparent 0);' +
        '-webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 2.5px),#000 calc(100% - 2px));mask:radial-gradient(farthest-side,transparent calc(100% - 2.5px),#000 calc(100% - 2px))}' +
      '#session-auto-toggle-v1.is-counting .am-ring{opacity:1}' +
      // A small "A" low on the ring while the automatic time runs.
      '#session-auto-toggle-v1.is-counting::after{content:"A";position:absolute;right:-2px;bottom:-2px;width:14px;height:14px;border-radius:50%;display:grid;place-items:center;' +
        'background:rgb(var(--pf-rgb,251,146,60));color:#140a04;font:900 8px/1 Inter,system-ui,sans-serif;box-shadow:0 0 0 2px #0b0e13;pointer-events:none}' +
      '#session-auto-pop-v1 .am-rest{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:10px;padding-top:10px;border-top:1px solid rgba(255,255,255,.06);font-size:12.5px;color:#c8d0da}' +
      '#session-auto-pop-v1 .am-rest-step{display:flex;align-items:center;gap:6px}' +
      '#session-auto-pop-v1 .am-rest-step b{min-width:40px;text-align:center;font:700 13px/1 Inter,sans-serif;font-variant-numeric:tabular-nums;color:var(--pf-soft,#FED7AA)}' +
      '#session-auto-pop-v1 .am-rest-step button{appearance:none;width:30px;height:30px;border-radius:50%;cursor:pointer;padding:0;font:500 17px/1 Inter,sans-serif;border:1px solid rgba(var(--pf-rgb,251,146,60),.3);background:rgba(var(--pf-rgb,251,146,60),.07);color:var(--pf-soft,#FED7AA)}' +
      'html body #session-modal #session-auto-toggle-v1.is-counting .am-ico{font-size:13px!important;letter-spacing:0!important;font-variant-numeric:tabular-nums}' +
      '#session-auto-pop-v1{position:fixed;z-index:2147482000;width:min(300px,calc(100vw - 24px));padding:14px 14px 12px;border-radius:18px;' +
        'background:#141820;border:1px solid rgba(var(--pf-rgb,251,146,60),.28);box-shadow:0 18px 44px rgba(0,0,0,.55),0 0 24px rgba(var(--pf-rgb,251,146,60),.10);' +
        'font-family:Inter,system-ui,sans-serif;color:#eef2f6;opacity:0;transform:translateY(-6px) scale(.98);transform-origin:top right;transition:opacity .18s ease,transform .22s cubic-bezier(.22,1,.36,1)}' +
      '#session-auto-pop-v1.show{opacity:1;transform:none}' +
      '#session-auto-pop-v1[hidden]{display:none}' +
      '#session-auto-pop-v1 .am-row{display:flex;align-items:center;justify-content:space-between;gap:12px}' +
      '#session-auto-pop-v1 .am-title{font-size:15px;font-weight:800}' +
      '#session-auto-pop-v1 .am-sub{font-size:11.5px;color:#8b95a3;margin:4px 0 12px;line-height:1.4}' +
      '#session-auto-pop-v1 .am-switch{appearance:none;width:46px;height:26px;padding:3px;border-radius:999px;cursor:pointer;flex:0 0 auto;' +
        'border:1px solid rgba(var(--pf-rgb,251,146,60),.25);background:rgba(var(--pf-rgb,251,146,60),.07)}' +
      '#session-auto-pop-v1 .am-switch::after{content:"";display:block;width:18px;height:18px;border-radius:50%;background:#64748B;transition:transform .18s ease,background .18s ease}' +
      '#session-auto-pop-v1 .am-switch[aria-checked="true"]{background:rgba(var(--pf-rgb,251,146,60),.17);border-color:rgba(var(--pf-rgb,251,146,60),.68);box-shadow:0 0 12px rgba(var(--pf-rgb,251,146,60),.34)}' +
      '#session-auto-pop-v1 .am-switch[aria-checked="true"]::after{transform:translateX(20px);background:var(--pf-accent,#FB923C)}' +
      '#session-auto-pop-v1 .am-label{font-size:10px;font-weight:800;letter-spacing:.1em;color:#8b95a3;text-transform:uppercase;margin-bottom:8px}' +
      '#session-auto-pop-v1 .am-time{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px}' +
      '#session-auto-pop-v1 .am-time b{font-size:28px;font-weight:800;font-variant-numeric:tabular-nums;color:var(--pf-soft,#FED7AA)}' +
      '#session-auto-pop-v1 .am-step{appearance:none;width:40px;height:40px;border-radius:50%;cursor:pointer;font:500 20px/1 Inter,sans-serif;' +
        'border:1px solid rgba(var(--pf-rgb,251,146,60),.3);background:rgba(var(--pf-rgb,251,146,60),.07);color:var(--pf-soft,#FED7AA)}' +
      '#session-auto-pop-v1 .am-chips{display:flex;gap:6px}' +
      '#session-auto-pop-v1 .am-chip{flex:1;appearance:none;cursor:pointer;padding:8px 0;border-radius:999px;font:600 12px/1 Inter,sans-serif;' +
        'border:1px solid rgba(255,255,255,.1);background:transparent;color:#c8d0da}' +
      '#session-auto-pop-v1 .am-chip[aria-pressed="true"]{border-color:rgba(var(--pf-rgb,251,146,60),.6);background:rgba(var(--pf-rgb,251,146,60),.12);color:var(--pf-soft,#FED7AA)}' +
      // Pass bar (Auto only): pause / play and the time left of the whole pass, in the title's place, above every overlay.
      '#auto-pass-bar-v1{position:fixed;z-index:2147483620;display:flex;align-items:center;gap:10px;height:40px;padding:0 12px 0 2px;box-sizing:border-box;font-family:Inter,system-ui,sans-serif;color:#eef2f6;opacity:0;pointer-events:none;transition:opacity .2s ease}' +
      '#auto-pass-bar-v1.show{opacity:1;pointer-events:auto}' +
      '#auto-pass-bar-v1 .apb-btn{appearance:none;flex:0 0 36px;width:36px;height:36px;border-radius:50%;padding:0;display:grid;place-items:center;cursor:pointer;' +
        'border:1px solid rgba(var(--apb-rgb,251,146,60),.38);background:rgba(var(--apb-rgb,251,146,60),.09);color:rgb(var(--apb-rgb,251,146,60));-webkit-tap-highlight-color:transparent}' +
      '#auto-pass-bar-v1 .apb-btn:active{transform:scale(.95)}' +
      '#auto-pass-bar-v1 .apb-btn{position:relative}#auto-pass-bar-v1 .apb-btn::after{content:"";position:absolute;inset:-4px;border-radius:50%}' +
      '#auto-pass-bar-v1.is-rest-next .apb-btn,#auto-pass-bar-v1.is-rest-next .apb-fill,#auto-pass-bar-v1.is-rest-next.is-paused .apb-label{filter:hue-rotate(-32deg) saturate(1.08)}' +
      '#auto-pass-bar-v1 .apb-btn svg{width:14px;height:14px;display:block}' +
      '#auto-pass-bar-v1.is-paused .apb-btn{background:rgb(var(--apb-rgb,251,146,60));color:#0b0e13;box-shadow:0 0 16px rgba(var(--apb-rgb,251,146,60),.45)}' +
      '#auto-pass-bar-v1 .apb-copy{display:grid;gap:4px;min-width:84px}' +
      '#auto-pass-bar-v1 .apb-line{display:flex;align-items:baseline;gap:6px;white-space:nowrap}' +
      '#auto-pass-bar-v1 .apb-time{font-size:16px;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:-.01em}' +
      '#auto-pass-bar-v1 .apb-label{font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#8b95a3}' +
      '#auto-pass-bar-v1.is-paused .apb-label{color:rgb(var(--apb-rgb,251,146,60))}' +
      '#auto-pass-bar-v1 .apb-track{position:relative;height:3px;border-radius:2px;background:rgba(255,255,255,.09);overflow:hidden}' +
      '#auto-pass-bar-v1 .apb-fill{position:absolute;inset:0;transform-origin:0 50%;transform:scaleX(var(--apb-p,0));border-radius:2px;background:rgb(var(--apb-rgb,251,146,60));box-shadow:0 0 8px rgba(var(--apb-rgb,251,146,60),.6);transition:transform .45s linear}' +
      // Narrow phones: the time alone (the filled play button says it is paused).
      '@media (max-width:360px){#auto-pass-bar-v1{gap:8px}#auto-pass-bar-v1 .apb-label{display:none}#auto-pass-bar-v1 .apb-copy{min-width:60px}}' +
      'html.auto-pass-bar-on #session-modal .session-top .session-mode-title-v1{visibility:hidden}' +
      '@media (prefers-reduced-motion:reduce){#session-auto-pop-v1,#auto-pass-bar-v1 .apb-fill{transition:none}}';
    document.head.appendChild(st);
  }

  /* ── toggle + settings card ── */
  var toggle = null, pop = null;
  function ensureToggle() {
    var top = document.querySelector('#session-modal .session-top');
    if (!top) return null;
    if (toggle && top.contains(toggle)) {
      // Keep it right before the 5 s toggle, which may be created after this one.
      var p = document.getElementById('session-pretimer-toggle-v2');
      if (p && toggle.nextElementSibling !== p) p.insertAdjacentElement('beforebegin', toggle);
      return toggle;
    }
    toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.id = 'session-auto-toggle-v1';
    toggle.className = 'session-pretimer-toggle-v2';
    toggle.innerHTML = '<span class="am-ring" aria-hidden="true"></span><span class="am-ico">AUTO</span>';
    toggle.addEventListener('click', function (e) { e.stopPropagation(); pop && !pop.hidden ? closePop() : openPop(); });
    var pre = document.getElementById('session-pretimer-toggle-v2');
    if (pre) pre.insertAdjacentElement('beforebegin', toggle);
    else top.appendChild(toggle);
    paintToggle(null);
    return toggle;
  }
  function paintToggle(left) {
    if (!toggle) return;
    toggle.setAttribute('aria-pressed', String(settings.on));
    toggle.setAttribute('aria-label', 'Automatläge ' + (settings.on ? 'på, ' + settings.seconds + ' s per set' : 'av'));
    var ico = toggle.querySelector('.am-ico');
    var counting = settings.on && left != null;
    toggle.classList.toggle('is-counting', counting);
    var text = counting ? String(Math.max(0, Math.ceil(left))) : 'AUTO';
    if (ico.textContent !== text) ico.textContent = text;
    toggle.style.setProperty('--am-p', counting ? String(Math.max(0, Math.min(1, left / settings.seconds))) : '0');
  }
  function fmt(s) { return s >= 60 ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : s + ' s'; }
  function renderPop() {
    pop.querySelector('.am-switch').setAttribute('aria-checked', String(settings.on));
    pop.querySelector('.am-time b').textContent = fmt(settings.seconds);
    pop.querySelectorAll('.am-chip').forEach(function (c) { c.setAttribute('aria-pressed', String(Number(c.dataset.s) === settings.seconds)); });
    pop.querySelector('[data-rv="exerciseRest"]').textContent = settings.exerciseRest ? fmt(settings.exerciseRest) : 'Av';
    pop.querySelector('[data-rv="betweenRest"]').textContent = settings.betweenRest ? fmt(settings.betweenRest) : 'Av';
  }
  function save() { write(settings); renderPop(); paintToggle(null); }
  function openPop() {
    if (!pop) {
      pop = document.createElement('div');
      pop.id = 'session-auto-pop-v1';
      pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-label', 'Automatläge');
      pop.hidden = true;
      pop.innerHTML = '<div class="am-row"><span class="am-title">Automatläge</span><button type="button" class="am-switch" role="switch" aria-checked="false" aria-label="Automatläge"></button></div>' +
        '<p class="am-sub">Varje set får en egen tid och går vidare av sig självt. Gäller det här passet, och kan också ställas in i passbyggaren.</p>' +
        '<div class="am-label">Tid per set</div>' +
        '<div class="am-time"><button type="button" class="am-step" data-d="-5" aria-label="5 sekunder kortare">−</button><b></b><button type="button" class="am-step" data-d="5" aria-label="5 sekunder längre">+</button></div>' +
        '<div class="am-chips">' + PRESETS.map(function (s) { return '<button type="button" class="am-chip" data-s="' + s + '">' + fmt(s) + '</button>'; }).join('') + '</div>' +
        [['exerciseRest', 'Vila mellan övningar', 10], ['betweenRest', 'Vila efter mellanövning', 5]].map(function (r) {
          return '<div class="am-rest"><span>' + r[1] + '</span><span class="am-rest-step"><button type="button" data-rk="' + r[0] + '" data-rd="-' + r[2] + '" aria-label="' + r[1] + ' kortare">−</button><b data-rv="' + r[0] + '"></b><button type="button" data-rk="' + r[0] + '" data-rd="' + r[2] + '" aria-label="' + r[1] + ' längre">+</button></span></div>';
        }).join('');
      (document.getElementById('session-modal') || document.body).appendChild(pop);
      pop.addEventListener('click', function (e) {
        e.stopPropagation();
        var b = e.target.closest('button');
        if (!b) return;
        if (b.classList.contains('am-switch')) { settings.on = !settings.on; if (settings.on) armed = true; }
        else if (b.dataset.d) settings.seconds = Math.min(600, Math.max(10, settings.seconds + Number(b.dataset.d)));
        else if (b.dataset.s) settings.seconds = Number(b.dataset.s);
        else if (b.dataset.rk) settings[b.dataset.rk] = Math.min(600, Math.max(0, (Number(settings[b.dataset.rk]) || 0) + Number(b.dataset.rd)));
        save();
      });
      document.addEventListener('click', function (e) { if (pop && !pop.hidden && !pop.contains(e.target) && e.target !== toggle) closePop(); });
    }
    var r = toggle.getBoundingClientRect();
    // Right edge under the button but always fully on screen (12 px margins); measured against the
    // session modal, which is the card's containing block when it has a transform.
    var vw = document.documentElement.clientWidth || window.innerWidth;
    var w = Math.min(300, vw - 24);
    var left = Math.max(12, Math.min(vw - w - 12, r.right - w));
    pop.hidden = false;
    pop.style.width = w + 'px';
    pop.style.right = 'auto';
    pop.style.left = '0px';
    pop.style.top = '0px';
    // Where (0,0) lands is the containing block's origin (the session modal if it is transformed).
    pop.style.transition = 'none'; pop.style.transform = 'none';
    var origin = pop.getBoundingClientRect();
    pop.style.transform = ''; void pop.offsetWidth; pop.style.transition = '';
    pop.style.left = Math.round(left - origin.left) + 'px';
    pop.style.top = Math.round(r.bottom + 8 - origin.top) + 'px';
    renderPop();
    requestAnimationFrame(function () { pop.classList.add('show'); });
  }
  function closePop() {
    if (!pop) return;
    pop.classList.remove('show');
    setTimeout(function () { if (!pop.classList.contains('show')) pop.hidden = true; }, 200);
  }

  /* ── rest before a new exercise / after a between exercise: the session's own rest timer.
     Its countdown ticks come from the rest timer itself (exercise-timer-focus.js syncRestSound). ── */
  var resting = null;   // true while the rest runs
  function startRest(state, seconds, label, scope, then, instant) {
    var owner = window.__exerciseSessionTransitionStabilityV142;
    if (!owner || typeof owner.beginRest !== 'function') { then(); return; }
    resting = true;
    var ok = owner.beginRest(state, 'auto-rest', { type: 'rest', seconds: seconds, label: label, scope: scope, onDone: function (timedOut) {
      resting = null;
      if (timedOut && window.SessionSound) window.SessionSound.go();
      then();
    } });
    if (!ok) { resting = null; then(); return; }
    // Covering the end of a between exercise: no fade, so the session view changing underneath never shows.
    var overlay = instant && document.getElementById('session-between-overlay-v2');
    if (overlay) {
      overlay.style.setProperty('transition', 'none', 'important');
      overlay.style.setProperty('opacity', '1', 'important');
      requestAnimationFrame(function () { requestAnimationFrame(function () { overlay.style.removeProperty('transition'); overlay.style.removeProperty('opacity'); }); });
    }
  }
  /* Starts the next set once the session offers its start button (it can take a few frames). */
  function clickStartSoon(tries) {
    tries = tries || 0;
    if (!settings.on || paused) return;
    var b = controlButton(/^starta (set|nästa set|nästa övning)$/i);
    if (b) { b.click(); return; }
    if (tries < 40) setTimeout(function () { clickStartSoon(tries + 1); }, 50);
  }
  /* A between exercise has run out and a rest follows: show the rest first, then let the session
     move on underneath it, so nothing of the in-between step is drawn. */
  function coverBetweenEnd(state, idx) {
    var runtime = state.__betweenCustomRuntimeV3 || {};
    var finish = runtime.transition === 'finish';
    var restSec = Math.max(settings.betweenRest || 0, finish ? settings.exerciseRest || 0 : 0);
    if (!restSec) return false;
    sawBetween = false; needRest = false;
    if (finish) lastRunIdx = (Number(runtime.index) >= 0 ? Number(runtime.index) : idx) + 1;
    startRest(state, restSec, finish ? 'Före nästa övning' : 'Efter mellanövningen', finish ? 'exercise' : 'set', function () { clickStartSoon(0); }, true);
    return true;
  }
  function restTick() {
    var overlay = document.getElementById('session-between-overlay-v2');
    var deadline = overlay && overlay.classList.contains('show') ? Number(overlay.dataset.restDeadline) : 0;
    if (!deadline) resting = null;   // skipped or cancelled elsewhere
  }

  /* ── screen kept on while Auto runs a pass (Screen Wake Lock; released when Auto is off or the session closes) ── */
  var wakeLock = null, wakeWanted = false;
  function keepAwake(want) {
    wakeWanted = want;
    if (want && !wakeLock && navigator.wakeLock && !document.hidden) {
      wakeLock = 'pending';
      navigator.wakeLock.request('screen').then(function (lock) {
        if (!wakeWanted) { wakeLock = null; lock.release().catch(function () {}); return; }
        wakeLock = lock;
        lock.addEventListener('release', function () { if (wakeLock === lock) wakeLock = null; });
      }).catch(function () { wakeLock = null; });
    } else if (!want && wakeLock && wakeLock !== 'pending') {
      var held = wakeLock; wakeLock = null; held.release().catch(function () {});
    }
  }

  /* ── pause (Auto only): the set, the rest or the next start stand still until play ──
     A running set pauses the session's own way (__hypePaused / __hypePausedAt, as the cardio ring
     does), a rest through the rest owner (v142 pauseRest / resumeRest), and the engine starts
     nothing while paused. Paused during the 5 s start timer: the set is paused the moment it starts. */
  var paused = false, pausedSet = false, pendingPause = false, pauseAt = 0, pausedMs = 0;
  function restOwner() { return window.__exerciseSessionTransitionStabilityV142 || null; }
  function pauseSet(state) {
    if (!state.setRunning || !state.setStartedAt || state.__hypePaused) return false;
    state.__hypePaused = true; state.__hypePausedAt = Date.now();
    return true;
  }
  function resumeSet(state) {
    if (!state.__hypePaused) return;
    if (state.__hypePausedAt && state.setStartedAt) state.setStartedAt += Math.max(0, Date.now() - state.__hypePausedAt);
    state.__hypePaused = false; state.__hypePausedAt = null;
  }
  function setPaused(on) {
    var state = getState();
    if (!state || on === paused) return;
    var owner = restOwner();
    paused = on;
    if (on) {
      pauseAt = Date.now();
      pausedSet = pauseSet(state);
      if (owner && owner.pauseRest) owner.pauseRest();
      pendingPause = visible('session-pre-timer');
    } else {
      pausedMs += Date.now() - pauseAt;
      if (pausedSet) resumeSet(state);
      pausedSet = false; pendingPause = false;
      if (owner && owner.resumeRest) owner.resumeRest();
      soon();
    }
    try { if (typeof window.updateSessionTimers === 'function') window.updateSessionTimers(); } catch (_) {}
    leftAt = 0;
    paintBar(state);
  }
  // Keeps the pause in step with what happens around it.
  function syncPause(state, running) {
    if (!paused) return;
    if (!settings.on) { setPaused(false); return; }
    if (running && !pausedSet) {
      // The set began under a pause asked for during the 5 s timer: hold it at its start.
      if (pendingPause) { pausedSet = pauseSet(state); pendingPause = false; }
      // A set started by hand: the person is going on, so the pause ends.
      else if (!state.__hypePaused) { paused = false; pausedMs += Date.now() - pauseAt; }
    } else if (pausedSet && running && !state.__hypePaused) {
      // Play from the cardio ring's own tap: Auto goes on too.
      pausedSet = false; setPaused(false);
    }
  }

  /* ── time left of the whole pass (Auto only), worked out from Auto's set time, the pass's rests,
     between exercises, Auto's own rests and the 5 s start timer ── */
  function preOn() { var t = document.getElementById('session-pretimer-toggle-v2'); return !t || t.getAttribute('aria-pressed') !== 'false'; }
  function preFor(ex) { return preOn() && !(ex && ex.round && (ex.round.lap > 1 || ex.round.pos > 1)) ? 5 : 0; }
  function setSeconds(ex) {
    if (!ex) return 0;
    if (ex.__betweenCustomV3) return Math.max(1, Number(ex.time) * 60);
    if (ex.kind !== 'cardio') return settings.seconds;
    return ex.timerMode !== 'up' && Number(ex.time) > 0 ? Number(ex.time) * 60 : 0;
  }
  function transitionSeconds(view, i, set, kind) {
    var owner = restOwner(), cfg = null;
    try { cfg = owner && owner.transitionConfig ? owner.transitionConfig(view(i, set), kind) : null; } catch (_) {}
    var list = view.exercises, cur = list[i], next = list[i + 1];
    var sameRound = kind === 'finish' && cur && next && cur.round && next.round && cur.round.id === next.round.id;
    var exRest = kind === 'finish' && !sameRound ? settings.exerciseRest || 0 : 0;
    if (cfg && cfg.type === 'rest') return cfg.seconds + exRest;
    if (cfg && cfg.type === 'custom') return (preOn() ? 5 : 0) + cfg.seconds + Math.max(settings.betweenRest || 0, exRest);
    return exRest;
  }
  function passLeft(state) {
    var runtime = state.__betweenCustomRuntimeV3;
    var exercises = state.exercises.slice(), logs = (state.logs || []).slice();
    if (runtime && Number(runtime.index) >= 0) { exercises[runtime.index] = runtime.originalExercise; logs[runtime.index] = runtime.originalLogs; }
    var view = function (i, set) { return Object.assign({}, state, { exercises: exercises, logs: logs, exerciseIndex: i, currentSet: set, __betweenCustomRuntimeV3: null, setRunning: false }); };
    view.exercises = exercises;
    var idx = Math.max(0, Number(state.exerciseIndex) || 0), cur = state.exercises[idx];
    var running = !!(state.setRunning && state.setStartedAt);
    var overlay = document.getElementById('session-between-overlay-v2');
    var t = 0, consumed = false, skipPre = false, extra = 0, preEl = document.getElementById('session-pre-timer');
    var preShown = visible('session-pre-timer'), preNum = preShown ? parseInt((preEl || {}).textContent, 10) : NaN;
    var preLeft = isFinite(preNum) ? Math.min(5, Math.max(0, preNum)) : 5;
    if (overlay && overlay.classList.contains('show') && (overlay.dataset.restDeadline || overlay.dataset.restPausedLeft)) {
      t += overlay.dataset.restPausedLeft ? Number(overlay.dataset.restPausedLeft) / 1000 : Math.max(0, (Number(overlay.dataset.restDeadline) - Date.now()) / 1000);
      consumed = true;
    } else if (runtime) {
      // A between exercise (Hopprep) is on: its time left, then Auto's rest after it.
      t += running ? Math.max(0, setSeconds(cur) - elapsed(state)) : (preShown ? preLeft : preFor(cur)) + setSeconds(cur);
      t += Math.max(settings.betweenRest || 0, runtime.transition === 'finish' ? settings.exerciseRest || 0 : 0);
      consumed = true;
    } else if (running) {
      t += Math.max(0, setSeconds(cur) - elapsed(state));
      extra = 1;
    } else if (preShown) {
      t += preLeft;
      consumed = true; skipPre = true;
    }
    var first = true, started = (state.logs || []).some(function (l) { return Array.isArray(l) && l.length; }) || running;
    for (var i = idx; i < exercises.length; i++) {
      var ex = exercises[i];
      if (!ex || ex.__betweenCustomV3) continue;
      var planned = Math.max(1, Number(ex.plannedSets) || 1), done = (Array.isArray(logs[i]) ? logs[i].length : 0) + (i === idx ? extra : 0);
      for (var set = done + 1; set <= planned; set++) {
        if (!(first && consumed)) {
          if (set > 1) t += transitionSeconds(view, i, set - 1, 'next');
          else if (i > 0 && (started || i > idx)) t += transitionSeconds(view, i - 1, Math.max(1, Number(exercises[i - 1] && exercises[i - 1].plannedSets) || 1), 'finish');
        }
        if (!(first && skipPre)) t += preFor(ex);
        t += setSeconds(ex);
        first = false;
      }
    }
    return t;
  }

  var bar = null, armAt = 0, barShown = false, leftCached = 0, leftAt = 0, leftPaused = false;
  var PAUSE_SVG = '<svg viewBox="0 0 14 14" aria-hidden="true"><rect x="2.5" y="1.5" width="3.2" height="11" rx="1" fill="currentColor"/><rect x="8.3" y="1.5" width="3.2" height="11" rx="1" fill="currentColor"/></svg>';
  var PLAY_SVG = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3.5 1.8v10.4a.8.8 0 0 0 1.2.7l8-5.2a.8.8 0 0 0 0-1.4l-8-5.2a.8.8 0 0 0-1.2.7z" fill="currentColor"/></svg>';
  function ensureBar() {
    if (bar && document.body.contains(bar)) return bar;
    bar = document.createElement('div');
    bar.id = 'auto-pass-bar-v1';
    bar.setAttribute('data-overlay-companion', '');
    bar.innerHTML = '<button type="button" class="apb-btn" aria-label="Pausa automatläget">' + PAUSE_SVG + '</button>' +
      '<div class="apb-copy"><div class="apb-line"><span class="apb-time">0:00</span><span class="apb-label">kvar</span></div><div class="apb-track"><span class="apb-fill"></span></div></div>';
    bar.querySelector('.apb-btn').addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); setPaused(!paused); });
    document.body.appendChild(bar);
    return bar;
  }
  function clock(sec) {
    sec = Math.max(0, Math.round(sec));
    var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s2 = sec % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s2).padStart(2, '0');
  }
  function setText(el, text) { if (el && el.textContent !== text) el.textContent = text; }
  function paintBar(state) {
    var modal = document.getElementById('session-modal');
    var open = !!(state && settings.on && modal && modal.classList.contains('show') && !modal.classList.contains('session-overview-mode') && !visible('session-complete-box'));
    if (!open) {
      if (bar && barShown) { bar.classList.remove('show'); barShown = false; document.documentElement.classList.remove('auto-pass-bar-on'); }
      return;
    }
    ensureBar();
    var title = modal.querySelector('.session-top .session-mode-title-v1') || modal.querySelector('.session-top .session-title');
    var r = title && title.getBoundingClientRect();
    if (r && r.height) {
      var top = Math.round(r.top + r.height / 2 - 20) + "px", left = Math.round(r.left - 2) + "px";
      if (bar.style.top !== top) bar.style.top = top;
      if (bar.style.left !== left) bar.style.left = left;
    }
    // The bar takes the colour of what is on screen: a rest's own colour (and the rest before the
    // next exercise turned green the same way, exercise-pulse-flow-v58.js), otherwise the session's.
    var rest = document.getElementById('session-between-overlay-v2');
    rest = rest && rest.classList.contains('show') ? rest : null;
    var rgb = getComputedStyle(rest || modal).getPropertyValue('--pf-rgb').trim();
    if (rgb && bar.dataset.rgb !== rgb) { bar.dataset.rgb = rgb; bar.style.setProperty('--apb-rgb', rgb); }
    var green = !!(rest && rest.dataset.restScope === 'exercise');
    if (bar.classList.contains('is-rest-next') !== green) bar.classList.toggle('is-rest-next', green);
    // Worked out once a second (it reads the pass's rests); in between it counts down.
    var now = paused ? pauseAt : Date.now(), left;
    if (!leftAt || Date.now() - leftAt >= 1000 || paused !== leftPaused) {
      try { leftCached = passLeft(state); } catch (_) { leftCached = 0; }
      leftAt = Date.now(); leftPaused = paused;
    }
    left = paused ? leftCached : Math.max(0, leftCached - (Date.now() - leftAt) / 1000);
    var spent = armAt ? Math.max(0, (now - armAt - pausedMs) / 1000) : 0;
    var total = spent + left;
    bar.style.setProperty('--apb-p', total > 0 ? (spent / total).toFixed(4) : '0');
    setText(bar.querySelector('.apb-time'), clock(left));
    setText(bar.querySelector('.apb-label'), paused ? 'Pausad' : 'kvar');
    bar.classList.toggle('is-paused', paused);
    var btn = bar.querySelector('.apb-btn'), want = paused ? 'play' : 'pause';
    if (btn.dataset.icon !== want) {
      btn.dataset.icon = want;
      btn.innerHTML = paused ? PLAY_SVG : PAUSE_SVG;
      btn.setAttribute('aria-label', paused ? 'Fortsätt automatläget' : 'Pausa automatläget');
    }
    if (!barShown) { bar.classList.add('show'); barShown = true; document.documentElement.classList.add('auto-pass-bar-on'); }
  }

  /* ── engine ── */
  var armed = false;          // the pass is under way (a set has run with Auto on)
  var sawBetween = false;     // a between exercise has been running
  var needRest = false;       // next start waits for the rest after a between exercise
  var lastRunIdx = -1;        // index of the last real exercise that ran a set (a higher one = new exercise)
  var doneToken = '', ticked = {};
  function setToken(state) { return [state.passStartedAt, state.exerciseIndex, state.currentSet, state.setStartedAt].join('|'); }
  function tick() {
    var state = getState();
    ensureToggle();
    var modal = document.getElementById('session-modal');
    var open = !!(state && modal && modal.classList.contains('show') && !modal.classList.contains('session-overview-mode'));
    if (!state) {
      armed = false; sawBetween = false; needRest = false; lastRunIdx = -1; paintToggle(null); keepAwake(false);
      paused = false; pausedSet = false; pendingPause = false; pausedMs = 0; armAt = 0; paintBar(null);
      return;
    }
    refresh(state.date || '');
    keepAwake(open && settings.on);
    var ex = current(state);
    var running = !!(state.setRunning && state.setStartedAt);
    if (running && ex && ex.__betweenCustomV3) sawBetween = true;
    var idx = Number(state.exerciseIndex) || 0;
    if (running && ex && !ex.__betweenCustomV3) lastRunIdx = idx;
    if (!running && sawBetween && !(ex && ex.__betweenCustomV3) && !state.__betweenCustomRuntimeV3) { sawBetween = false; if (settings.on) needRest = true; }
    syncPause(state, running);
    if (!settings.on) { paintToggle(null); paintBar(state); return; }
    if (running) { armed = true; if (!armAt) armAt = Number(state.setStartedAt) || Date.now(); }
    paintBar(state);

    // Seconds left in this set (strength by the chosen time, a between exercise by its own).
    var limit = null;
    if (running && ex) {
      if (ex.__betweenCustomV3) limit = Math.max(1, Number(ex.time) * 60);
      else if (ex.kind !== 'cardio') limit = settings.seconds;
      // A timed exercise in a round (Plankan 1:00) ends after its own time, like a between exercise.
      else if (ex.round && ex.timerMode !== 'up' && Number(ex.time) > 0) limit = Number(ex.time) * 60;
    }
    var left = limit != null ? limit - elapsed(state) : null;
    paintToggle(left != null && !ex.__betweenCustomV3 ? left : null);
    if (resting) { restTick(); return; }
    if (paused || blocked() || state.__hypePaused) return;

    if (running && left != null) {
      var token = setToken(state);
      var sec = Math.ceil(left);
      if (!ex.__betweenCustomV3 && sec >= 1 && sec <= 4 && !ticked[token + sec]) { ticked[token + sec] = 1; if (window.SessionSound) window.SessionSound.tick(); }
      // A between exercise is taken over a moment before its own end (it would otherwise close itself
      // and draw the session view for a few frames before the rest appears).
      var endAt = ex.__betweenCustomV3 ? 0.35 : 0;
      if (left <= endAt && doneToken !== token) {
        doneToken = token;
        if (!ex.__betweenCustomV3 && ex.kind !== 'cardio' && window.SessionSound) window.SessionSound.go();   // cardio chimes from its own countdown
        var done = controlButton(/^klar med set$/i);
        if (ex.__betweenCustomV3 && done) coverBetweenEnd(state, idx);
        if (done) { done.click(); soon(); }
      }
      return;
    }
    if (!armed || running) return;

    // The decision row and start buttons are answered at once, so they are never on screen for long.
    if (state.awaitingDecision) {
      var nextSet = controlButton(/^starta nästa set$/i);
      var finish = controlButton(/^övning klar$/i);
      if (nextSet || finish) { (nextSet || finish).click(); soon(); }
      return;
    }
    var start = controlButton(/^starta (set|nästa set|nästa övning)$/i);
    if (!start) return;
    // Rest before this start: between two exercises (exerciseRest) and/or after a between
    // exercise (betweenRest); when both apply the longer one.
    var newExercise = lastRunIdx >= 0 && idx > lastRunIdx && !(ex && ex.__betweenCustomV3);
    // Inside a round the round's own rests apply (roundTransitionConfig), not Auto's rest between exercises.
    var prevEx = state.exercises && state.exercises[lastRunIdx];
    if (newExercise && ex && ex.round && prevEx && prevEx.round && prevEx.round.id === ex.round.id) { newExercise = false; lastRunIdx = idx; }
    var restSec = Math.max(newExercise ? settings.exerciseRest : 0, needRest ? settings.betweenRest : 0);
    if (needRest || newExercise) {
      needRest = false;
      if (newExercise) lastRunIdx = idx;
      if (restSec > 0) {
        startRest(state, restSec, newExercise ? 'Före nästa övning' : 'Efter mellanövningen', newExercise ? 'exercise' : 'set', function () { var b = controlButton(/^starta (set|nästa set|nästa övning)$/i); if (b && settings.on && !paused) b.click(); });
        return;
      }
    }
    start.click();
  }
  // Runs the engine again in the next frames after it pressed a button, instead of waiting for the interval.
  function soon() { setTimeout(tick, 0); requestAnimationFrame(function () { tick(); }); setTimeout(tick, 60); }

  installStyle();
  setInterval(tick, 200);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) tick(); });
})();
