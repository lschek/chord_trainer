// app.js — UI wiring: chord selection, microphone loop, tuner, accompaniment controls.

import {
  ROOTS, QUALITIES, CHORD_TYPES, buildChord, pretty, voicing, midiToFreq,
  findChordTone, defaultName, octaveFor, getChordType, typesForQuality, typeFor,
} from './chords.js';
import { PitchDetector, NoteStabilizer } from './pitch.js';
import { Accompaniment } from './audio.js';
import { Metronome, METERS } from './metronome.js';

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
  meter: load('meter', '4/4'),
  chord: null,
};
if (!ROOTS.includes(state.root)) state.root = 'C';
if (!CHORD_TYPES.some((t) => t.id === state.type)) state.type = 'maj';
const validBpm = (bpm) => Number.isInteger(bpm) && bpm >= 30 && bpm <= 300;
if (!validBpm(state.bpm)) state.bpm = 100;
if (!METERS.some((m) => m.id === state.meter)) state.meter = '4/4';
const meterAccents = () => METERS.find((m) => m.id === state.meter).accents;

// ---------- audio context (created on first user gesture) ----------

let ctx = null;
let accompaniment = null;
let metronome = null;

// iOS plays Web Audio as "ambient" sound by default, which the ring/silent switch mutes.
// Music and video apps use the "playback" category instead. Safari 16.4+ has
// navigator.audioSession for this, but it does not reliably unmute Web Audio on every
// iOS version, so on iOS a silent looping <audio> element (which always plays in the
// "playback" category) is kept running as well. Both must start from a user gesture.
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

function setAudioSession(type) {
  if (navigator.audioSession) navigator.audioSession.type = type;
  if (isIOS && type === 'playback') playSilentLoop();
}

