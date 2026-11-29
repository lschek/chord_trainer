// catch.js — the "Catch the Chord" page: wires picker, chord sequence, microphone,
// tuner and game board.

import { buildChord, pretty, midiToFreq, voicing, findChordTone, defaultName, octaveFor } from './chords.js';
import { settings, update } from './settings.js';
import { $, choiceGroup, holdRepeat, setPressed } from './ui.js';
import { createChordPicker } from './picker.js';
import { Microphone } from './microphone.js';
import { Tuner } from './tuner.js';
import { Accompaniment } from './accompaniment.js';
import { Metronome, METERS } from './metronome.js';
import { CatchGame, RANGES, TOLERANCES, HOLD_TIMES, catchTargets } from './catch-game.js';
import { WalkJudge } from './walk.js';

const ANALYSIS_INTERVAL_MS = 30;
const NEXT_CHORD_PAUSE_MS = 700;   // show the completed chord briefly …
const MOVE_UP_MS = 600;            // … then let the next one move up (see .panel in catch.css)

// ?simulate=110 replaces the microphone by an inaudible test tone; simulate(hz) changes it.
const simulateHz = Number(new URLSearchParams(location.search).get('simulate')) || 0;

let ctx = null;
let mic = null;
let accompaniment = null;
let metronome = null;
let timer = null;

// One AudioContext for the microphone, the chord and the game sounds. Browsers only
// let audio start from a user action, so it is created by the first click that needs it.
function startAudio() {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    mic = new Microphone(ctx, { boostDb: settings.micBoost, simulateHz });
    mic.onEnded = () => { stopGame(); setMicStatus('The microphone was disconnected.'); };
    accompaniment = new Accompaniment(ctx, { volume: settings.chordVolume });
    accompaniment.setChord(chordFrequencies());
    const accents = METERS.find((m) => m.id === settings.meter).accents;
    metronome = new Metronome(ctx, { bpm: settings.bpm, accents, volume: settings.clickVolume });
  }
  if (ctx.state !== 'running') ctx.resume();
}

const chordFrequencies = () => voicing(chord).map((m) => midiToFreq(m, settings.a4));

const tuner = new Tuner({ a4: settings.a4, offset: settings.micOffset });
const range = () => RANGES.find((r) => r.id === settings.catchRange);
const symbol = ({ root, type }) => { const c = buildChord(root, type); return pretty(c.root) + c.type.suffix; };

// ---------- rounds and the chord sequence ----------
//
// With an empty sequence the game plays the chord selected in the picker. Otherwise it
// plays the sequence in order. The next chord is shown dimmed below the current one;
// when every note of the current chord is caught, the current chord collapses, the
// next one moves up and the one after it grows in from below (hidden until then).

let chord = null;
let game = null;
let index = 0;            // position in the sequence
let nextTimer = null;     // pending switch to the next chord
let totals = null;        // { start, notes, centsSum } over the whole sequence
let results = [];         // Walk: { good, total } per chord, of the latest pass
let lastPass = null;      // Walk with Loop: share of good notes in the last full pass
let pass = 1;             // which time through the sequence (see Repeat)
let run = null;           // Walk: statistics of the whole run, for the summary
let countInEnd = null;    // Walk: when the count-in bar ends (ms)
let countInTimers = [];   // Walk: things that start or stop when the count-in ends
let chordEnd = null;      // Walk: when the current chord's time is up (ms)
let judge = null;         // Walk: rates the notes of the current chord (walk.js)

// Two games:
// - Catch all (default): a chord stays until every note in the range is caught.
// - Walk: each chord lasts one bar at the metronome's tempo and meter, then the next one
//   comes. The player walks in a chosen rhythm (1 or 2 notes per bar, or every
//   beat); each expected note is rated (on time, chord tone, in tune), see walk.js.
const timed = () => settings.catchMode === 'walk';
function beatsPerBar() {
  const beats = METERS.find((m) => m.id === settings.meter).accents.length;
  return beats > 1 ? beats : 4; // meter "Off" counts as 4/4
}
const beatsPerChord = () => beatsPerBar(); // one bar per chord
const chordDuration = () => beatsPerChord() * 60000 / settings.bpm;
const slotsPerChord = () => settings.walkNotes || beatsPerBar();

function createJudge() {
  const slotMs = chordDuration() / slotsPerChord();
  return new WalkJudge({
    start: chordEnd - chordDuration(), slotMs, count: slotsPerChord(),
    tolerance: settings.catchTolerance,
    isChordTone: (midi) => !!findChordTone(chord, ((midi % 12) + 12) % 12),
  });
}

