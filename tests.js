// tests.js — browser-run checks for chord spelling and pitch detection.
// Open http://localhost:8000/tests.html while server.py is running.

import {
  ROOTS, CHORD_TYPES, INTERVALS, buildChord, typeFor, parseNote, octaveFor, voicing,
  analyzeFrequency, midiToFreq, findChordTone,
} from './chords.js';
import { detectPitch, NoteStabilizer } from './pitch.js';

const out = document.getElementById('out');
let passed = 0, failed = 0;

function section(title) {
  const h = document.createElement('h2');
  h.textContent = title;
  out.append(h);
}
function check(name, ok, detail = '') {
  ok ? passed++ : failed++;
  const d = document.createElement('div');
  d.className = 'line ' + (ok ? 'pass' : 'fail');
  d.textContent = `${ok ? '✓' : '✗'} ${name}${detail ? '  —  ' + detail : ''}`;
  if (!ok || d.textContent.length) out.append(d);
  if (!ok) console.error(d.textContent);
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------------- chords ----------------
section('Chord spelling');

const expected = {
  'C maj': ['C', 'E', 'G'],
  'E 7': ['E', 'G#', 'B', 'D'],
  'A min': ['A', 'C', 'E'],
  'Ab maj7': ['Ab', 'C', 'Eb', 'G'],
  'B m7': ['B', 'D', 'F#', 'A'],
  'Bb m7b5': ['Bb', 'Db', 'Fb', 'Ab'],
  'D m7b5': ['D', 'F', 'Ab', 'C'],
  'B dim7': ['B', 'D', 'F', 'Ab'],
  'Db dim7': ['Db', 'Fb', 'Abb', 'Cbb'],
  'G aug': ['G', 'B', 'D#'],
  'F# aug': ['F#', 'A#', 'C##'],
  'Eb 7': ['Eb', 'G', 'Bb', 'Db'],
  'F# maj7': ['F#', 'A#', 'C#', 'E#'],
  'Db m7': ['Db', 'Fb', 'Ab', 'Cb'],
  'C 6': ['C', 'E', 'G', 'A'],
  'A m6': ['A', 'C', 'E', 'F#'],
  'C mMaj7': ['C', 'Eb', 'G', 'B'],
  'B dim': ['B', 'D', 'F'],
  'C aug7': ['C', 'E', 'G#', 'Bb'],
  'Ab augMaj7': ['Ab', 'C', 'E', 'G'],
};
for (const [key, notes] of Object.entries(expected)) {
  const [root, type] = key.split(' ');
  const got = buildChord(root, type).tones.map((t) => t.name);
  check(`${key}`, eq(got, notes), got.join(' '));
}

const e7 = buildChord('E', '7');
check('E7 symbol and interval labels', e7.symbol === 'E7' &&
  eq(e7.tones.map((t) => t.label), ['Root', '3', '5', '♭7']), e7.tones.map((t) => t.label).join(' '));

// Structural check over all chords: letter names match the interval, pitch classes correct.
let structuralOk = true, structuralDetail = '';
for (const root of ROOTS) {
  for (const type of CHORD_TYPES) {
    const chord = buildChord(root, type.id);
    const rootPc = parseNote(root).pc;
    for (const t of chord.tones) {
      const n = parseNote(t.name);
      const stepsUp = (n.letterIndex - parseNote(root).letterIndex + 7) % 7;
      const wantSteps = INTERVALS[t.interval].steps;
      if (n.pc !== (rootPc + t.semis) % 12 || stepsUp !== wantSteps) {
        structuralOk = false;
        structuralDetail = `${chord.symbol}: ${t.name}`;
      }
    }
  }
}
check(`All ${ROOTS.length * CHORD_TYPES.length} chords: correct pitch classes and letter names`,
  structuralOk, structuralDetail);

check('Quality switch keeps the extension', typeFor('min', '7').id === 'm7' &&
  typeFor('dim', '7').id === 'm7b5' && typeFor('maj', 'dim7').id === '7' &&
  typeFor('dim', 'maj7').id === 'dim' && typeFor('aug', '6').id === 'aug');

section('Note / octave helpers');
check('E1 (MIDI 28) octave', octaveFor(28, 'E') === 1);
check('Cb4 = MIDI 59', octaveFor(59, 'Cb') === 4);
check('B#3 = MIDI 60', octaveFor(60, 'B#') === 3);
check('G#2 = MIDI 44', octaveFor(44, 'G#') === 2);
check('41.2034 Hz -> MIDI 28, ~0 cents', (() => {
  const a = analyzeFrequency(41.2034); return a.midi === 28 && Math.abs(a.cents) < 0.1;
})());
check('A4 = 442: 442 Hz -> MIDI 69, 0 cents', (() => {
  const a = analyzeFrequency(442, 442); return a.midi === 69 && Math.abs(a.cents) < 1e-6;
})());
check('Chord membership is octave independent', findChordTone(e7, 68 % 12)?.name === 'G#' &&
  findChordTone(e7, 32 % 12)?.name === 'G#' && findChordTone(e7, 5) === null);
check('Voicing E7 = E3 G#4 B4 D5', eq(voicing(e7), [52, 68, 71, 74]), voicing(e7).join(' '));

// ---------------- pitch detection ----------------
section('Pitch detection (YIN, synthetic signals)');

const N = 4096;
function synth(freq, sr, { amps = [1], noise = 0, decay = 0, phase = 0.3 } = {}) {
  const buf = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / sr;
    let s = 0;
    amps.forEach((a, k) => { s += a * Math.sin(2 * Math.PI * freq * (k + 1) * t + phase * (k + 1)); });
    if (decay) s *= Math.exp(-t / decay);
    if (noise) s += noise * (Math.random() * 2 - 1);
    buf[i] = 0.3 * s / amps.reduce((x, y) => x + y, 0);
  }
  return buf;
}

