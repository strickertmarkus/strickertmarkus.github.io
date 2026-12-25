/*
 * Training page: offers back a pass that was cut off in the middle (the page was closed or
 * reloaded by the phone). The running pass keeps its log entry in ex_unsaved_pass_v1_<user>
 * (keepPassRescue in archive/exercise.html); here it can be saved to the log or thrown away.
 */
(function () {
  'use strict';
  var profile = new URLSearchParams(location.search).get('user') === 'maja' ? 'maja' : 'markus';
  var KEY = 'ex_unsaved_pass_v1_' + profile;
  var ALIVE_MS = 8000; // the running pass renews its copy every 5 s
  function read() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { return null; } }
  function drop() { try { localStorage.removeItem(KEY); } catch (_) {} }
  function sets(workout) {
    return (workout.exercises || []).reduce(function (n, ex) { return n + (Array.isArray(ex.logs) ? ex.logs.length : 1); }, 0);
  }
  function save(workout) {
    var list = null;
    try { list = JSON.parse(localStorage.getItem('ex_wk') || '[]'); } catch (_) {}
    if (!Array.isArray(list)) return false;
    if (!list.some(function (w) { return w && String(w.id) === String(workout.id); })) list.push(workout);
    localStorage.setItem('ex_wk', JSON.stringify(list));
    window.dispatchEvent(new Event('pulse-field:data-change'));
    return true;
  }
  function offer() {
    var kept = read(), workout = kept && kept.workout;
    if (!workout || !Array.isArray(workout.exercises) || !workout.exercises.length) return;
    var age = Date.now() - Number(kept.at || 0);
    if (age < ALIVE_MS) { setTimeout(offer, ALIVE_MS); return; } // may still be running in another window
    var style = document.createElement('style');
    style.textContent = '.pass-rescue{position:fixed;left:50%;bottom:calc(104px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:80;display:flex;align-items:center;gap:6px;width:min(380px,calc(100vw - 32px));box-sizing:border-box;padding:10px 8px 10px 16px;border-radius:16px;background:#18121cf2;-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);font-family:Inter,sans-serif}' +
      '.pass-rescue div{flex:1;min-width:0;display:grid;gap:2px}.pass-rescue small{font-size:12px;color:#aaa2ad}.pass-rescue strong{font-size:14px;font-weight:600;color:#f4eef2;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '.pass-rescue button{min-height:44px;padding:0 10px;border:0;background:none;color:#aaa2ad;font:600 14px Inter,sans-serif;cursor:pointer}.pass-rescue button[data-save]{color:#ff8f86}';
    document.head.appendChild(style);
    var card = document.createElement('div'), n = sets(workout);
    card.className = 'pass-rescue';
    card.setAttribute('role', 'status');
    card.innerHTML = '<div><small></small><strong></strong></div><button type="button" data-save>Spara</button><button type="button" data-drop>Kasta</button>';
    card.querySelector('small').textContent = 'Avbrutet pass ' + workout.date + ' · ' + n + ' set';
    card.querySelector('strong').textContent = workout.name || workout.type || 'Pass';
    card.querySelector('[data-save]').onclick = function () { if (save(workout)) { drop(); card.remove(); } };
    card.querySelector('[data-drop]').onclick = function () { if (confirm('Kasta det avbrutna passet?')) { drop(); card.remove(); } };
    document.body.appendChild(card);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', offer, { once: true });
  else offer();
})();
