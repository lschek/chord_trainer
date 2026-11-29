// catch.js — the "Catch the Chord" page: wires picker, microphone, tuner and game board.

import { buildChord, pretty, midiToFreq } from './chords.js';
import { settings, update } from './settings.js';
import { $, choiceGroup, setPressed } from './ui.js';
import { createChordPicker } from './picker.js';
import { Microphone } from './microphone.js';
import { Tuner } from './tuner.js';
import { CatchGame, RANGES, TOLERANCES } from './catch-game.js';

const ANALYSIS_INTERVAL_MS = 30;

// ?simulate=110 replaces the microphone by an inaudible test tone; simulate(hz) changes it.
const simulateHz = Number(new URLSearchParams(location.search).get('simulate')) || 0;

let ctx = null;
let mic = null;
let game = null;
let chord = null;
let timer = null;
let cells = new Map(); // midi -> cell element
let liveMidi = null;

const tuner = new Tuner({ a4: settings.a4, offset: settings.micOffset });
const range = () => RANGES.find((r) => r.id === settings.catchRange);

// ---------- chord and round ----------

const showPicker = createChordPicker(
  { roots: $('roots'), qualities: $('qualities'), extensions: $('extensions') },
  (root, type) => {
    update('root', root);
    update('type', type);
    newRound();
  },
);

function newRound() {
  chord = buildChord(settings.root, settings.type);
  showPicker(settings.root, settings.type);
  const { low, high } = range();
  game = new CatchGame(chord, { low, high, tolerance: settings.catchTolerance });
  renderBoard();
  setFeedback(micRunning() ? 'Play a chord tone and hold it in tune.' : 'Start the microphone to play.');
}

$('new-round').addEventListener('click', newRound);

// ---------- board ----------

function renderBoard() {
  const r = range();
  $('chord-symbol').textContent = pretty(chord.root) + chord.type.suffix;
  const names = chord.tones.map((t) => pretty(t.name));
  $('board-sub').textContent =
    `Catch every ${names.slice(0, -1).join(', ')} and ${names.at(-1)} from ${r.name.replace('–', ' to ')}`;

  const octaves = [...new Set(game.targets.map((t) => t.octave))].sort((a, b) => a - b);
  const grid = $('grid');
  grid.style.setProperty('--cols', octaves.length);
  cells = new Map();
  liveMidi = null;

  const nodes = [document.createElement('span')];
  for (const o of octaves) nodes.push(Object.assign(document.createElement('span'), { className: 'col-head', textContent: `Octave ${o}` }));
  for (const tone of chord.tones) {
    const label = document.createElement('div');
    label.className = 'tone-label';
    label.innerHTML = `<span class="name">${pretty(tone.name)}</span><span class="interval">${tone.label}</span>`;
    nodes.push(label);
    for (const o of octaves) {
      const target = game.targets.find((t) => t.tone === tone && t.octave === o);
      nodes.push(target ? createCell(target) : Object.assign(document.createElement('div'), { className: 'cell empty' }));
    }
  }
  grid.replaceChildren(...nodes);
  renderScore();
}

function createCell(target) {
  const cell = document.createElement('div');
  cell.className = 'cell';
  cell.style.setProperty('--tol', game.tolerance);
  cell.innerHTML = `
    <div class="cell-top">
      <span class="cell-note">${pretty(target.tone.name)}<sub>${target.octave}</sub></span>
      <span class="cell-cents">–</span>
    </div>
    <div class="gauge"><span class="gauge-zone"></span><span class="gauge-center"></span><span class="gauge-dot"></span></div>
    <span class="cell-hold"></span>`;
  cells.set(target.midi, cell);
  return cell;
}

const formatCents = (c) => `${c > 0.5 ? '+' : c < -0.5 ? '−' : '±'}${Math.abs(Math.round(c))} ¢`;

