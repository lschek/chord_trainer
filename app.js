// app.js — UI wiring: chord selection, microphone loop, tuner, accompaniment controls.

import {
  ROOTS, CHORD_TYPES, buildChord, pretty, voicing, midiToFreq,
  findChordTone, defaultName, octaveFor,
} from './chords.js';
import { PitchDetector, NoteStabilizer } from './pitch.js';
import { Accompaniment } from './audio.js';
import { Metronome } from './metronome.js';

const $ = (id) => document.getElementById(id);
const IN_TUNE_CENTS = 5;
const ANALYSIS_INTERVAL_MS = 30;

// ---------- persisted settings ----------

function load(key, fallback) {
  try {
    const v = localStorage.getItem('bass-trainer.' + key);
    return v == null ? fallback : JSON.parse(v);
  } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem('bass-trainer.' + key, JSON.stringify(value)); } catch { /* ignore */ }
}

const state = {
  root: load('root', 'C'),
  type: load('type', 'maj'),
  a4: load('a4', 440),
  volume: load('volume', 0.6),
  bpm: load('bpm', 100),
  chord: null,
};
if (!ROOTS.includes(state.root)) state.root = 'C';
if (!CHORD_TYPES.some((t) => t.id === state.type)) state.type = 'maj';
const validBpm = (bpm) => Number.isInteger(bpm) && bpm >= 30 && bpm <= 300;
if (!validBpm(state.bpm)) state.bpm = 100;

// ---------- audio context (created on first user gesture) ----------

let ctx = null;
let accompaniment = null;
let metronome = null;

function getAudio() {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    accompaniment = new Accompaniment(ctx, { volume: state.volume });
    accompaniment.setChord(chordFrequencies());
    metronome = new Metronome(ctx, state.bpm);
  }
  return ctx;
}

const chordFrequencies = () => voicing(state.chord).map((m) => midiToFreq(m, state.a4));

// ---------- chord selection ----------

function renderChoices(container, items, isSelected, onPick) {
  container.replaceChildren(...items.map((item) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.textContent = item.label;
    b.addEventListener('click', () => onPick(item.value));
    b.dataset.value = item.value;
    return b;
  }));
  const update = () => {
    for (const b of container.children) b.setAttribute('aria-checked', String(isSelected(b.dataset.value)));
  };
  update();
  return update;
}

const updateRootButtons = renderChoices(
  $('roots'),
  ROOTS.map((r) => ({ label: pretty(r), value: r })),
  (v) => v === state.root,
  (v) => selectChord(v, state.type),
);
const updateTypeButtons = renderChoices(
  $('types'),
  CHORD_TYPES.map((t) => ({ label: t.name, value: t.id })),
  (v) => v === state.type,
  (v) => selectChord(state.root, v),
);

function selectChord(root, type) {
  state.root = root;
  state.type = type;
  state.chord = buildChord(root, type);
  save('root', root);
  save('type', type);
  updateRootButtons();
  updateTypeButtons();

  $('chord-symbol').textContent = pretty(state.chord.root) + state.chord.type.suffix;
  $('tones').replaceChildren(...state.chord.tones.map((t) => {
    const el = document.createElement('div');
    el.className = t.semis === 0 ? 'tone root' : 'tone';
    el.dataset.pc = t.pc;
    el.innerHTML = `<span class="note">${pretty(t.name)}</span><span class="interval">${t.label}</span>`;
    return el;
  }));

  if (accompaniment) accompaniment.setChord(chordFrequencies());
  lastShown = undefined; // force redraw of the detected note against the new chord
}

// ---------- pitch display ----------

let lastShown; // avoid redundant DOM writes

function showNote(note) {
  const noteEl = $('detected-note');
  const memberEl = $('membership');
  const needle = $('needle');
  const centsEl = $('cents');

  if (!note) {
    if (lastShown === null) return;
    lastShown = null;
    noteEl.textContent = '–';
    noteEl.className = 'detected-note idle';
    memberEl.textContent = micRunning ? 'listening…' : '';
    memberEl.className = 'membership';
    needle.className = 'tuner-needle';
    centsEl.textContent = '';
    centsEl.className = 'cents';
    highlightTone(null);
    return;
  }

  // Chord membership (octave-independent, nearest semitone)
  const pc = ((note.midi % 12) + 12) % 12;
  const tone = findChordTone(state.chord, pc);
  const name = tone ? tone.name : defaultName(pc, state.root);
  const octave = octaveFor(note.midi, name);
  const key = `${note.midi}|${name}`;
  if (key !== lastShown) {
    lastShown = key;
    noteEl.innerHTML = `${pretty(name)}<span class="octave">${octave}</span>`;
    noteEl.className = 'detected-note';
    memberEl.textContent = tone ? `chord tone · ${tone.label}` : 'not in chord';
    memberEl.className = 'membership ' + (tone ? 'in-chord' : 'outside');
    highlightTone(tone ? pc : null);
  }

  // Intonation (independent of chord membership)
  const cents = Math.max(-50, Math.min(50, note.cents));
  const inTune = Math.abs(note.cents) <= IN_TUNE_CENTS;
  needle.style.left = `${50 + cents}%`;
  needle.className = 'tuner-needle visible' + (inTune ? ' in-tune' : '');
  const rounded = Math.round(note.cents);
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : '±';
  const verdict = inTune ? 'in tune' : note.cents > 0 ? 'sharp' : 'flat';
  centsEl.textContent = `${sign}${Math.abs(rounded)} ¢  ·  ${verdict}`;
  centsEl.className = 'cents ' + (inTune ? 'in-tune' : 'off');
}

