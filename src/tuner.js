// tuner.js — turns raw pitch readings into a steady, calibrated note.
//
// Calibration: two devices can read the same note slightly differently. To correct
// for that, the user plays a trusted reference note; the deviation measured on this
// device is stored as its offset (in cents) and removed from every later reading.
// No DOM or audio code: readings come in through update().

import { NoteStabilizer } from './pitch.js';
import { freqToMidi, centsFromPitchClass } from './chords.js';

const CALIBRATION_READINGS = 40;      // steady readings to average (~1.2 s at 30 ms each)
const CALIBRATION_TIMEOUT_MS = 10000;
export const MAX_OFFSET_CENTS = 50;   // beyond this it is a different note, not an offset

const median = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export class Tuner {
  constructor({ a4 = 440, offset = 0 } = {}) {
    this.a4 = a4;
    this.offset = offset;      // cents this device reads sharp (+) or flat (−)
    this.stabilizer = new NoteStabilizer();
    this.calibration = null;   // pending calibration, see calibrate()
  }

  get calibrating() {
    return this.calibration !== null;
  }

  setA4(a4) {
    this.a4 = a4;
    this.stabilizer.reset();
  }

  setOffset(cents) {
    this.offset = cents;
    this.stabilizer.reset();
  }

  reset() {
    this.stabilizer.reset();
  }

  /**
   * Feed one raw reading (Hz, or null for silence) taken at time `now` (ms).
   * Returns the current note { midi, cents, freq } with the offset removed, or null.
   */
  update(freq, now) {
    const corrected = freq == null ? null : freq * 2 ** (-this.offset / 1200);
    const note = this.stabilizer.update(corrected, now, this.a4);
    if (this.calibration) this.#collect(freq != null ? note : null, now);
    return note;
  }

  /**
   * Measure this device's offset with a reference note of pitch class `pc` (0 = C …
   * 9 = A, any octave), tuned to the current A4. Resolves with the offset in cents
   * once the note has been heard steadily; rejects with reason 'timeout' or
   * 'cancelled'. onProgress(fraction) reports how much has been measured.
   */
  calibrate(pc, onProgress = () => {}) {
    this.cancelCalibration();
    return new Promise((resolve, reject) => {
      this.calibration = { pc, readings: [], start: null, resolve, reject, onProgress };
    });
  }

  cancelCalibration() {
    this.#endCalibration('cancelled');
  }

  #collect(note, now) {
    const c = this.calibration;
    c.start ??= now;
    if (note) {
      // Deviation of the uncorrected reading from the reference note.
      const rawMidi = freqToMidi(note.freq, this.a4) + this.offset / 100;
      const cents = centsFromPitchClass(rawMidi, c.pc);
      if (Math.abs(cents) <= MAX_OFFSET_CENTS) {
        c.readings.push(cents);
        c.onProgress(c.readings.length / CALIBRATION_READINGS);
      }
    }
    if (c.readings.length >= CALIBRATION_READINGS) {
      this.calibration = null;
      c.resolve(median(c.readings));
    } else if (now - c.start > CALIBRATION_TIMEOUT_MS) {
      this.#endCalibration('timeout');
    }
  }

  #endCalibration(reason) {
    const c = this.calibration;
    if (!c) return;
    this.calibration = null;
    c.reject(Object.assign(new Error(`Calibration ${reason}`), { reason }));
  }
}