function renderCell(target, hold = 0) {
  const cell = cells.get(target.midi);
  if (!cell) return;
  const shown = target.caught ? target.cents : target.last;
  cell.classList.toggle('landed', shown !== null);
  cell.classList.toggle('caught', target.caught);
  cell.classList.toggle('off', !target.caught && shown !== null && Math.abs(shown) > game.tolerance);
  cell.style.setProperty('--x', shown === null ? 0 : Math.max(-50, Math.min(50, shown)));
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

function renderScore() {
  const caught = game.caughtCount;
  $('caught').textContent = caught;
  $('total').textContent = game.targets.length;
  document.querySelector('.progress').style.setProperty('--done', caught / game.targets.length);
  const acc = game.accuracy;
  $('accuracy').textContent = acc === null ? '– ¢ avg' : `${acc.toFixed(1)} ¢ avg`;
}

function renderClock(now) {
  const ms = game.started === null ? 0 : (game.finished ?? now) - game.started;
  const s = Math.floor(ms / 1000);
  $('clock').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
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
  const result = game.update(note, now);
  setLive(result.target?.midi ?? null);
  renderClock(now);

  const name = result.target && `${pretty(result.target.tone.name)}${result.target.octave}`;
  if (game.done && result.event !== 'caught') return; // keep the result on screen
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
      if (result.target.caught) setFeedback(`${name} is already caught`, '');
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
        setFeedback(`All ${game.targets.length} caught in ${$('clock').textContent} · ${game.accuracy.toFixed(1)} ¢ average`, 'done');
        fanfare();
      } else {
        setFeedback(`Caught ${name}!`, 'good');
        chime(result.target.midi);
      }
      break;
  }
}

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
  const t = ctx.currentTime;
  blip(midiToFreq(midi + 24, settings.a4), t);
  blip(midiToFreq(midi + 31, settings.a4), t + 0.08);
}

function fanfare() {
  const t = ctx.currentTime;
  chord.tones.forEach((tone, i) => blip(midiToFreq(72 + tone.semis + (chord.tones[0].pc), settings.a4), t + i * 0.1, 0.35));
}

// ---------- microphone ----------

const micRunning = () => mic?.running ?? false;
const setMicStatus = (text) => { $('mic-status').textContent = text; };

async function startMic() {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    mic = new Microphone(ctx, { boostDb: settings.micBoost, simulateHz });
    mic.onEnded = () => { stopMic(); setMicStatus('The microphone was disconnected.'); };
  }
  if (ctx.state !== 'running') ctx.resume();
  $('mic-btn').disabled = true;
  try {
    await mic.start();
    tuner.reset();
    timer = setInterval(analyse, ANALYSIS_INTERVAL_MS);
    setMicStatus(`Listening on: ${mic.label}`);
    setFeedback('Play a chord tone and hold it in tune.');
  } catch (err) {
    setMicStatus(`Microphone unavailable: ${err.message}`);
  } finally {
    $('mic-btn').disabled = false;
    setPressed($('mic-btn'), micRunning());
  }
}

function stopMic() {
  clearInterval(timer);
  mic?.stop();
  setLive(null);
  $('mic-level').value = 0;
  setPressed($('mic-btn'), false);
  if (!game.done) setFeedback('Start the microphone to play.');
}

$('mic-btn').addEventListener('click', () => (micRunning() ? stopMic() : startMic()));

// ---------- settings ----------

const refreshRanges = choiceGroup($('ranges'), RANGES.map((r) => ({ label: r.name, value: r.id })), {
  isSelected: (v) => v === settings.catchRange,
  onPick: (v) => { update('catchRange', v); refreshRanges(); newRound(); },
});

const refreshTolerances = choiceGroup($('tolerances'), TOLERANCES.map((t) => ({ label: `±${t} ¢`, value: String(t) })), {
  isSelected: (v) => Number(v) === settings.catchTolerance,
  onPick: (v) => { update('catchTolerance', Number(v)); refreshTolerances(); newRound(); },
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

$('a4').value = settings.a4;
$('a4').addEventListener('change', (e) => {
  if (update('a4', e.target.valueAsNumber)) tuner.setA4(settings.a4);
  e.target.value = settings.a4;
});

// ---------- start ----------

showBoost();
newRound();
if (simulateHz) window.simulate = (hz) => mic?.simulate(hz);
