// settings.js — user settings, remembered in this browser (localStorage).
//
// Every setting has a default and a validity check, so a missing, outdated or
// corrupted stored value falls back to the default instead of breaking the app.

import { ROOTS, CHORD_TYPES } from './chords.js';
import { METERS } from './metronome.js';
import { MAX_OFFSET_CENTS } from './tuner.js';
import { RANGES, TOLERANCES, HOLD_TIMES } from './catch-game.js';

const PREFIX = 'bass-trainer.';

const between = (min, max) => (v) => typeof v === 'number' && v >= min && v <= max;

const SCHEMA = {
  root:        { default: 'C',   valid: (v) => ROOTS.includes(v) },
  type:        { default: 'maj', valid: (v) => CHORD_TYPES.some((t) => t.id === v) },
  a4:          { default: 440,   valid: between(400, 480) },
  chordVolume: { default: 0.6,   valid: between(0, 1) },
  bpm:         { default: 100,   valid: (v) => Number.isInteger(v) && v >= 30 && v <= 300 },
  meter:       { default: '4/4', valid: (v) => METERS.some((m) => m.id === v) },
  clickVolume: { default: 0.7,   valid: between(0, 1) },
  micBoost:    { default: 0,     valid: between(0, 24) },               // dB
  micOffset:   { default: 0,     valid: between(-MAX_OFFSET_CENTS, MAX_OFFSET_CENTS) },
  refNote:     { default: 'A',   valid: (v) => ROOTS.includes(v) },     // for calibration
  catchRange:  { default: 'mid', valid: (v) => RANGES.some((r) => r.id === v) },
  catchTolerance: { default: 10, valid: (v) => TOLERANCES.includes(v) },  // cents
  catchHold:   { default: 500,  valid: (v) => HOLD_TIMES.includes(v) },   // ms
  catchPlayChord: { default: false, valid: (v) => typeof v === 'boolean' },
  catchGameSounds: { default: true, valid: (v) => typeof v === 'boolean' },
  catchMetronome: { default: false, valid: (v) => typeof v === 'boolean' },
  catchMode:   { default: 'all', valid: (v) => v === 'all' || v === 'walk' },
  walkBars:    { default: 1, valid: (v) => [1, 2, 4].includes(v) },     // bars per chord
  walkNotes:   { default: 2, valid: (v) => [1, 2, 0].includes(v) },     // notes per bar, 0 = every beat
  catchLoop:   { default: false, valid: (v) => typeof v === 'boolean' }, // start again after the last chord
  catchSequence: {   // chords to practise back to back: [{ root, type }]
    default: [],
    valid: (v) => Array.isArray(v) && v.length <= 50 && v.every((c) =>
      ROOTS.includes(c?.root) && CHORD_TYPES.some((t) => t.id === c.type)),
  },
};

function read(key) {
  try {
    const stored = localStorage.getItem(PREFIX + key);
    if (stored != null) {
      const value = JSON.parse(stored);
      if (SCHEMA[key].valid(value)) return value;
    }
  } catch { /* storage unavailable or corrupted: use the default */ }
  return SCHEMA[key].default;
}

/** Current settings (read-only; change them with update() so they are saved). */
export const settings = Object.fromEntries(Object.keys(SCHEMA).map((key) => [key, read(key)]));

/** Change and save a setting. Returns false, changing nothing, if `value` is invalid. */
export function update(key, value) {
  if (!SCHEMA[key].valid(value)) return false;
  settings[key] = value;
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch { /* not saved, but still used for this visit */ }
  return true;
}