const sequence = () => settings.catchSequence;
const pickerChord = () => ({ root: settings.root, type: settings.type });
/** The chords being played: the list, or the picker's chord when the list is empty. */
const playlist = () => (sequence().length ? sequence() : [pickerChord()]);
const currentSpec = () => playlist()[index];
/** Index of the chord after `i`: wraps around while passes remain (Repeat), else null. */
function after(i) {
  if (i + 1 < playlist().length) return i + 1;
  return settings.catchRepeats === 0 || pass < settings.catchRepeats ? 0 : null;
}

/** Start again from the first chord. */
function restart() {
  clearTimeout(nextTimer);
  if (running() && timed()) stopGame(); // a running walk cannot change underneath
  index = 0;
  pass = 1;
  // passes: [{ good, total, chords: [{ chord, slots: [{ result, midi, cents }] }] }]
  run = { passes: [{ good: 0, total: 0, chords: [] }], chords: [], good: 0, off: 0, wrong: 0, miss: 0, cents: [] };
  countInEnd = null;
  showSummary(false);
  totals = { start: null, notes: 0, centsSum: 0 };
  results = [];
  lastPass = null;
  chordEnd = null;
  startChord();
}

function startChord() {
  const spec = currentSpec();
  chord = buildChord(spec.root, spec.type);
  const { low, high } = range();
  // In Walk the grid is a map of the notes played, so a short hold is enough there.
  const holdMs = timed() ? Math.min(settings.catchHold, 250) : settings.catchHold;
  game = new CatchGame(chord, { low, high, tolerance: settings.catchTolerance, holdMs });
  judge = null;
  tuner.reset();
  renderPanels();
  renderNow(null);
  accompaniment?.setChord(chordFrequencies()); // the chord sound follows the current chord
  renderSequence();
  if (!timed()) setFeedback(running() ? 'Play a chord tone and hold it in tune.' : 'Press Start game to play.');
  else if (!running()) setFeedback('Press Start game: one bar to count in, then walk.');
  document.querySelector('.progress').classList.toggle('timer', timed());
  document.querySelector('.score').classList.toggle('walk', timed());
  renderDots();
}

/** Timed mode: the current chord's time is up. */
function timeUp() {
  judge ??= createJudge();
  judge.update(Infinity, null, -Infinity); // rate the remaining slots (missed)
  results[index] = { good: judge.good, total: slotsPerChord() };
  // Statistics for the summary
  const p = run.passes[pass - 1];
  const c = (run.chords[index] ??= { good: 0, total: 0 });
  for (const slot of judge.slots) {
    run[slot.result]++;
    if (slot.result === 'good' || slot.result === 'off') run.cents.push(slot.cents);
  }
  p.good += judge.good; p.total += slotsPerChord();
  p.chords.push({ chord, slots: judge.slots.map(({ result, midi, cents }) => ({ result, midi, cents })) });
  c.good += judge.good; c.total += slotsPerChord();

  const next = after(index);
  const passDone = next === null || next === 0;
  if (passDone && p.good === p.total) fanfare();
  if (next === null) {
    stopGame();
    renderStrip();
    setFeedback(`Done: ${run.good} of ${run.good + run.off + run.wrong + run.miss} notes on time and in tune`, 'done');
    showSummary(true);
    return;
  }
  if (passDone) { // the sequence starts again
    lastPass = Math.round(100 * p.good / p.total);
    pass++;
    run.passes.push({ good: 0, total: 0, chords: [] });
  }
  const nextEnd = chordEnd + chordDuration(); // stays on the beat, no drift
  index = next;
  startChord(); // straight away: the next chord's time is already running
  chordEnd = nextEnd;
}

function chordDone(now) {
  if (timed()) return; // Walk: the chord changes with the bar, not when the grid is full
  totals.start ??= game.started;
  totals.notes += game.targets.length;
  totals.centsSum += game.accuracy * game.targets.length;
  const next = after(index);
  renderStrip(true);
  if (next === null) {
    const avg = (totals.centsSum / totals.notes).toFixed(1);
    const time = formatTime(now - totals.start);
    setFeedback(sequence().length > 1
      ? `Sequence complete: ${sequence().length} chords, ${totals.notes} notes in ${time} · ${avg} ¢ average`
      : `All ${game.targets.length} caught in ${time} · ${avg} ¢ average`, 'done');
    fanfare();
    return;
  }
  if (next === 0) { // Repeat: the sequence starts again
    pass++;
    totals = { start: null, notes: 0, centsSum: 0 };
    setFeedback(`Sequence complete! Again from ${symbol(playlist()[0])}`, 'done');
    fanfare();
  } else {
    setFeedback(`All caught! Next: ${symbol(playlist()[next])}`, 'done');
    chime(chord.tones[0].pc + 60);
  }
  nextTimer = setTimeout(() => {
    document.querySelector('.panel.current')?.classList.add('leaving');
    document.querySelector('.panel.next')?.classList.add('promoting');
    document.querySelector('.panel.upcoming')?.classList.add('revealing');
    nextTimer = setTimeout(() => {
      index = next;
      startChord();
    }, MOVE_UP_MS);
  }, NEXT_CHORD_PAUSE_MS);
}

