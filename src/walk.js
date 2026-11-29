// walk.js — rating for the "Walk" game: did a note start on each expected slot?
//
// The player chooses a rhythm (e.g. two notes per bar). Each expected note is a slot
// with a time. A slot is rated by the first note that *starts* close to it:
//   'good'  a chord tone, in tune
//   'off'   a chord tone, out of tune
//   'wrong' not a chord tone
//   'miss'  no note started in time
// Holding one note through several slots therefore only counts for the first one.
//
// Note starts are detected from the readings: a new pitch, or the same pitch played
// again (the level jumps up). The pitch detector confirms a new note a little after it
// starts, which DETECTION_DELAY_MS compensates. No DOM or audio code.

export const DETECTION_DELAY_MS = 90;  // a new pitch is confirmed ~3 frames after it starts
const REATTACK_DB = 9;                 // level jump that counts as playing the note again
const REFRACTORY_MS = 180;             // one start per note, not several
const JUDGE_AFTER_MS = 100;            // after a re-attack, wait for the pitch to settle
const SILENCE_RESET_MS = 150;          // after this much silence the next note is new

export class WalkJudge {
  /**
   * @param start    time of the first slot (ms)
   * @param slotMs   time between slots (ms)
   * @param count    number of slots
   * @param tolerance  cents
   * @param isChordTone (midi) => boolean
   */
  constructor({ start, slotMs, count, tolerance, isChordTone }) {
    this.slots = Array.from({ length: count }, (_, i) => ({ time: start + i * slotMs, result: null }));
    this.tolerance = tolerance;
    this.isChordTone = isChordTone;
    // A start counts for a slot from a little before it until a third of the slot after it.
    this.early = Math.min(150, slotMs / 4);
    this.late = slotMs / 3;
    this.lastMidi = null;
    this.lastNoteTime = -Infinity;
    this.lastStart = -Infinity;
    this.levels = [];     // recent levels (dB), to spot re-attacks
    this.pending = null;  // a re-attack waiting for its pitch: { time, judgeAt }
  }

  get good() {
    return this.slots.filter((s) => s.result === 'good').length;
  }

  /**
   * Feed one analysis frame: `note` is the current steady note ({ midi, cents }) or
   * null when nothing is heard, `db` the input level. Returns the slots rated in this
   * frame as [{ slot, index, result, note }].
   */
  update(now, note, db) {
    const rated = [];
    const minLevel = Math.min(...this.levels, Infinity);
    this.levels.push(db);
    if (this.levels.length > 6) this.levels.shift();

    if (!note) {
      if (now - this.lastNoteTime > SILENCE_RESET_MS) this.lastMidi = null;
    } else {
      this.lastNoteTime = now;
      const free = now - this.lastStart > REFRACTORY_MS;
      if (free && note.midi !== this.lastMidi && !this.pending) {
        // A new pitch: it started a little before the detector confirmed it.
        this.lastStart = now;
        rated.push(...this.#rate(now - DETECTION_DELAY_MS, note));
      } else if (free && db - minLevel >= REATTACK_DB) {
        // The level jumped: the note was played again (maybe a different pitch, which
        // the detector confirms shortly).
        this.lastStart = now;
        this.pending = { time: now - 30, judgeAt: now + JUDGE_AFTER_MS };
      }
    }
    if (this.pending && now >= this.pending.judgeAt) {
      if (note) rated.push(...this.#rate(this.pending.time, note));
      this.pending = null;
    }

    // Slots whose window has passed without a start are missed.
    for (const [index, slot] of this.slots.entries()) {
      if (slot.result === null && now - slot.time > this.late + DETECTION_DELAY_MS + JUDGE_AFTER_MS) {
        slot.result = 'miss';
        rated.push({ slot, index, result: 'miss', note: null });
      }
    }
    return rated;
  }

  #rate(time, note) {
    this.lastMidi = note.midi;
    const index = this.slots.findIndex((s) =>
      s.result === null && time >= s.time - this.early && time <= s.time + this.late);
    if (index < 0) return []; // between slots: neither good nor bad
    const slot = this.slots[index];
    slot.result = !this.isChordTone(note.midi) ? 'wrong'
      : Math.abs(note.cents) <= this.tolerance ? 'good' : 'off';
    slot.cents = note.cents;
    slot.midi = note.midi;
    return [{ slot, index, result: slot.result, note }];
  }
}
