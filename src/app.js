// app.js — wires the page together: settings, chord picker, display, and the
// microphone, chord and metronome panels.

import { ROOTS, buildChord, voicing, midiToFreq, parseNote, pretty } from './chords.js';
import { settings, update } from './settings.js';
import { $, choiceGroup, holdRepeat, setPressed } from './ui.js';
import { createChordPicker } from './picker.js';
import { showChord, showNote } from './display.js';
import { Microphone, listMicrophones } from './microphone.js';
import { Tuner } from './tuner.js';
import { Accompaniment } from './accompaniment.js';
import { Metronome, METERS } from './metronome.js';

const ANALYSIS_INTERVAL_MS = 30;

// ?simulate=110 replaces the microphone by an inaudible test tone, to try the app
// without an instrument; simulate(hz) in the browser console changes it.
const simulateHz = Number(new URLSearchParams(location.search).get('simulate')) || 0;

// ---------- audio ----------

// One AudioContext for everything. Browsers only let audio start from a user action,
// so it is created (or resumed) by the first click that needs it.
let ctx = null;
let accompaniment = null;
let metronome = null;
let mic = null;

function startAudio() {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    accompaniment = new Accompaniment(ctx, { volume: settings.chordVolume });
    accompaniment.setChord(chordFrequencies());
    metronome = new Metronome(ctx, {
      bpm: settings.bpm, accents: meterAccents(), volume: settings.clickVolume,
    });
    mic = new Microphone(ctx, { simulateHz });
    mic.onEnded = () => {
      stopMic();
      setMicStatus('The microphone was disconnected.');
    };
  }
  if (ctx.state !== 'running') ctx.resume();
}

// ---------- chord selection ----------

let chord = null;
const chordFrequencies = () => voicing(chord).map((m) => midiToFreq(m, settings.a4));

const showPicker = createChordPicker(
  { roots: $('roots'), qualities: $('qualities'), extensions: $('extensions') },
  selectChord,
);

function selectChord(root, type) {
  update('root', root);
  update('type', type);
  chord = buildChord(root, type);
  showPicker(root, type);
  showChord(chord);
  accompaniment?.setChord(chordFrequencies());
}

// ---------- microphone ----------

const tuner = new Tuner({ a4: settings.a4, offset: settings.micOffset });
const micButton = $('mic-btn');
let analysisTimer = null;

const micRunning = () => mic?.running ?? false;
function setMicStatus(text) {
  if ($('mic-status').textContent !== text) $('mic-status').textContent = text;
}

// Concurrent calls (e.g. clicks while the permission prompt is open) share one start.
let micStarting = null;
function startMic() {
  micStarting ??= openAndListen().finally(() => { micStarting = null; });
  return micStarting;
}

async function openAndListen() {
  startAudio();
  micButton.disabled = true;
  setMicStatus('');
  try {
    const fellBack = await openMic();
    tuner.reset();
    analysisTimer = setInterval(analyse, ANALYSIS_INTERVAL_MS);
    setMicStatus(fellBack
      ? `The chosen microphone was not found. Listening on: ${mic.label}`
      : `Listening on: ${mic.label}`);
  } catch (err) {
    setMicStatus(`Microphone unavailable: ${err.message}`);
  } finally {
    micButton.disabled = false;
    showMicState();
  }
  await refreshInputs(); // device names are only known once access was granted
}

/** Open the chosen input, or the default one if it is gone. Returns true for the latter. */
async function openMic() {
  try {
    await mic.start(settings.micDevice);
    return false;
  } catch (err) {
    if (!settings.micDevice || !['OverconstrainedError', 'NotFoundError'].includes(err.name)) throw err;
    update('micDevice', '');
    await mic.start('');
    return true;
  }
}

function stopMic() {
  clearInterval(analysisTimer);
  tuner.cancelCalibration();
  mic?.stop();
  showMicState();
}

function analyse() {
  const { freq, level } = mic.read();
  $('mic-level').value = Math.max(0, 60 + 20 * Math.log10(level)); // −60 … 0 dBFS
  showNote(tuner.update(freq, performance.now()), true);
}

function showMicState() {
  setPressed(micButton, micRunning());
  if (!micRunning()) {
    $('mic-level').value = 0;
    showNote(null, false);
  }
}

micButton.addEventListener('click', () => {
  if (!micRunning()) {
    startMic();
    return;
  }
  stopMic();
  setMicStatus('');
});

// Input choice. Browsers only reveal device names after microphone access was granted.
async function refreshInputs() {
  const inputs = await listMicrophones();
  const select = $('mic-input');
  select.replaceChildren(
    new Option('System default', ''),
    ...inputs.map((d) => new Option(d.label, d.deviceId)),
  );
  select.value = inputs.some((d) => d.deviceId === settings.micDevice) ? settings.micDevice : '';
}

$('mic-input').addEventListener('change', (e) => {
  update('micDevice', e.target.value);
  if (micRunning()) {
    stopMic();
    startMic();
  }
});
navigator.mediaDevices?.addEventListener('devicechange', refreshInputs);

// ---------- calibration ----------

const formatCents = (c) => `${c > 0 ? '+' : c < 0 ? '−' : '±'}${Math.abs(c).toFixed(1)} ¢`;

function showOffset() {
  $('mic-offset').textContent = formatCents(settings.micOffset);
  $('offset-reset').disabled = settings.micOffset === 0;
}

$('ref-note').replaceChildren(...ROOTS.map((r) => new Option(pretty(r), r)));
$('ref-note').value = settings.refNote;
$('ref-note').addEventListener('change', (e) => update('refNote', e.target.value));