const SAW = Array.from({ length: 12 }, (_, k) => 1 / (k + 1));
const WEAK_FUND = [0.12, 1, 0.6, 0.35, 0.2]; // typical small-microphone bass spectrum

const notes = [
  ['E1 open E', 28], ['A1 open A', 33], ['D2 open D', 38], ['G2 open G', 43],
  ['C3', 48], ['G3', 55], ['D4', 62], ['G4', 67],
];
const signals = [
  ['sine', {}], ['sawtooth', { amps: SAW }], ['weak fundamental', { amps: WEAK_FUND }],
  ['pizzicato decay + noise', { amps: WEAK_FUND, decay: 0.25, noise: 0.03 }],
];

let worst = 0;
for (const sr of [44100, 48000]) {
  for (const [label, midi] of notes) {
    for (const detune of [0, 12, -23]) {
      for (const [sigLabel, sigOpts] of signals) {
        const f = midiToFreq(midi + detune / 100);
        const res = detectPitch(synth(f, sr, sigOpts), sr);
        const name = `${sr} Hz · ${label} ${detune >= 0 ? '+' : ''}${detune}¢ · ${sigLabel}`;
        if (!res) { check(name, false, 'no pitch'); continue; }
        const a = analyzeFrequency(res.freq);
        const err = Math.abs(a.cents - detune);
        worst = Math.max(worst, a.midi === midi ? err : 999);
        const ok = a.midi === midi && err < 1.5;
        if (!ok) check(name, false, `got ${res.freq.toFixed(3)} Hz (MIDI ${a.midi}, ${a.cents.toFixed(2)}¢)`);
        else passed++;
      }
    }
  }
}
check(`All ${2 * notes.length * 3 * signals.length} synthetic notes: right note, error < 1.5 cents`,
  worst < 1.5, `worst error ${worst.toFixed(2)} cents`);

check('Silence -> null', detectPitch(new Float32Array(N), 48000) === null);
const quietE = synth(midiToFreq(28), 48000, { amps: [0.08, 1] });
for (let i = 0; i < quietE.length; i++) quietE[i] *= 0.01;
const quietPitch = detectPitch(quietE, 48000);
check('Quiet low E with dominant second harmonic -> E1',
  quietPitch != null && analyzeFrequency(quietPitch.freq).midi === 28);
check('White noise -> null', detectPitch(Float32Array.from({ length: N }, () => 0.2 * (Math.random() * 2 - 1)), 48000) === null);

// Timing: one analysis frame should be cheap enough to run ~30 times per second.
{
  const buf = synth(41.2, 48000, { amps: WEAK_FUND });
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) detectPitch(buf, 48000);
  const ms = (performance.now() - t0) / 20;
  check('Analysis time per frame < 15 ms', ms < 15, `${ms.toFixed(2)} ms`);
}

section('Note stabilizer');
{
  const s = new NoteStabilizer({ confirmFrames: 3, holdMs: 300 });
  const e1 = midiToFreq(28);
  let t = 0;
  check('First frame: nothing shown yet', s.update(e1, t += 30) === null);
  s.update(e1, t += 30);
  check('After 3 frames: E1 shown', s.update(e1, t += 30)?.midi === 28);
  check('Single outlier frame (octave jump) ignored', s.update(e1 * 2, t += 30)?.midi === 28);
  check('Slightly sharp stays on same note (hysteresis)', s.update(midiToFreq(28.55), t += 30)?.midi === 28);
  check('Held during short dropout', s.update(null, t += 200)?.midi === 28);
  check('Cleared after hold time', s.update(null, t += 400) === null);
}

const summary = document.getElementById('summary');
summary.textContent = failed ? `${failed} failed, ${passed} passed` : `All ${passed} checks passed`;
summary.className = failed ? 'fail' : 'pass';
document.title = summary.textContent;