const showPicker = createChordPicker(
  { roots: $('roots'), qualities: $('qualities'), extensions: $('extensions') },
  (root, type) => {
    update('root', root);
    update('type', type);
    showPicker(root, type);
    if (!sequence().length) restart(); // the picker chord is the one being played
    renderSequence();
  },
);

function setSequence(list) {
  update('catchSequence', list);
  restart();
}

$('seq-add').addEventListener('click', () => {
  const wasEmpty = !sequence().length;
  update('catchSequence', [...sequence(), pickerChord()]);
  if (wasEmpty) {
    restart(); // switch from the picker chord to the sequence
  } else {
    renderSequence();
    renderPanels(); // show the new chord as next/upcoming, keeping the current progress
  }
});
$('seq-clear').addEventListener('click', () => setSequence([]));
$('new-round').addEventListener('click', restart);

function renderSequence() {
  $('seq-add').textContent = `+ Add ${symbol(pickerChord())} to the list`;
  $('seq-clear').classList.toggle('unused', !sequence().length); // keeps its space
  $('seq-hint').textContent = sequence().length
    ? `${sequence().length} chord${sequence().length > 1 ? 's' : ''}, played in order`
    : `Empty: the game uses the chord selected below (${symbol(pickerChord())}).`;
  $('seq-list').replaceChildren(...sequence().map((spec, i) => {
    const li = document.createElement('li');
    li.className = 'chip';
    li.append(symbol(spec));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.setAttribute('aria-label', `Remove ${symbol(spec)}`);
    remove.addEventListener('click', () => setSequence(sequence().filter((_, j) => j !== i)));
    li.append(remove);
    return li;
  }));
  renderStrip();
}

/** One-line overview of the sequence on the board: done ✓, current, upcoming. */
function renderStrip(currentDone = false) {
  const seq = sequence();
  const items = seq.map((spec, i) => {
    const result = i === index && running() ? null : results[i]; // the playing chord has no result yet
    const done = !result && (i < index || (i === index && currentDone));
    const li = document.createElement('li');
    if (result) { // timed mode: caught / total of the latest pass
      li.className = result.good === result.total ? 'done' : 'partial';
      li.textContent = `${symbol(spec)} ${result.good}/${result.total}`;
      return li;
    }
    li.className = done ? 'done' : i === index ? 'current' : '';
    li.textContent = (done ? '✓ ' : '') + symbol(spec);
    if (i === index) li.setAttribute('aria-current', 'step');
    return li;
  });
  // With an empty list the game plays the picker's chord: show that one as current.
  if (!seq.length) {
    const li = document.createElement('li');
    li.className = 'current';
    li.textContent = symbol(pickerChord());
    li.setAttribute('aria-current', 'step');
    items.push(li);
  }
  if (settings.catchRepeats !== 1) {
    const loop = document.createElement('li');
    loop.className = 'loop';
    const of = settings.catchRepeats === 0 ? '∞' : settings.catchRepeats;
    loop.textContent = `↻ ${pass}/${of}` + (lastPass === null ? '' : ` · last pass ${lastPass} %`);
    loop.title = 'Which time through the sequence';
    items.push(loop);
  }
  $('strip').replaceChildren(...items);
}

// ---------- board ----------

let cells = new Map(); // midi -> cell element
let liveMidi = null;

function renderPanels() {
  cells = new Map();
  liveMidi = null;
  const panels = [buildPanel(chord, game.targets, 'current')];
  // The next chord (dimmed) and the one after it (hidden, revealed when moving up).
  const next = after(index);
  const upcoming = next === null ? null : after(next);
  for (const [i, role] of [[next, 'next'], [upcoming, 'upcoming']]) {
    if (i === null) break;
    const c = buildChord(playlist()[i].root, playlist()[i].type);
    panels.push(buildPanel(c, catchTargets(c, range().low, range().high), role));
  }
  $('panels').replaceChildren(...panels);
  for (const t of game.targets) if (t.caught || t.last !== null) renderCell(t);
  renderScore();
  renderClock(0);
}

