/*
 * Pass builder: picking a strength exercise you have done before (Axelpress …) fills in the
 * sets, reps and weight from the latest pass with it: that pass's highest weight, the most reps
 * you did at that weight and how many sets it had. Bodyweight exercises take the most reps.
 * When the exercise is picked (the name picker's change event) and when a template fills the
 * builder (fillList(true): template rows follow the latest pass); a programme's rows only get a
 * missing weight (fillList(false)). Values you type yourself afterwards are kept. Works in the day builder (#day-workout-ex-list) and the template editor
 * that shares it. Reads the log through getWorkouts() in archive/exercise.html.
 * window.PulseExerciseHistory.latest(name) gives the same values, for the picker's
 * "Senast 67,5 kg × 10" line (pulse-builder-ui.js).
 */
(function () {
  'use strict';

  function key(name) {
    try { if (typeof window.exerciseNameKey === 'function') return window.exerciseNameKey(name); } catch (_) {}
    return String(name || '').trim().toLocaleLowerCase('sv-SE');
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }

  // The top set of one logged exercise: highest weight, then most reps at it.
  function topSet(ex) {
    var bodyweight = ex.weightMode === 'bodyweight';
    var logs = Array.isArray(ex.logs) && ex.logs.length ? ex.logs : null;
    var weight = 0, reps = 0, sets = logs ? logs.length : Math.max(1, num(ex.sets));
    if (logs) {
      logs.forEach(function (l) {
        var lw = bodyweight ? 0 : num(l.actualWeight != null ? l.actualWeight : ex.weight), lr = num(l.actualReps != null ? l.actualReps : ex.reps);
        if (lw > weight || (lw === weight && lr > reps)) { weight = lw; reps = lr; }
      });
    } else {
      weight = bodyweight ? 0 : num(ex.weight);
      reps = num(ex.reps);
    }
    return (reps || weight) ? { weight: weight, reps: reps, sets: sets, bodyweight: bodyweight } : null;
  }

  // The latest pass with this exercise (by date, then log id); within it the top set.
  function latest(name) {
    var wanted = key(name), found = null;
    if (!wanted) return null;
    var workouts = [];
    try { workouts = typeof window.getWorkouts === 'function' ? window.getWorkouts() || [] : []; } catch (_) {}
    workouts.forEach(function (w) {
      var date = String(w && w.date || ''), id = num(w && w.id);
      (Array.isArray(w && w.exercises) ? w.exercises : []).forEach(function (ex) {
        if (!ex || ex.kind === 'cardio' || key(ex.name) !== wanted) return;
        var top = topSet(ex);
        if (!top) return;
        top.date = date; top.id = id;
        var newer = !found || date > found.date || (date === found.date && id > found.id);
        var sameBetter = found && date === found.date && id === found.id && (top.weight > found.weight || (top.weight === found.weight && top.reps > found.reps));
        if (newer || sameBetter) found = top;
      });
    });
    return found;
  }
  window.PulseExerciseHistory = { latest: latest };

  var list = document.getElementById('day-workout-ex-list');
  if (!list) return;

  function setValue(input, value) {
    if (!input || input.disabled) return;
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  /* One row from the log. full: sets, reps and weight (the picked exercise, a template's rows);
     otherwise only a missing weight (a programme's rows, which bring their own sets and reps).
     Round rows keep their sets (laps). */
  function fillRow(row, full) {
    if (!row) return false;
    var input = row.querySelector('.exercise-name-picker-input-v1') || row.querySelector('input[class$="-name"]');
    var kind = row.querySelector('[class$="-kind"]');
    if (!input || (kind && kind.value === 'cardio')) return false;
    var name = String(input.value || '').trim();
    if (!name) return false;
    row.dataset.historyFilledFor = key(name);
    var found = latest(name);
    if (!found) return false;
    var weightInput = row.querySelector('[data-role="weight"]');
    if (!full) {
      if (found.bodyweight || !found.weight || !weightInput || Number(String(weightInput.value).replace(',', '.')) > 0) return false;
      setValue(weightInput, found.weight);
      return true;
    }
    if (found.bodyweight && typeof window.setExerciseWeightMode === 'function') window.setExerciseWeightMode(row, 'bodyweight');
    if (!row.dataset.roundV1) setValue(row.querySelector('[data-role="sets"]'), found.sets);
    setValue(row.querySelector('[data-role="reps"]'), found.reps);
    if (!found.bodyweight) setValue(weightInput, found.weight);
    return true;
  }
  // Every row in the builder (after a template or a programme filled it).
  function fillList(full) {
    var count = 0;
    list.querySelectorAll('.ex-row-item').forEach(function (row) { if (fillRow(row, full)) count++; });
    return count;
  }
  window.PulseExerciseHistory.fillRow = fillRow;
  window.PulseExerciseHistory.fillList = fillList;

  list.addEventListener('change', function (e) {
    var input = e.target;
    if (!input.matches || !input.matches('.exercise-name-picker-input-v1')) return;
    var row = input.closest('.ex-row-item');
    // Once per chosen name: a change event for the same name (re-renders, typing) changes nothing.
    var name = String(input.value || '').trim();
    if (!row || !name || row.dataset.historyFilledFor === key(name)) return;
    fillRow(row, true);
  });
})();
