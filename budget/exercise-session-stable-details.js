(function () {
  'use strict';

  if (!/\/exercise\.html$/i.test(window.location.pathname)) return;

  function getState() {
    try {
      return typeof sessionState !== 'undefined' ? sessionState : null;
    } catch (e) {
      return null;
    }
  }

  function getExercise(state) {
    if (!state || !Array.isArray(state.exercises) || state.exerciseIndex >= state.exercises.length) return null;
    return state.exercises[state.exerciseIndex];
  }

  function addStyles() {
    if (document.getElementById('exercise-stable-details-style')) return;
    var style = document.createElement('style');
    style.id = 'exercise-stable-details-style';
    style.textContent = `
      /* The older detail row is render-wrapper driven. Keep it out of layout and
         use one permanently mounted row instead to prevent mobile pop-in. */
      #session-modal #hype-set-details {
        display: none !important;
      }

      #session-stable-details {
        display: none;
        grid-template-columns: repeat(3,minmax(0,auto));
        justify-content: center;
        align-items: start;
        gap: 26px;
        margin: 8px 0 4px;
        text-align: center;
      }
      #session-modal.persistent-hype:not(.session-overview-mode) #session-stable-details {
        display: grid;
      }
      #session-stable-details .stable-detail-label {
        font-size: 10px;
        line-height: 1.1;
        font-weight: 800;
        letter-spacing: .9px;
        text-transform: uppercase;
        color: #A8A29E;
      }
      #session-stable-details .stable-detail-value {
        margin-top: 4px;
        font-size: 29px;
        line-height: 1;
        font-weight: 900;
        letter-spacing: -.8px;
        color: #FDBA74;
        font-variant-numeric: tabular-nums;
      }
      /* Reps and weight can be changed during the set (and before it): tap the value. */
      #session-stable-details [data-editable] .stable-detail-value{cursor:pointer;text-decoration:underline dashed rgba(var(--pf-rgb,253,186,116),.45);text-decoration-thickness:1.5px;text-underline-offset:7px}
      #bs-last-set-v1{display:flex;flex-direction:column;gap:2px;width:100%;margin:18px 0 0;padding:10px 2px 4px;border-top:1px solid rgba(var(--pf-rgb,34,211,238),.13);text-align:left}
      #session-modal .session-main > #bs-last-set-v1{margin-top:14px}
      /* Above the full-screen between timer, under "Visa passet" and over the exercise name. */
      #bs-last-set-v1.bls-in-focus{--pf-rgb:248,113,113;position:fixed;left:50%;top:calc(max(14px,env(safe-area-inset-top)) + 50px);z-index:3;width:min(430px,86vw);max-height:calc(59dvh - min(162px,41vw) - 94px - max(14px,env(safe-area-inset-top)) - 62px);overflow:auto;margin:0;padding:8px 2px 2px;border-top:0;transform:translateX(-50%);pointer-events:auto}
      html.cardio-focus-dragging #bs-last-set-v1.bls-in-focus{display:none}
      #bs-last-set-v1 .bls-head{display:flex;align-items:baseline;gap:10px;margin-bottom:2px}
      #bs-last-set-v1 .bls-set{display:flex;align-items:center;gap:14px;min-height:40px}
      #bs-last-set-v1 .bls-value::after{content:"";position:absolute;inset:-8px -6px}
      #bs-last-set-v1 .bls-no{width:46px;color:#7D8A9C;font:600 12px Inter,system-ui,sans-serif}
      #bs-last-set-v1[hidden]{display:none}
      #bs-last-set-v1 .bls-label{color:rgb(var(--pf-rgb,34,211,238));font:700 11px/1.2 Inter,system-ui,sans-serif;letter-spacing:.12em;text-transform:uppercase}
      #bs-last-set-v1 .bls-name{color:#E2E8F0;font:600 14px/1.3 Inter,system-ui,sans-serif}
      #bs-last-set-v1 .bls-value{position:relative;padding:4px 2px;border:0;background:none;color:#A8B3C2;font:500 13px Inter,system-ui,sans-serif;cursor:pointer;text-decoration:underline dashed rgba(var(--pf-rgb,34,211,238),.5);text-decoration-thickness:1.5px;text-underline-offset:6px}
      #bs-last-set-v1 .bls-value b{color:#F1F5F9;font-size:17px;font-weight:700;font-variant-numeric:tabular-nums;margin-right:3px}
      #bs-last-set-v1 .bls-bw{color:#A8B3C2;font:500 13px Inter,system-ui,sans-serif}
      #bs-last-set-v1 .sd-edit{display:flex;align-items:center;gap:4px}
      #bs-last-set-v1 .sd-edit input{width:3.2em;min-width:0;border:0;border-bottom:2px solid rgb(var(--pf-rgb,34,211,238));background:transparent;color:#fff;text-align:center;font:700 17px/1.2 Inter,system-ui,sans-serif}
      #bs-last-set-v1 .sd-edit button{width:28px;height:28px;border-radius:50%;border:1px solid rgba(var(--pf-rgb,34,211,238),.4);background:rgba(var(--pf-rgb,34,211,238),.1);color:rgb(var(--pf-rgb,34,211,238));font:600 16px/1 Inter,system-ui,sans-serif}
      #session-stable-details .sd-edit{display:flex;align-items:center;justify-content:center;gap:4px;margin-top:2px}
      #session-stable-details .sd-edit input{width:3.4em;min-width:0;border:0;border-bottom:2px solid rgb(var(--pf-rgb,253,186,116));background:transparent;color:#fff;text-align:center;font:800 22px/1.2 Inter,system-ui,sans-serif;font-variant-numeric:tabular-nums;padding:2px 0;outline:none;border-radius:0;-moz-appearance:textfield}
      #session-stable-details .sd-edit input::-webkit-outer-spin-button,#session-stable-details .sd-edit input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
      #session-stable-details .sd-edit button{flex:0 0 auto;width:30px;height:30px;border-radius:50%;border:1px solid rgba(var(--pf-rgb,253,186,116),.4);background:rgba(var(--pf-rgb,253,186,116),.1);color:rgb(var(--pf-rgb,253,186,116));font:600 18px/1 Inter,system-ui,sans-serif;cursor:pointer;padding:0}
      @media (max-width:600px) {
        #session-stable-details {
          width: 100%;
          grid-template-columns: repeat(3,minmax(0,1fr));
          gap: 10px;
          margin-top: 5px;
        }
        #session-stable-details .stable-detail-value {
          font-size: clamp(22px,7vw,29px);
          letter-spacing: -.5px;
        }
        #session-stable-details .stable-detail-label {
          font-size: 8px;
          letter-spacing: .55px;
        }
      }
    `;
    document.head.appendChild(style);
  }

  function ensureRow() {
    var row = document.getElementById('session-stable-details');
    if (row) return row;

    var target = document.getElementById('session-current-target');
    if (!target || !target.parentNode) return null;

    row = document.createElement('div');
    row.id = 'session-stable-details';
    row.innerHTML =
      '<div><div class="stable-detail-label" data-detail-label="0"></div><div class="stable-detail-value" data-detail-value="0">—</div></div>' +
      '<div><div class="stable-detail-label" data-detail-label="1"></div><div class="stable-detail-value" data-detail-value="1">—</div></div>' +
      '<div><div class="stable-detail-label" data-detail-label="2"></div><div class="stable-detail-value" data-detail-value="2">—</div></div>';
    target.insertAdjacentElement('afterend', row);
    return row;
  }

  function updateRow() {
    var row = ensureRow();
    if (!row) return;
    if (row.dataset.editing) return;

    var state = getState();
    var ex = getExercise(state);
    if (!state || !ex) {
      row.style.visibility = 'hidden';
      return;
    }

    row.style.visibility = '';
    var cells;
    if (ex.kind === 'cardio') {
      cells = [
        ['Runda', String(state.currentSet || 1)],
        ['Distans', ex.distance ? ex.distance + ' km' : '—'],
        [Number(ex.time)<1?'Tid (s)':'Tid (min)', ex.time ? (Number(ex.time)<1?Math.round(Number(ex.time)*60)+' s':Number(Number(ex.time).toFixed(2))+' min') : '—']
      ];
    } else {
      cells = [
        ['Set', (state.currentSet || 1) + ' / ' + (ex.plannedSets || 1)],
        ['Reps', String(ex.reps || 0)],
        [ex.weightMode==='bodyweight'?'Vikt':'Vikt (kg)', ex.weightMode==='bodyweight'?'Kroppsvikt':(ex.weight || 0) + ' kg']
      ];
    }

    cells.forEach(function (cell, index) {
      var label = row.querySelector('[data-detail-label="' + index + '"]');
      var value = row.querySelector('[data-detail-value="' + index + '"]');
      var editable = ex.kind !== 'cardio' && (index === 1 || (index === 2 && ex.weightMode !== 'bodyweight'));
      if (label) label.parentNode.toggleAttribute('data-editable', editable);
      if (label && label.textContent !== cell[0]) label.textContent = cell[0];
      if (value && value.textContent !== cell[1]) value.textContent = cell[1];
    });
  }

  /* Tap Reps or Vikt to change it while the set runs: the new value is what this set logs and
     what the following sets of the exercise start from (the logged sets stay editable below). */
  function openEditor(cell) {
    var row = ensureRow(), state = getState(), ex = getExercise(state);
    if (!row || !ex || row.dataset.editing) return;
    var index = Number(cell.querySelector('[data-detail-value]').dataset.detailValue);
    var key = index === 1 ? 'reps' : 'weight', step = key === 'reps' ? 1 : 2.5;
    var value = cell.querySelector('.stable-detail-value');
    // In Auto the set can end while the field is open: the value then also goes to the set it logged.
    var exIndex = Number(state.exerciseIndex), logs = state.logs && state.logs[exIndex], logCount = Array.isArray(logs) ? logs.length : 0;
    row.dataset.editing = key;
    var box = document.createElement('div');
    box.className = 'sd-edit';
    box.innerHTML = '<button type="button" data-step="-1" aria-label="Minska">−</button><input type="number" inputmode="decimal" step="any" min="0"><button type="button" data-step="1" aria-label="Öka">+</button>';
    var input = box.querySelector('input');
    input.value = String(Number(ex[key]) || 0);
    input.setAttribute('aria-label', key === 'reps' ? 'Reps' : 'Vikt i kg');
    value.hidden = true;
    value.insertAdjacentElement('afterend', box);
    var done = false;
    function commit() {
      if (done) return;
      done = true;
      var n = parseFloat(String(input.value).replace(',', '.'));
      if (isFinite(n) && n >= 0) {
        ex[key] = key === 'reps' ? Math.round(n) : Math.round(n * 100) / 100;
        var nowLogs = state.logs && state.logs[exIndex];
        if (nowLogs === logs && Array.isArray(logs) && logs.length > logCount && logs[logs.length - 1]) logs[logs.length - 1][key === 'reps' ? 'actualReps' : 'actualWeight'] = ex[key];
      }
      box.remove();
      value.hidden = false;
      delete row.dataset.editing;
      updateRow();
      try { if (typeof window.renderSessionMode === 'function') window.renderSessionMode(); } catch (_) {}
      syncLastSet();
    }
    ['pointerdown', 'mousedown'].forEach(function (t) { box.addEventListener(t, function (e) { if (e.target.closest('button')) e.preventDefault(); }); });
    box.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-step]');
      if (!b) return;
      var n = parseFloat(String(input.value).replace(',', '.')) || 0;
      input.value = String(Math.max(0, Math.round((n + Number(b.dataset.step) * step) * 100) / 100));
      // Keep the field focused (a tap on iPhone moves focus away), so the editor stays open.
      if (!done) input.focus();
    });
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
    input.addEventListener('blur', function () { setTimeout(function () { if (!box.contains(document.activeElement)) commit(); }, 260); });
    input.focus();
    try { input.select(); } catch (_) {}
  }

  /* ── The sets just done, editable in the rest view and during a between exercise ──
     "Seten · Chins" with one line per logged set (reps, kg). Tap a value for − / field / +; the logged
     set changes, and a changed weight on the last set is where the next sets start. */
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function lastLogged(state) {
    if (!state || !Array.isArray(state.exercises) || !Array.isArray(state.logs)) return null;
    for (var i = Math.min(Number(state.exerciseIndex) || 0, state.exercises.length - 1); i >= 0; i--) {
      var ex = state.exercises[i];
      // A running between exercise (Hopprep) stands in for the exercise at its place; its logs are that exercise's.
      var runtime = state.__betweenCustomRuntimeV3, logs = state.logs[i];
      if (ex && ex.__betweenCustomV3) {
        var own = runtime && Number(runtime.index) === i;
        ex = own ? runtime.originalExercise : null;
        logs = own ? runtime.originalLogs : null;
      }
      if (!ex || ex.__betweenCustomV3 || ex.kind === 'cardio' || !Array.isArray(logs) || !logs.length) continue;
      return { ex: ex, logs: logs };
    }
    return null;
  }
  function fmtKg(n) { return (Math.round(Number(n) * 100) / 100).toLocaleString('sv-SE'); }
  function setsHtml(last) {
    var bw = last.ex.weightMode === 'bodyweight';
    return '<div class="bls-head"><span class="bls-label">Seten</span><span class="bls-name">' + esc(last.ex.name) + '</span></div>' +
      last.logs.map(function (log, i) {
        if (!log || log.skipped) return '';
        return '<div class="bls-set"><span class="bls-no">Set ' + (i + 1) + '</span>' +
          '<button type="button" class="bls-value" data-bls="reps" data-set="' + i + '"><b>' + (Number(log.actualReps) || 0) + '</b> reps</button>' +
          (bw ? '<span class="bls-bw">Kroppsvikt</span>' : '<button type="button" class="bls-value" data-bls="weight" data-set="' + i + '"><b>' + fmtKg(log.actualWeight || 0) + '</b> kg</button>') + '</div>';
      }).join('');
  }
  /* Where the sets are shown right now: the rest overlay (above its overview) or, while a between
     exercise runs, under the session's main panel. */
  function setsHost(state) {
    var overlay = document.getElementById('session-between-overlay-v2');
    if (overlay && overlay.classList.contains('show')) {
      var wrapEl = overlay.querySelector('.bs-overlay-wrap');
      return wrapEl ? { parent: wrapEl, before: wrapEl.querySelector('.bs-rest-overview') } : null;
    }
    var modal = document.getElementById('session-modal');
    var ex = getExercise(state);
    if (modal && modal.classList.contains('show') && ex && ex.__betweenCustomV3) {
      // The between exercise's timer is usually in full screen (#cardio-focus): the sets go above it.
      var focus = document.getElementById('cardio-focus');
      if (focus && focus.classList.contains('show')) return { parent: focus, before: null, focus: true };
      var main = modal.querySelector('.session-main');
      return main ? { parent: main, before: null } : null;
    }
    return null;
  }
  function syncLastSet() {
    var state = getState(), line = document.getElementById('bs-last-set-v1');
    var host = setsHost(state), last = host ? lastLogged(state) : null;
    if (!host || !last) { if (line) line.hidden = true; return; }
    if (!line) { line = document.createElement('div'); line.id = 'bs-last-set-v1'; line.setAttribute('data-rest-keep', ''); }
    if (line.parentNode !== host.parent || (host.before && line.nextSibling !== host.before)) host.parent.insertBefore(line, host.before || null);
    line.hidden = false;
    line.classList.toggle('bls-in-focus', !!host.focus);
    if (line.querySelector('.sd-edit')) return;   // being edited
    var html = setsHtml(last);
    if (line.dataset.html !== html) { line.innerHTML = html; line.dataset.html = html; }
  }
  function editLastSet(btn) {
    var last = lastLogged(getState()), line = document.getElementById('bs-last-set-v1');
    var log = last && last.logs[Number(btn.dataset.set)];
    if (!log || !line || line.querySelector('.sd-edit')) return;
    var isLast = Number(btn.dataset.set) === last.logs.length - 1;
    var key = btn.dataset.bls, field = key === 'reps' ? 'actualReps' : 'actualWeight', step = key === 'reps' ? 1 : 2.5;
    var box = document.createElement('div');
    box.className = 'sd-edit';
    box.innerHTML = '<button type="button" data-step="-1" aria-label="Minska">−</button><input type="number" inputmode="decimal" step="any" min="0"><button type="button" data-step="1" aria-label="Öka">+</button>';
    var input = box.querySelector('input');
    input.value = String(Number(log[field]) || 0);
    input.setAttribute('aria-label', (key === 'reps' ? 'Reps' : 'Vikt i kg') + ', set ' + (Number(btn.dataset.set) + 1));
    btn.hidden = true;
    btn.insertAdjacentElement('afterend', box);
    var done = false;
    function commit() {
      if (done) return;
      done = true;
      var n = parseFloat(String(input.value).replace(',', '.'));
      if (isFinite(n) && n >= 0) {
        log[field] = key === 'reps' ? Math.round(n) : Math.round(n * 100) / 100;
        if (key === 'weight' && isLast) last.ex.weight = log[field];
      }
      box.remove();
      line.dataset.html = '';
      syncLastSet();
      updateRow();
    }
    ['pointerdown', 'mousedown'].forEach(function (t) { box.addEventListener(t, function (e) { if (e.target.closest('button')) e.preventDefault(); }); });
    box.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-step]');
      if (!b) return;
      var n = parseFloat(String(input.value).replace(',', '.')) || 0;
      input.value = String(Math.max(0, Math.round((n + Number(b.dataset.step) * step) * 100) / 100));
      if (!done) input.focus();
    });
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
    input.addEventListener('blur', function () { setTimeout(function () { if (!box.contains(document.activeElement)) commit(); }, 260); });
    input.focus();
    try { input.select(); } catch (_) {}
  }
  function watchRest() {
    var hook = function () {
      var overlay = document.getElementById('session-between-overlay-v2');
      if (!overlay || overlay.dataset.lastSetV1) return;
      overlay.dataset.lastSetV1 = '1';
      // The rest overview is re-rendered into the same wrap, so the line follows its class and children.
      new MutationObserver(function () { syncLastSet(); }).observe(overlay, { attributes: true, attributeFilter: ['class'], childList: true, subtree: true });
      syncLastSet();
    };
    var focusHook = function () {
      var focus = document.getElementById('cardio-focus');
      if (!focus || focus.dataset.lastSetV1) return;
      focus.dataset.lastSetV1 = '1';
      new MutationObserver(function () { syncLastSet(); }).observe(focus, { attributes: true, attributeFilter: ['class'] });
      syncLastSet();
    };
    hook();
    focusHook();
    new MutationObserver(focusHook).observe(document.body, { childList: true });
    new MutationObserver(hook).observe(document.body, { childList: true });
  }

  function wrap(name, before, after) {
    var fn = window[name];
    if (typeof fn !== 'function' || fn.__stableDetailsWrapped) return;
    var wrapped = function () {
      if (before) before();
      var result = fn.apply(this, arguments);
      if (after) after();
      return result;
    };
    wrapped.__stableDetailsWrapped = true;
    window[name] = wrapped;
  }

  function install() {
    addStyles();
    var row = ensureRow();
    document.addEventListener('click', function (e) {
      var cell = e.target.closest && e.target.closest('#session-stable-details [data-editable]');
      if (cell && !e.target.closest('.sd-edit')) openEditor(cell);
      var lastBtn = e.target.closest && e.target.closest('#bs-last-set-v1 [data-bls]');
      if (lastBtn) editLastSet(lastBtn);
    });
    watchRest();
    void row;
    updateRow();

    var attempts = 0;
    function bind() {
      attempts++;
      if (typeof window.renderSessionMode !== 'function') {
        if (attempts < 50) setTimeout(bind, 100);
        return;
      }
      if (window.__stableExerciseDetailsInstalled) return;
      window.__stableExerciseDetailsInstalled = true;

      /* Update before every state transition/render, so the mounted row already
         contains the next visible values before any other wrapper changes layout. */
      ['renderSessionMode','startCurrentSet','startNextSet','completeCurrentSet','addExtraSet','finishCurrentExercise'].forEach(function (name) {
        wrap(name, updateRow, function () { updateRow(); syncLastSet(); });
      });

      updateRow();
    }
    bind();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', install, { once:true });
  } else {
    install();
  }
})();