/** One chord: its symbol and a grid with a row per chord tone and a column per octave. */
function buildPanel(panelChord, targets, role) {
  const panel = document.createElement('section');
  panel.className = `panel ${role}`;
  const seq = sequence();
  const tag = role !== 'current' ? 'Next' : seq.length > 1 ? `Chord ${index + 1} of ${seq.length}` : '';
  panel.innerHTML = `
    <div class="panel-inner"><div class="panel-body">
      <div class="panel-head">
        <span class="panel-chord">${pretty(panelChord.root)}${panelChord.type.suffix}</span>
        <span class="panel-sub">${range().name}</span>
        <span class="panel-tag">${tag}</span>
      </div>
      <div class="grid"></div>
    </div></div>`;

  // Columns come from the range, not the chord, so every chord has the same columns
  // (and gauge widths); the chord's own octaves are added for spellings like C♭.
  const { low, high } = range();
  const rangeOctaves = Array.from({ length: high - low + 1 }, (_, i) => Math.floor((low + i) / 12) - 1);
  const octaves = [...new Set([...rangeOctaves, ...targets.map((t) => t.octave)])].sort((a, b) => a - b);
  const grid = panel.querySelector('.grid');
  grid.style.setProperty('--cols', octaves.length);
  const nodes = [document.createElement('span')];
  for (const o of octaves) {
    nodes.push(Object.assign(document.createElement('span'), { className: 'col-head', textContent: `Octave ${o}` }));
  }
  for (const tone of panelChord.tones) {
    const label = document.createElement('div');
    label.className = 'tone-label';
    label.innerHTML = `<span class="name">${pretty(tone.name)}</span><span class="interval">${tone.label}</span>`;
    nodes.push(label);
    for (const o of octaves) {
      const target = targets.find((t) => t.tone.name === tone.name && t.octave === o);
      nodes.push(target
        ? createCell(target, role === 'current')
        : Object.assign(document.createElement('div'), { className: 'cell empty' }));
    }
  }
  grid.replaceChildren(...nodes);
  return panel;
}

function createCell(target, playable) {
  const cell = document.createElement('div');
  cell.className = 'cell';
  cell.style.setProperty('--tol', settings.catchTolerance);
  cell.innerHTML = `
    <span class="cell-note">${pretty(target.tone.name)}<sub>${target.octave}</sub></span>
    <div class="gauge"><span class="gauge-zone"></span><span class="gauge-center"></span><span class="gauge-dot"></span></div>
    <span class="cell-cents">–</span>
    <span class="cell-hold"></span>`;
  if (playable) cells.set(target.midi, cell);
  return cell;
}

const formatCents = (c) => `${c > 0.5 ? '+' : c < -0.5 ? '−' : '±'}${Math.abs(Math.round(c))} ¢`;

function formatTime(ms) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// The small gauges are scaled to the tolerance rather than to cents: the in-tune
// window is always the middle third, and the ends are at 3 × the tolerance (beyond
// that the dot stays at the edge). Returns −50 … +50 (% from the centre).
const GAUGE_SPAN = 3; // gauge half-width, in tolerances
function gaugePosition(cents) {
  return Math.max(-1, Math.min(1, cents / (GAUGE_SPAN * settings.catchTolerance))) * 50;
}

function renderCell(target, hold = 0) {
  const cell = cells.get(target.midi);
  if (!cell) return;
  const shown = target.caught ? target.cents : target.last;
  cell.classList.toggle('landed', shown !== null);
  cell.classList.toggle('caught', target.caught);
  cell.classList.toggle('off', !target.caught && shown !== null && Math.abs(shown) > game.tolerance);
  cell.style.setProperty('--x', shown === null ? 0 : gaugePosition(shown));
  cell.style.setProperty('--hold', hold);
  cell.querySelector('.cell-cents').textContent =
    shown === null ? '–' : target.caught ? `✓ ${formatCents(shown)}` : formatCents(shown);
}

function setLive(midi) {
  if (midi === liveMidi) return;
  cells.get(liveMidi)?.classList.remove('live');
  liveMidi = midi;
  cells.get(midi)?.classList.add('live');
}

/**
 * Top right: caught / total notes, or in timed mode the beat of this chord / its beats
 * (with the notes in the small line below). The bar shows notes caught or time passed.
 */
function renderScore(now = performance.now()) {
  const caught = game.caughtCount;
  const total = game.targets.length;
  const acc = game.accuracy;
  $('accuracy').textContent = acc === null ? '– ¢ avg' : `${acc.toFixed(1)} ¢ avg`;
  const progress = document.querySelector('.progress');
  if (timed() && chordEnd !== null) {
    const passed = 1 - Math.max(0, chordEnd - now) / chordDuration();
    $('clock').textContent = `${judge?.good ?? 0}/${slotsPerChord()} on time`;
    progress.style.setProperty('--done', Math.max(0, passed));
    renderDots(now);
    return;
  }
  $('caught').textContent = caught;
  $('total').textContent = total;
  progress.style.setProperty('--done', caught / total);
}

function renderClock(now) {
  $('clock').textContent = formatTime(game.started === null ? 0 : (game.finished ?? now) - game.started);
}