function highlightTone(pc) {
  for (const el of $('tones').children) el.classList.toggle('active', Number(el.dataset.pc) === pc);
}

// ---------- microphone ----------

let micRunning = false;
let micStream = null;
let simOsc = null;
let detector = null;
let timer = null;
const stabilizer = new NoteStabilizer();

// ?simulate=41.2 replaces the microphone by an internal test tone (not audible),
// useful to check detection and the UI without an instrument.
const simulateHz = Number(new URLSearchParams(location.search).get('simulate')) || 0;

async function startMic() {
  if (!simulateHz && !navigator.mediaDevices?.getUserMedia) {
    throw new Error('Open the app on localhost or HTTPS in a browser with microphone support.');
  }
  const ac = getAudio();
  await ac.resume();
  let source;
  if (simulateHz) {
    simOsc = new OscillatorNode(ac, { type: 'sawtooth', frequency: simulateHz });
    const g = new GainNode(ac, { gain: 0.3 });
    simOsc.connect(g);
    simOsc.start();
    source = g;
    window.simulate = (hz) => simOsc.frequency.setValueAtTime(hz, ac.currentTime);
    setStatus(`Simulated input at ${simulateHz} Hz — call simulate(hz) in the console to change it.`);
  } else {
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    source = ac.createMediaStreamSource(micStream);
    const track = micStream.getAudioTracks()[0];
    track.addEventListener('ended', () => {
      if (!micStream?.getTracks().includes(track)) return;
      stopMic();
      setStatus('Microphone disconnected. Start it again to reconnect.');
    });
    setStatus(track.label ? `Input: ${track.label}` : '');
  }
  detector = new PitchDetector(ac, source);
  stabilizer.reset();
  micRunning = true;
  $('mic-level').hidden = false;
  updateMicButton();
  timer = setInterval(analyse, ANALYSIS_INTERVAL_MS);
}

function stopMic() {
  clearInterval(timer);
  detector?.disconnect();
  micStream?.getTracks().forEach((t) => t.stop());
  simOsc?.stop();
  micStream = simOsc = detector = null;
  micRunning = false;
  stabilizer.reset();
  $('mic-level').hidden = true;
  $('level').value = 0;
  updateMicButton();
  setStatus('');
  lastShown = undefined;
  showNote(null);
}

function analyse() {
  const est = detector.read();
  // Show levels from -60 dBFS (the pitch gate) up to 0 dBFS.
  $('level').value = Math.max(0, 60 + 20 * Math.log10(detector.level));
  const note = stabilizer.update(est ? est.freq : null, performance.now(), state.a4);
  showNote(note);
}

const micButton = $('mic-btn');
function updateMicButton() {
  micButton.setAttribute('aria-pressed', String(micRunning));
  micButton.textContent = micRunning ? 'Stop microphone' : 'Start microphone';
}

micButton.addEventListener('click', async () => {
  if (micRunning) {
    stopMic();
    return;
  }
  micButton.disabled = true;
  try {
    await startMic();
    lastShown = undefined;
    showNote(null);
  } catch (err) {
    stopMic();
    setStatus(`Microphone unavailable: ${err.message}`);
  } finally {
    micButton.disabled = false;
  }
});

// ---------- accompaniment ----------

$('acc-btn').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  getAudio();
  if (accompaniment.playing) accompaniment.stop();
  else await accompaniment.start();
  btn.setAttribute('aria-pressed', String(accompaniment.playing));
  btn.textContent = accompaniment.playing ? 'Stop chord' : 'Play chord';
});

$('volume').value = state.volume;
$('volume').addEventListener('input', (e) => {
  state.volume = Number(e.target.value);
  save('volume', state.volume);
  accompaniment?.setVolume(state.volume);
});

// ---------- metronome ----------

$('bpm').value = state.bpm;
$('bpm').addEventListener('change', (e) => {
  const bpm = e.target.valueAsNumber;
  if (!validBpm(bpm)) {
    e.target.value = state.bpm;
    return;
  }
  state.bpm = bpm;
  save('bpm', bpm);
  if (metronome) metronome.bpm = bpm;
});

$('metro-btn').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    getAudio();
    if (metronome.playing) metronome.stop();
    else await metronome.start();
    btn.setAttribute('aria-pressed', String(metronome.playing));
    btn.textContent = metronome.playing ? 'Stop metronome' : 'Start metronome';
  } catch (err) {
    setStatus(`Metronome unavailable: ${err.message}`);
  } finally {
    btn.disabled = false;
  }
});

// ---------- tuning reference ----------

$('a4').value = state.a4;
$('a4').addEventListener('change', (e) => {
  const v = Number(e.target.value);
  if (!(v >= 400 && v <= 480)) {
    e.target.value = state.a4;
    return;
  }
  state.a4 = v;
  save('a4', v);
  accompaniment?.setChord(chordFrequencies());
});

function setStatus(text) { $('status').textContent = text; }

// ---------- init ----------

selectChord(state.root, state.type);
showNote(null);