let calibrationStarting = false; // ignore further clicks while the mic starts

$('calibrate-btn').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  if (tuner.calibrating) {
    tuner.cancelCalibration();
    return;
  }
  if (calibrationStarting) return;
  calibrationStarting = true;
  try {
    if (!micRunning()) await startMic();
  } finally {
    calibrationStarting = false;
  }
  if (!micRunning()) return;

  const note = pretty(settings.refNote);
  btn.textContent = 'Cancel';
  setPressed(btn, true);
  setMicStatus(`Play a steady ${note} (any octave, tuned to A4 = ${settings.a4} Hz)…`);
  try {
    const measured = await tuner.calibrate(parseNote(settings.refNote).pc, (done) => {
      setMicStatus(`Measuring ${note}… ${Math.floor(done * 10) * 10} %`);
    });
    const offset = Math.round(measured * 10) / 10;
    update('micOffset', offset);
    tuner.setOffset(offset);
    showOffset();
    setMicStatus(`Calibrated: this device heard ${note} at ${formatCents(offset)}. ` +
      'Readings are corrected from now on.');
  } catch (err) {
    if (err.reason === 'timeout') {
      setMicStatus(`No steady ${note} heard. Play it louder or closer to the microphone and try again.`);
    } else if (err.reason === 'cancelled') {
      setMicStatus(micRunning() ? 'Calibration cancelled.' : '');
    } else {
      throw err;
    }
  } finally {
    btn.textContent = 'Calibrate';
    setPressed(btn, false);
  }
});

$('offset-reset').addEventListener('click', () => {
  update('micOffset', 0);
  tuner.setOffset(0);
  showOffset();
  setMicStatus('Calibration reset.');
});

// ---------- chord sound ----------

$('chord-btn').addEventListener('click', (e) => {
  startAudio();
  if (accompaniment.playing) accompaniment.stop();
  else accompaniment.start();
  setPressed(e.currentTarget, accompaniment.playing);
});

$('chord-volume').value = settings.chordVolume;
$('chord-volume').addEventListener('input', (e) => {
  update('chordVolume', e.target.valueAsNumber);
  accompaniment?.setVolume(settings.chordVolume);
});

// ---------- metronome ----------

const meterAccents = () => METERS.find((m) => m.id === settings.meter).accents;

function setBpm(bpm) {
  update('bpm', Math.min(300, Math.max(30, Math.round(bpm)))); // ignored if not a number
  $('bpm').value = settings.bpm;
  if (metronome) metronome.bpm = settings.bpm;
}

$('bpm').value = settings.bpm;
$('bpm').addEventListener('change', (e) => setBpm(e.target.valueAsNumber));
holdRepeat($('bpm-down'), () => setBpm(settings.bpm - 1));
holdRepeat($('bpm-up'), () => setBpm(settings.bpm + 1));

const refreshMeters = choiceGroup($('meters'), METERS.map((m) => ({ label: m.name, value: m.id })), {
  isSelected: (v) => v === settings.meter,
  onPick: (v) => {
    update('meter', v);
    metronome?.setAccents(meterAccents());
    refreshMeters();
    showBeats();
  },
});

$('click-volume').value = settings.clickVolume;
$('click-volume').addEventListener('input', (e) => {
  update('clickVolume', e.target.valueAsNumber);
  metronome?.setVolume(settings.clickVolume);
});

// Beat indicator: one dot per beat of the bar, lit while that beat sounds.
let litBeat = -1;
let beatFrame = 0;

function showBeats() {
  $('beats').replaceChildren(...meterAccents().map((accent) => {
    const dot = document.createElement('span');
    dot.className = `beat accent${accent}`;
    return dot;
  }));
  litBeat = -1;
}

function animateBeats() {
  const beat = metronome.playing ? metronome.currentBeat() : -1;
  if (beat !== litBeat) {
    litBeat = beat;
    [...$('beats').children].forEach((dot, i) => dot.classList.toggle('on', i === beat));
  }
  beatFrame = metronome.playing ? requestAnimationFrame(animateBeats) : 0;
}

$('metro-btn').addEventListener('click', (e) => {
  startAudio();
  if (metronome.playing) metronome.stop();
  else metronome.start();
  setPressed(e.currentTarget, metronome.playing);
  cancelAnimationFrame(beatFrame);
  animateBeats();
});

// ---------- tuning reference (A4) ----------

$('a4').value = settings.a4;
$('a4').addEventListener('change', (e) => {
  if (update('a4', e.target.valueAsNumber)) {
    tuner.setA4(settings.a4);
    accompaniment?.setChord(chordFrequencies());
  }
  e.target.value = settings.a4;
});

// ---------- colour theme ----------

// index.html applies the theme before the page is drawn; this keeps it in sync with
// the toggle button and with the system setting.
const systemDark = matchMedia('(prefers-color-scheme: dark)');
const currentTheme = () => settings.theme || (systemDark.matches ? 'dark' : 'light');

function applyTheme() {
  document.documentElement.dataset.theme = currentTheme();
  const label = currentTheme() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  $('theme-btn').setAttribute('aria-label', label);
  $('theme-btn').title = label;
}

$('theme-btn').addEventListener('click', () => {
  update('theme', currentTheme() === 'dark' ? 'light' : 'dark');
  applyTheme();
});
systemDark.addEventListener('change', applyTheme);

// ---------- start ----------

selectChord(settings.root, settings.type);
showMicState();
showOffset();
showBeats();
applyTheme();
refreshInputs();
if (simulateHz) window.simulate = (hz) => mic?.simulate(hz);