/** The note heard right now, whether or not it is a target. */
function renderNow(note) {
  const noteEl = $('now-note');
  const centsEl = $('now-cents');
  const needle = $('needle');
  $('tuner-zone').style.setProperty('--tol', settings.catchTolerance);
  if (!note) {
    needle.className = 'tuner-needle';
    noteEl.textContent = '–';
    noteEl.className = 'now-note idle';
    centsEl.textContent = listening() ? 'listening…' : '';
    centsEl.className = 'now-cents';
    return;
  }
  const pc = ((note.midi % 12) + 12) % 12;
  const tone = findChordTone(chord, pc);
  const name = tone ? tone.name : defaultName(pc, chord.root);
  const kind = !tone ? 'bad' : Math.abs(note.cents) <= game.tolerance ? 'good' : 'warn';
  noteEl.innerHTML = `${pretty(name)}<sub>${octaveFor(note.midi, name)}</sub>`;
  noteEl.className = `now-note ${kind}`;
  centsEl.textContent = formatCents(note.cents);
  centsEl.className = `now-cents ${kind}`;
  needle.style.left = `${50 + Math.max(-50, Math.min(50, note.cents))}%`;
  needle.className = 'tuner-needle visible' + (kind === 'good' ? ' in-tune' : kind === 'bad' ? ' wrong' : '');
}

function setFeedback(text, kind = '') {
  const el = $('feedback');
  if (el.textContent !== text) el.textContent = text;
  el.className = 'feedback ' + kind;
}

// ---------- listening loop ----------

function analyse() {
  const now = performance.now();
  const { freq, level } = mic.read();
  $('mic-level').value = Math.max(0, 60 + 20 * Math.log10(level));
  const note = tuner.update(freq, now);
  renderNow(note);
  if (!playing) return; // mic test: level and tuner only
  // Only fresh readings count for catching: the tuner keeps showing a note briefly
  // after it fades, which must not complete a hold.
  const fresh = freq != null ? note : null;
  const result = game.update(fresh, now);
  setLive(result.target?.midi ?? null);
  if (timed()) {
    if (chordEnd === null) return;
    if (now < countInEnd) { // count-in bar: show the beat, rate nothing yet
      const beatMs = 60000 / settings.bpm;
      const beat = Math.floor((now - (countInEnd - beatsPerBar() * beatMs)) / beatMs) + 1;
      setFeedback(`Count-in: ${Array.from({ length: beatsPerBar() }, (_, i) => (i < beat ? i + 1 : '·')).join('  ')}`);
      return;
    }
    judge ??= createJudge();
    walkFeedback(judge.update(now, fresh, 20 * Math.log10(Math.max(level, 1e-6))));
    if (result.target) renderCell(result.target); // the grid as a map (no hold bar)
    renderScore(now);
    if (now >= chordEnd) timeUp();
    return;
  }
  renderClock(now);

  if (game.done && result.event !== 'caught') return; // keep the result on screen
  const name = result.target && `${pretty(result.target.tone.name)}${result.target.octave}`;
  switch (result.event) {
    case 'silence':
      setFeedback('Play a chord tone and hold it in tune.');
      break;
    case 'wrong':
      setFeedback(`Not in ${pretty(chord.root)}${chord.type.suffix}`, 'bad');
      break;
    case 'outside':
      setFeedback(`Outside the range ${range().name}`, 'warn');
      break;
    case 'landing':
      renderCell(result.target);
      if (result.target.caught) setFeedback(`${name} is already caught`);
      else setFeedback(`${name} ${formatCents(result.target.last)} · ${result.target.last > 0 ? 'too sharp' : 'too flat'}`, 'warn');
      break;
    case 'holding':
      renderCell(result.target, result.progress);
      setFeedback(`${name} ${formatCents(result.target.last)} · hold it…`, 'good');
      break;
    case 'caught':
      renderCell(result.target);
      cells.get(result.target.midi)?.classList.add('just-caught');
      renderScore();
      if (game.done) {
        chordDone(now);
      } else {
        setFeedback(`Caught ${name}!`, 'good');
        chime(result.target.midi);
      }
      break;
  }
}

/** Walk: say how each expected note went. */
function walkFeedback(rated) {
  for (const { index: i, result, note } of rated) {
    const n = i + 1;
    const name = note && pretty(defaultName(((note.midi % 12) + 12) % 12, chord.root));
    if (result === 'good') setFeedback(`Note ${n}: ${name} ${formatCents(note.cents)} ✓`, 'good');
    else if (result === 'off') setFeedback(`Note ${n}: ${name} ${formatCents(note.cents)} · out of tune`, 'warn');
    else if (result === 'wrong') setFeedback(`Note ${n}: ${name} is not in ${pretty(chord.root)}${chord.type.suffix}`, 'bad');
    else setFeedback(`Note ${n}: missed`, 'warn');
  }
}

