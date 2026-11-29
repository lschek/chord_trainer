// catch-game.js — "Catch the chord": find every chord tone across the bass range.
//
// Each chord tone in each octave of the chosen range is a target. A target is caught
// by holding it steadily in tune for the hold time: every reading within the
// tolerance, and the readings varying by no more than the tolerance (so sliding
// through the note does not count). Every landing is kept, so the board can show where
// the player ended up. No DOM or audio code.

import { findChordTone, octaveFor } from './chords.js';

// Sounding pitch (MIDI): E1 = 28 (open E string), G2 = 43, D3 = 50, G4 = 67.
export const RANGES = [
  { id: 'low',  name: 'E1–G2', low: 28, high: 43 },
  { id: 'mid',  name: 'E1–D3', low: 28, high: 50 },
  { id: 'full', name: 'E1–G4', low: 28, high: 67 },
];
export const TOLERANCES = [5, 10, 15];       // cents
export const HOLD_TIMES = [250, 500, 1000, 2000]; // ms

/** All notes of `chord` between MIDI `low` and `high`, lowest first. */
export function catchTargets(chord, low, high) {
  const targets = [];
  for (let midi = low; midi <= high; midi++) {
    const tone = findChordTone(chord, midi % 12);
    if (tone) targets.push({ midi, tone, octave: octaveFor(midi, tone.name), caught: false, cents: null, last: null });
  }
  return targets;
}

export class CatchGame {
  constructor(chord, { low, high, tolerance = 10, holdMs = 500 }) {
    this.chord = chord;
    this.low = low;
    this.high = high;
    this.tolerance = tolerance;
    this.holdMs = holdMs;
    this.targets = catchTargets(chord, low, high);
    this.hold = null;       // { target, start, sum, n, min, max } while a note is held in tune
    this.started = null;    // time of the first landing
    this.finished = null;   // time the last target was caught
  }

  get caughtCount() {
    return this.targets.filter((t) => t.caught).length;
  }

  get done() {
    return this.finished !== null;
  }

  /** Mean absolute deviation (cents) of the caught notes, or null. */
  get accuracy() {
    const caught = this.targets.filter((t) => t.caught);
    return caught.length ? caught.reduce((s, t) => s + Math.abs(t.cents), 0) / caught.length : null;
  }

  /**
   * Feed the current note ({ midi, cents } or null) at time `now` (ms). Pass null for
   * frames without a fresh reading. Returns what
   * happened: { event, target?, progress? } with event one of
   * 'silence', 'wrong' (not a chord tone), 'outside' (chord tone outside the range),
   * 'landing' (on a target, not in tune or already caught), 'holding', 'caught'.
   */
  update(note, now) {
    if (!note) {
      this.hold = null;
      return { event: 'silence' };
    }
    const target = this.targets.find((t) => t.midi === note.midi);
    if (!target) {
      this.hold = null;
      const inChord = findChordTone(this.chord, ((note.midi % 12) + 12) % 12);
      return { event: inChord ? 'outside' : 'wrong' };
    }

    this.started ??= now;
    target.last = note.cents;
    if (target.caught || this.done || Math.abs(note.cents) > this.tolerance) {
      if (this.hold?.target === target) this.hold = null;
      return { event: 'landing', target };
    }

    const h = this.hold;
    const steady = h?.target === target &&
      Math.max(h.max, note.cents) - Math.min(h.min, note.cents) <= this.tolerance;
    if (!steady) this.hold = { target, start: now, sum: 0, n: 0, min: note.cents, max: note.cents };
    this.hold.sum += note.cents;
    this.hold.n++;
    this.hold.min = Math.min(this.hold.min, note.cents);
    this.hold.max = Math.max(this.hold.max, note.cents);
    if (now - this.hold.start < this.holdMs) {
      return { event: 'holding', target, progress: (now - this.hold.start) / this.holdMs };
    }

    target.caught = true;
    target.cents = this.hold.sum / this.hold.n;
    this.hold = null;
    if (this.targets.every((t) => t.caught)) this.finished = now;
    return { event: 'caught', target };
  }
}