let silentAudio = null;
function playSilentLoop() {
  if (!silentAudio) {
    // 1 s of 8-bit silence (unsigned 8-bit PCM: 128 = zero).
    const n = 8000;
    const bytes = new Uint8Array(44 + n);
    const view = new DataView(bytes.buffer);
    const str = (o, t) => [...t].forEach((c, i) => { bytes[o + i] = c.charCodeAt(0); });
    str(0, 'RIFF'); view.setUint32(4, 36 + n, true); str(8, 'WAVEfmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, 8000, true); view.setUint32(28, 8000, true);
    view.setUint16(32, 1, true); view.setUint16(34, 8, true);
    str(36, 'data'); view.setUint32(40, n, true);
    bytes.fill(128, 44);
    silentAudio = new Audio(URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' })));
    silentAudio.loop = true;
    silentAudio.setAttribute('playsinline', '');
  }
  // iOS pauses it when the page is in the background; any later tap restarts it.
  if (silentAudio.paused) silentAudio.play().catch(() => {});
}

function getAudio() {
  if (!micRunning) setAudioSession('playback');
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    accompaniment = new Accompaniment(ctx, { volume: state.volume });
    accompaniment.setChord(chordFrequencies());
    metronome = new Metronome(ctx, state.bpm, meterAccents());
  }
  return ctx;
}

const chordFrequencies = () => voicing(state.chord).map((m) => midiToFreq(m, state.a4));

// ---------- chord selection ----------

// Radio-style button row. With `toggle`, the buttons are independent on/off buttons
// (clicking the selected one again turns it off, see the extension row).
function renderChoices(container, items, isSelected, onPick, { toggle = false } = {}) {
  const attr = toggle ? 'aria-pressed' : 'aria-checked';
  container.replaceChildren(...items.map((item) => {
    const b = document.createElement('button');
    b.type = 'button';
    if (!toggle) b.setAttribute('role', 'radio');
    b.textContent = item.label;
    b.addEventListener('click', () => onPick(item.value));
    b.dataset.value = item.value;
    return b;
  }));
  const update = () => {
    for (const b of container.children) b.setAttribute(attr, String(isSelected(b.dataset.value)));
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
const updateQualityButtons = renderChoices(
  $('qualities'),
  QUALITIES.map((q) => ({ label: q.name, value: q.id })),
  (v) => v === getChordType(state.type).quality,
  (v) => selectChord(state.root, typeFor(v, getChordType(state.type).ext).id),
);

// The extension row (6, 7, maj7 …) depends on the quality, so it is rebuilt when the
// quality changes. No extension selected = plain triad; clicking the active one removes it.
let extQuality = null;
let updateExtButtons = () => {};
function renderExtensions() {
  const { quality } = getChordType(state.type);
  if (quality !== extQuality) {
    extQuality = quality;
    updateExtButtons = renderChoices(
      $('extensions'),
      typesForQuality(quality).filter((t) => t.ext !== 'triad')
        .map((t) => ({ label: t.extName, value: t.id })),
      (v) => v === state.type,
      (v) => selectChord(state.root, v === state.type ? typeFor(quality, 'triad').id : v),
      { toggle: true },
    );
  }
  updateExtButtons();
}

function selectChord(root, type) {
  state.root = root;
  state.type = type;
  state.chord = buildChord(root, type);
  save('root', root);
  save('type', type);
  updateRootButtons();
  updateQualityButtons();
  renderExtensions();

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
    setAudioSession('play-and-record');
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
  if (ctx && !simulateHz) setAudioSession('playback');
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
});

$('volume').value = state.volume;
$('volume').addEventListener('input', (e) => {
  state.volume = Number(e.target.value);
  save('volume', state.volume);
  accompaniment?.setVolume(state.volume);
});

// ---------- metronome ----------

function setBpm(bpm) {
  bpm = Math.round(bpm);
  if (!validBpm(bpm)) {
    $('bpm').value = state.bpm;
    return;
  }
  state.bpm = bpm;
  $('bpm').value = bpm;
  save('bpm', bpm);
  if (metronome) metronome.bpm = bpm;
}

$('bpm').value = state.bpm;
$('bpm').addEventListener('change', (e) => setBpm(e.target.valueAsNumber));

// −/+ buttons: tap for ±1, hold to keep changing.
for (const [id, step] of [['bpm-down', -1], ['bpm-up', 1]]) {
  const btn = $(id);
  let repeat = null;
  const stopRepeat = () => { clearTimeout(repeat); clearInterval(repeat); repeat = null; };
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    btn.setPointerCapture?.(e.pointerId);
    setBpm(Math.min(300, Math.max(30, state.bpm + step)));
    repeat = setTimeout(() => {
      repeat = setInterval(() => setBpm(Math.min(300, Math.max(30, state.bpm + step))), 70);
    }, 400);
  });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) btn.addEventListener(ev, stopRepeat);
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setBpm(Math.min(300, Math.max(30, state.bpm + step)));
    }
  });
}

function renderBeats() {
  $('beats').replaceChildren(...meterAccents().map((a) => {
    const d = document.createElement('span');
    d.className = `beat accent${a}`;
    return d;
  }));
}

const updateMeterButtons = renderChoices(
  $('meters'),
  METERS.map((m) => ({ label: m.name, value: m.id })),
  (v) => v === state.meter,
  (v) => {
    state.meter = v;
    save('meter', v);
    metronome?.setAccents(meterAccents());
    updateMeterButtons();
    renderBeats();
  },
);
renderBeats();

let shownBeat = -1;
function animateBeats() {
  if (!metronome?.playing) {
    for (const d of $('beats').children) d.classList.remove('on');
    shownBeat = -1;
    return;
  }
  const beat = metronome.currentBeat();
  if (beat !== shownBeat) {
    shownBeat = beat;
    [...$('beats').children].forEach((d, i) => d.classList.toggle('on', i === beat));
  }
  requestAnimationFrame(animateBeats);
}

$('metro-btn').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    getAudio();
    if (metronome.playing) metronome.stop();
    else await metronome.start();
    btn.setAttribute('aria-pressed', String(metronome.playing));
    btn.setAttribute('aria-expanded', String(metronome.playing));
    $('metro-panel').hidden = !metronome.playing;
    animateBeats();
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

// On phones the dock is fixed at the bottom; keep the page scrollable past it.
new ResizeObserver(([entry]) => {
  document.documentElement.style.setProperty('--dock-h', `${entry.borderBoxSize[0].blockSize}px`);
}).observe($('dock'));

function setStatus(text) { $('status').textContent = text; }

// ---------- init ----------

selectChord(state.root, state.type);
showNote(null);