/** Walk: one dot per expected note of the current chord, coloured by its rating. */
function renderDots(now = performance.now()) {
  const box = $('slot-dots');
  const count = timed() ? slotsPerChord() : 0;
  if (box.children.length !== count) {
    box.replaceChildren(...Array.from({ length: count }, () => document.createElement('span')));
  }
  if (!count) return;
  const slotMs = chordDuration() / count;
  const start = chordEnd === null ? null : chordEnd - chordDuration();
  [...box.children].forEach((dot, i) => {
    const result = judge?.slots[i].result;
    const current = start !== null && !result && now >= start + i * slotMs - 100 && now < start + (i + 1) * slotMs;
    dot.className = (result ?? '') + (current ? ' now' : '');
  });
}

// ---------- Walk: summary after a run ----------

/** A played note for the summary: name with octave, and cents unless it was a wrong note. */
function slotText(c, { result, midi, cents }) {
  if (result === 'miss') return '–';
  const pc = ((midi % 12) + 12) % 12;
  const tone = findChordTone(c, pc);
  const name = tone ? tone.name : defaultName(pc, c.root);
  const label = `${pretty(name)}<sub>${octaveFor(midi, name)}</sub>`;
  return result === 'wrong' ? label : `${label} <small>${formatCents(cents)}</small>`;
}

const RATINGS = [ // [minimum %, title, stars]
  [95, 'Excellent walking!', 5], [85, 'Great walking', 4], [70, 'Good walking', 3],
  [50, 'Getting there', 2], [0, 'Keep practising', 1],
];

function showSummary(show) {
  $('summary').hidden = !show;
  $('panels').hidden = show;
  if (!show) return;
  const total = run.good + run.off + run.wrong + run.miss;
  const pct = total ? Math.round(100 * run.good / total) : 0;
  const [, title, stars] = RATINGS.find(([min]) => pct >= min);
  $('sum-score').textContent = `${pct} %`;
  $('sum-score').className = 'summary-score' + (pct >= 70 ? '' : pct >= 50 ? ' mid' : ' low');
  $('sum-title').textContent = title;
  $('sum-stars').textContent = '★'.repeat(stars) + '☆'.repeat(5 - stars);
  const notes = settings.walkNotes ? `${settings.walkNotes} per bar` : 'every beat';
  $('sum-sub').textContent = `${run.passes.length} pass${run.passes.length > 1 ? 'es' : ''} · ` +
    `${total} notes · ${settings.bpm} BPM · ${notes}`;
  $('sum-good').textContent = run.good;
  $('sum-off').textContent = run.off;
  $('sum-wrong').textContent = run.wrong;
  $('sum-miss').textContent = run.miss;

  // Per pass: every chord with the notes played on its dots.
  $('sum-passes').replaceChildren(...run.passes.map((p, i) => {
    const row = document.createElement('div');
    row.className = 'pass-row';
    const share = p.total ? Math.round(100 * p.good / p.total) : 0;
    row.innerHTML = `<div class="pass-label">Pass ${i + 1}<em>${share} %</em></div>`;
    const chords = document.createElement('div');
    chords.className = 'pass-chords';
    for (const { chord: c, slots } of p.chords) {
      const group = document.createElement('div');
      group.className = 'pass-chord';
      group.innerHTML = `<span class="pass-symbol">${pretty(c.root)}${c.type.suffix}</span>`;
      for (const slot of slots) {
        const note = document.createElement('span');
        note.className = `played ${slot.result}`;
        note.innerHTML = slotText(c, slot);
        note.title = { good: 'on time, in tune', off: 'out of tune', wrong: 'not in the chord', miss: 'missed' }[slot.result];
        group.append(note);
      }
      chords.append(group);
    }
    row.append(chords);
    return row;
  }));

  const shares = run.chords.map((c) => (c ? c.good / c.total : 1));
  const weakest = Math.min(...shares);
  $('sum-chords').replaceChildren(...run.chords.map((c, i) => {
    const chip = document.createElement('span');
    chip.textContent = `${symbol(playlist()[i])} ${c.good}/${c.total}`;
    if (shares[i] === weakest && weakest < 1 && run.chords.length > 1) chip.className = 'weak';
    return chip;
  }));

  if (!run.cents.length) {
    $('sum-tuning').textContent = 'No chord tones played.';
  } else {
    const mean = run.cents.reduce((a, b) => a + b, 0) / run.cents.length;
    const spread = run.cents.reduce((a, b) => a + Math.abs(b), 0) / run.cents.length;
    const tendency = mean > 3 ? `you tend to play sharp (${formatCents(mean)} on average)`
      : mean < -3 ? `you tend to play flat (${formatCents(mean)} on average)` : 'no tendency to sharp or flat';
    $('sum-tuning').textContent = `Chord tones were ${spread.toFixed(1)} ¢ off on average; ${tendency}.`;
  }
}

$('sum-again').addEventListener('click', () => startGame());
$('sum-close').addEventListener('click', () => showSummary(false));

// ---------- sounds ----------

