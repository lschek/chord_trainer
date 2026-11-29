// tests.js — browser-run checks: chord spelling, pitch detection, tuner and
// calibration, metronome scheduling and chord playback logic.
// Open http://localhost:8000/tests.html while server.py is running.

import {
  ROOTS, CHORD_TYPES, INTERVALS, buildChord, typeFor, parseNote, octaveFor, voicing,
  analyzeFrequency, midiToFreq, findChordTone, centsFromPitchClass,
} from './src/chords.js';
import { detectPitch, NoteStabilizer } from './src/pitch.js';
import { Tuner } from './src/tuner.js';
import { Metronome } from './src/metronome.js';
import { Accompaniment } from './src/accompaniment.js';
import { CatchGame, catchTargets } from './src/catch-game.js';
import { WalkJudge } from './src/walk.js';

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

section('Tuner and calibration');
check('Pitch class deviation: A4 vs A = 0 ¢', Math.abs(centsFromPitchClass(69, 9)) < 1e-9);
check('Pitch class deviation: any octave (A2 +12 ¢)', Math.abs(centsFromPitchClass(45.12, 9) - 12) < 1e-6);
check('Pitch class deviation: G♯ +45 ¢ is −55 ¢ from A', Math.abs(centsFromPitchClass(68.45, 9) + 55) < 1e-6);

/** Feed `freq` to the tuner in 30 ms frames for `ms` milliseconds; returns the last note. */
function feed(tuner, freq, ms, start = 0) {
  let note = null;
  for (let t = start; t < start + ms; t += 30) note = tuner.update(freq, t);
  return note;
}
{
  const sharpA = midiToFreq(57.07); // A3, 7 cents sharp
  const tuner = new Tuner();
  const before = feed(tuner, sharpA, 300);
  tuner.setOffset(7);
  const after = feed(tuner, sharpA, 300, 1000);
  check('Offset is removed from readings (+7 ¢ reads 0 ¢ with a +7 ¢ offset)',
    Math.abs(before.cents - 7) < 0.1 && Math.abs(after.cents) < 0.1,
    `${before.cents.toFixed(2)} → ${after.cents.toFixed(2)} ¢`);
  check('Corrected note reports the corrected frequency', Math.abs(after.freq - midiToFreq(57)) < 0.01);
}
{
  const tuner = new Tuner({ offset: 20 }); // an old offset must not affect a new measurement
  const result = tuner.calibrate(9);
  feed(tuner, midiToFreq(45.07), 3000); // A2, 7 cents sharp
  const offset = await result;
  check('Calibration measures the device offset (+7 ¢)', Math.abs(offset - 7) < 0.2, `${offset.toFixed(2)} ¢`);
}
{
  const tuner = new Tuner();
  const result = tuner.calibrate(9).then(() => 'resolved', (e) => e.reason);
  feed(tuner, midiToFreq(56), 11000); // G♯ instead of A
  check('Calibration ignores a wrong note and times out', await result === 'timeout');
}
{
  const tuner = new Tuner();
  const result = tuner.calibrate(9).then(() => 'resolved', (e) => e.reason);
  feed(tuner, midiToFreq(57), 200);
  tuner.cancelCalibration();
  check('Calibration can be cancelled', await result === 'cancelled' && !tuner.calibrating);
}

section('Metronome');
{
  // Real (offline) audio context, but with a clock the test controls.
  const ctx = new OfflineAudioContext(1, 128, 44100);
  let now = 0;
  Object.defineProperty(ctx, 'currentTime', { get: () => now });
  const m = new Metronome(ctx, { bpm: 120, accents: [2, 0, 0] });
  const clicks = [];
  m.click = (time, accent) => clicks.push(accent);

  m.start();
  for (now = 0; now < 3; now += 0.025) m.schedule();
  m.stop();
  check('3/4 at 120 BPM: downbeat every 3 clicks', clicks.join('') === '2002002', clicks.join(' '));

  clicks.length = 0;
  now = 0;
  m.start();
  for (now = 0; now <= 3; now += 1) m.schedule(); // timer delayed to once per second
  m.stop();
  check('Delayed timer: missed clicks are skipped, downbeat stays in place',
    clicks.join('') === '2002', clicks.join(' '));
  check('Stopped metronome reports no beat', !m.playing && m.currentBeat() === -1);
}

section('Chord playback');
{
  const ctx = new OfflineAudioContext(1, 128, 44100);
  const log = [];
  const engine = {
    createVoice() {
      log.push('create', 'in');
      return { fadeIn() {}, fadeOut() { log.push('out'); } };
    },
  };
  const acc = new Accompaniment(ctx, { engine });
  acc.start();
  check('Start without a chord does nothing', !acc.playing && log.length === 0);
  acc.setChord([110, 220]);
  acc.start();
  acc.start();
  check('Starting twice plays one voice', acc.playing && log.join(' ') === 'create in');
  acc.setChord([110, 220]);
  acc.setChord([110, 247]);
  check('Chord change while playing crossfades (same chord does not)',
    log.join(' ') === 'create in out create in');
  acc.stop();
  acc.stop();
  check('Stopping twice fades out once', !acc.playing && log.join(' ') === 'create in out create in out');
}