function blip(freq, when, length = 0.18, peak = 0.12) {
  const osc = new OscillatorNode(ctx, { type: 'triangle', frequency: freq });
  const gain = new GainNode(ctx, { gain: 0 });
  osc.connect(gain).connect(ctx.destination);
  gain.gain.setValueAtTime(0, when);
  gain.gain.linearRampToValueAtTime(peak, when + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.001, when + length);
  osc.start(when);
  osc.stop(when + length + 0.02);
}

// Short two-note chime on the caught pitch class, two octaves up so it stays out of
// the bass range the microphone listens to.
function chime(midi) {
  if (!settings.catchGameSounds) return;
  const t = ctx.currentTime;
  blip(midiToFreq(midi + 24, settings.a4), t);
  blip(midiToFreq(midi + 31, settings.a4), t + 0.08);
}

function fanfare() {
  if (!settings.catchGameSounds) return;
  const t = ctx.currentTime;
  const root = chord.tones[0].pc;
  chord.tones.forEach((tone, i) => blip(midiToFreq(72 + root + tone.semis, settings.a4), t + i * 0.1, 0.35));
}

// ---------- game start / stop, mic test ----------
//
// The microphone can run on its own (Test mic: level meter and tuner only) or as part
// of the game. Start game opens it if needed and, if ticked, starts the chord sound and
// the metronome; Stop game stops all of them.

let playing = false;
const listening = () => mic?.running ?? false;
const running = () => playing;
const setMicStatus = (text) => { $('mic-status').textContent = text; };
const gameButton = $('game-btn');

function showGameState() {
  setPressed(gameButton, playing);
  gameButton.textContent = playing ? 'Stop game' : 'Start game';
  setPressed($('mic-test'), listening());
  $('mic-test').disabled = playing;
}

/** Open the microphone and start reading it. Returns false if that failed. */
async function openMic() {
  if (listening()) return true;
  startAudio();
  try {
    await mic.start();
    tuner.reset();
    timer = setInterval(analyse, ANALYSIS_INTERVAL_MS);
    setMicStatus(`Listening on: ${mic.label}`);
    return true;
  } catch (err) {
    setMicStatus(`Microphone unavailable: ${err.message}`);
    return false;
  }
}

function closeMic() {
  clearInterval(timer);
  mic?.stop();
  renderNow(null);
  $('mic-level').value = 0;
}

async function startGame() {
  gameButton.disabled = true;
  const ok = await openMic();
  gameButton.disabled = false;
  if (!ok) return;
  if (timed()) restart(); // a fresh run
  playing = true;
  tuner.reset();
  if (settings.catchPlayChord && !timed()) accompaniment.start();
  if (timed()) {
    // One bar of clicks to count in (even with the metronome off), then the first chord.
    // The metronome's first click is 50 ms after its start (see Metronome.start).
    const countInMs = beatsPerBar() * 60000 / settings.bpm;
    countInEnd = performance.now() + 50 + countInMs;
    chordEnd = countInEnd + chordDuration();
    metronome.start();
    if (!settings.catchMetronome) countInTimers.push(setTimeout(() => metronome.stop(), 50 + countInMs - 60));
    // The chord sound starts with the first chord, not during the count-in.
    if (settings.catchPlayChord) countInTimers.push(setTimeout(() => accompaniment.start(), 50 + countInMs));
    renderScore();
  } else {
    if (settings.catchMetronome) metronome.start();
    if (!game.done) setFeedback('Play a chord tone and hold it in tune.');
  }
  showGameState();
}

function stopGame() {
  playing = false;
  chordEnd = null;
  countInEnd = null;
  clearTimeout(nextTimer);
  countInTimers.forEach(clearTimeout);
  countInTimers = [];
  closeMic();
  accompaniment?.stop();
  metronome?.stop();
  setLive(null);
  showGameState();
  if (!game.done) setFeedback('Press Start game to play.');
}

gameButton.addEventListener('click', () => (playing ? stopGame() : startGame()));

$('mic-test').addEventListener('click', async () => {
  if (listening()) closeMic();
  else await openMic();
  showGameState();
});

// ---------- settings ----------

$('play-chord').checked = settings.catchPlayChord;
// The chord and the metronome only sound while the game runs.
$('play-chord').addEventListener('change', (e) => {
  update('catchPlayChord', e.target.checked);
  if (!running()) return;
  if (!e.target.checked) accompaniment.stop();
  else if (countInEnd && performance.now() < countInEnd) { // wait for the first chord
    countInTimers.push(setTimeout(() => settings.catchPlayChord && accompaniment.start(), countInEnd - performance.now()));
  } else accompaniment.start();
});

$('play-metro').checked = settings.catchMetronome;
$('play-metro').addEventListener('change', (e) => {
  update('catchMetronome', e.target.checked);
  if (!running()) return;
  if (e.target.checked) metronome.start();
  else metronome.stop();
});

$('click-volume').value = settings.clickVolume;
$('click-volume').addEventListener('input', (e) => {
  update('clickVolume', e.target.valueAsNumber);
  metronome?.setVolume(settings.clickVolume);
});

function setBpm(bpm) {
  update('bpm', Math.min(300, Math.max(30, Math.round(bpm)))); // ignored if not a number
  $('bpm').value = settings.bpm;
  if (metronome) metronome.bpm = settings.bpm;
}
$('bpm').value = settings.bpm;
$('bpm').addEventListener('change', (e) => setBpm(e.target.valueAsNumber));
holdRepeat($('bpm-down'), () => setBpm(settings.bpm - 1));
holdRepeat($('bpm-up'), () => setBpm(settings.bpm + 1));

// Meter (shared with the Chord Trainer page, same buttons)
const refreshMeters = choiceGroup($('meters'), METERS.map((m) => ({ label: m.name, value: m.id })), {
  isSelected: (v) => v === settings.meter,
  onPick: (v) => {
    update('meter', v);
    metronome?.setAccents(METERS.find((m) => m.id === settings.meter).accents);
    refreshMeters();
  },
});

$('chord-volume').value = settings.chordVolume;
$('chord-volume').addEventListener('input', (e) => {
  update('chordVolume', e.target.valueAsNumber);
  accompaniment?.setVolume(settings.chordVolume);
});

$('game-sounds').checked = settings.catchGameSounds;
$('game-sounds').addEventListener('change', (e) => update('catchGameSounds', e.target.checked));

const refreshRanges = choiceGroup($('ranges'), RANGES.map((r) => ({ label: r.name, value: r.id })), {
  isSelected: (v) => v === settings.catchRange,
  onPick: (v) => { update('catchRange', v); refreshRanges(); restart(); },
});

$('repeats').value = String(settings.catchRepeats);
$('repeats').addEventListener('change', (e) => {
  update('catchRepeats', Number(e.target.value));
  renderPanels(); // the chord after the last one appears or disappears
  renderSequence();
});

// Game tabs: each shows only its own settings (the sections have the same height).
function showMode() {
  $('mode-all').hidden = timed();
  $('mode-walk').hidden = !timed();
}
const refreshModes = choiceGroup($('modes'), [{ label: 'Catch all', value: 'all' }, { label: 'Walk', value: 'walk' }], {
  isSelected: (v) => v === settings.catchMode,
  onPick: (v) => {
    update('catchMode', v);
    refreshModes();
    showMode();
    if (running()) stopGame();
    restart();
  },
});
showMode();

function walkSetting(id, key, items) {
  const refresh = choiceGroup($(id), items, {
    isSelected: (v) => Number(v) === settings[key],
    onPick: (v) => { update(key, Number(v)); refresh(); if (running()) stopGame(); restart(); },
  });
}
walkSetting('walk-notes', 'walkNotes', [{ label: '1 per bar', value: '1' }, { label: '2 per bar', value: '2' }, { label: 'Every beat', value: '0' }]);

const refreshHolds = choiceGroup($('holds'), HOLD_TIMES.map((ms) => ({ label: `${ms / 1000} s`, value: String(ms) })), {
  isSelected: (v) => Number(v) === settings.catchHold,
  onPick: (v) => { update('catchHold', Number(v)); refreshHolds(); restart(); },
});

const refreshTolerances = choiceGroup($('tolerances'), TOLERANCES.map((t) => ({ label: `±${t} ¢`, value: String(t) })), {
  isSelected: (v) => Number(v) === settings.catchTolerance,
  onPick: (v) => { update('catchTolerance', Number(v)); refreshTolerances(); restart(); },
});

function showBoost() {
  $('mic-boost').value = settings.micBoost;
  $('mic-boost-value').textContent = `+${settings.micBoost} dB`;
}
$('mic-boost').addEventListener('input', (e) => {
  update('micBoost', e.target.valueAsNumber);
  mic?.setBoost(settings.micBoost);
  showBoost();
});

// Typing allows half-hertz steps; − / + change by 1 Hz (hold to repeat).
function setA4(hz) {
  if (update('a4', Math.min(480, Math.max(400, Math.round(hz * 2) / 2)))) {
    tuner.setA4(settings.a4);
    accompaniment?.setChord(chordFrequencies());
  }
  $('a4').value = settings.a4;
}
$('a4').value = settings.a4;
$('a4').addEventListener('change', (e) => setA4(e.target.valueAsNumber));
holdRepeat($('a4-down'), () => setA4(settings.a4 - 1));
holdRepeat($('a4-up'), () => setA4(settings.a4 + 1));

// ---------- start ----------

showPicker(settings.root, settings.type);
showBoost();
restart();
if (simulateHz) window.simulate = (hz) => mic?.simulate(hz);