section('Catch the Chord');
{
  const em7 = buildChord('E', 'm7');
  const targets = catchTargets(em7, 28, 50); // E1 … D3
  check('Em7 from E1 to D3: E1 G1 B1 D2 E2 G2 B2 D3',
    eq(targets.map((t) => t.tone.name + t.octave), ['E1', 'G1', 'B1', 'D2', 'E2', 'G2', 'B2', 'D3']),
    targets.map((t) => t.tone.name + t.octave).join(' '));

  const game = new CatchGame(em7, { low: 28, high: 50, tolerance: 10, holdMs: 400 });
  // Play a note steadily for `ms`, then stop; returns the 'caught' result, or the last one.
  const play = (midi, cents, from, ms) => {
    let r, caughtResult;
    for (let t = from; t <= from + ms; t += 30) {
      r = game.update({ midi, cents }, t);
      if (r.event === 'caught') caughtResult = r;
    }
    game.update(null, from + ms + 30);
    return caughtResult ?? r;
  };
  check('Out of tune: landing is recorded, not caught',
    play(40, 36, 0, 600).event === 'landing' && game.targets.find((t) => t.midi === 40).last === 36 && game.caughtCount === 0);
  check('In tune but too short: still holding', play(40, 4, 1000, 300).event === 'holding');
  const caught = play(40, 4, 2000, 450);
  check('Held in tune long enough: caught, with its cents', caught.event === 'caught' && caught.target.cents === 4);
  // Sliding through G2 (−9 … +9 ¢ in 0.6 s): always within ±10 ¢, but never steady.
  for (let t = 0, c = -9; c <= 9; t += 30, c += 0.9) game.update({ midi: 43, cents: c }, 2600 + t);
  game.update(null, 3600);
  check('Sliding through a note does not catch it', !game.targets.find((t) => t.midi === 43).caught);
  check('A note outside the chord is wrong', game.update({ midi: 41, cents: 0 }, 3000).event === 'wrong');
  check('A chord tone outside the range is reported', game.update({ midi: 52, cents: 0 }, 3100).event === 'outside');
  let t = 4000;
  for (const target of game.targets) if (!target.caught) { play(target.midi, -2, t, 450); t += 1000; }
  check('Catching every target finishes the round', game.done && game.caughtCount === 8 && Math.abs(game.accuracy - 2.25) < 1e-9,
    `${game.caughtCount} caught, ${game.accuracy} ¢ avg`);
}

section('Walk rating');
{
  // Em7, two slots per bar 1000 ms apart (half notes at 120 BPM), tolerance 10 ¢.
  const em7 = buildChord('E', 'm7');
  const make = () => new WalkJudge({ start: 0, slotMs: 1000, count: 4, tolerance: 10,
    isChordTone: (midi) => !!findChordTone(em7, midi % 12) });
  // Play `notes` ([startMs, endMs, midi, cents]) as 30 ms frames: a note is confirmed by
  // the detector 90 ms after it starts and its level decays; silence in between.
  function play(judge, notes, until = 4500) {
    const results = [];
    for (let t = 0; t <= until; t += 30) {
      const n = notes.find(([a, b]) => t >= a && t < b);
      const confirmed = n && t >= n[0] + 90;
      const db = n ? -20 - (t - n[0]) / 40 : -70;
      results.push(...judge.update(t, confirmed ? { midi: n[2], cents: n[3] } : null, db));
    }
    return judge.slots.map((sl) => sl.result).join(' ');
  }
  check('Walking line in two, on time and in tune: all good',
    play(make(), [[0, 950, 40, 2], [1000, 1950, 43, -3], [2000, 2950, 47, 4], [3000, 3950, 38, 1]]) === 'good good good good');
  check('One bowed note held through all slots: only the first counts',
    play(make(), [[0, 4000, 40, 0]]) === 'good miss miss miss');
  {
    // The same note plucked again on every slot: re-attacks are new notes.
    const judge = make();
    const notes = [[0, 980, 40, 0], [1000, 1980, 40, 0], [2000, 2980, 40, 0], [3000, 3980, 40, 0]];
    const results = [];
    for (let t = 0; t <= 4500; t += 30) {
      const n = notes.find(([a, b]) => t >= a && t < b);
      // no silence between the plucks: the level just jumps back up
      const db = n ? -20 - (t - n[0]) / 25 : -70;
      results.push(...judge.update(t, n && t >= 90 ? { midi: 40, cents: 0 } : null, db));
    }
    check('Same note plucked on every slot: each pluck counts',
      judge.slots.map((sl) => sl.result).join(' ') === 'good good good good',
      judge.slots.map((sl) => sl.result).join(' '));
  }
  check('Wrong and out-of-tune notes are rated as such',
    play(make(), [[0, 950, 41, 0], [1000, 1950, 43, 25]], 2500).split(' ').slice(0, 2).join(' ') === 'wrong off');
  check('A start far after the slot does not count',
    play(make(), [[600, 950, 40, 0]], 1500).split(' ')[0] === 'miss');
}

const summary = document.getElementById('summary');
summary.textContent = failed ? `${failed} failed, ${passed} passed` : `All ${passed} checks passed`;
summary.className = failed ? 'fail' : 'pass';
document.title = summary.textContent;
