// pitch.js — monophonic pitch detection (YIN) and note stabilisation.
//
// yin()            pure function: Float32Array -> { freq, clarity } | null
// NoteStabilizer   pure logic: turns noisy per-frame estimates into a steady note
// PitchDetector    Web Audio glue: AudioNode -> analyser -> yin()

import { freqToMidi } from './chords.js';

export const DEFAULTS = {
  minFreq: 35,     // a bit below the open E string (41.2 Hz)
  maxFreq: 600,    // well above the highest practical bass notes
  threshold: 0.15, // YIN absolute threshold (lower = stricter)
  targetRate: 22050, // input is decimated to roughly this rate to save CPU
};

/** Downsample by an integer factor using a simple averaging (box) filter. */
export function decimate(input, factor) {
  if (factor <= 1) return input;
  const out = new Float32Array(Math.floor(input.length / factor));
  for (let i = 0; i < out.length; i++) {
    let sum = 0;
    const base = i * factor;
    for (let k = 0; k < factor; k++) sum += input[base + k];
    out[i] = sum / factor;
  }
  return out;
}

export function rms(buf) {
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / buf.length);
}

/**
 * YIN pitch estimator (de Cheveigné & Kawahara, 2002).
 * Returns { freq, clarity } where clarity is 1 - aperiodicity (0..1), or null when
 * no sufficiently periodic signal is found.
 */
export function yin(buf, sampleRate, opts = {}) {
  const { minFreq, maxFreq, threshold } = { ...DEFAULTS, ...opts };
  const n = buf.length;
  const maxTau = Math.min(Math.floor(sampleRate / minFreq), Math.floor(n / 2));
  const minTau = Math.max(2, Math.floor(sampleRate / maxFreq));
  const w = n - maxTau; // integration window
  if (maxTau <= minTau + 2) return null;

  // Step 1–2: difference function d(tau)
  const d = new Float32Array(maxTau + 1);
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let j = 0; j < w; j++) {
      const diff = buf[j] - buf[j + tau];
      sum += diff * diff;
    }
    d[tau] = sum;
  }

  // Step 3: cumulative mean normalised difference d'(tau)
  const cm = new Float32Array(maxTau + 1);
  cm[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    running += d[tau];
    cm[tau] = running > 0 ? (d[tau] * tau) / running : 1;
  }

  // Step 4: absolute threshold — first dip below threshold, then walk to its minimum
  let tau = -1;
  for (let t = minTau; t < maxTau; t++) {
    if (cm[t] < threshold) {
      while (t + 1 < maxTau && cm[t + 1] < cm[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) return null;

  // Octave-error guard: double basses (and small microphones) often produce a weak
  // fundamental, so the first dip can be at half the true period. If a clearly
  // deeper dip exists at a multiple of tau, the true period is that multiple.
  // Compare interpolated depths so a dip between samples is not mistaken for
  // a weaker period just because its multiple lands closer to a sample.
  const dipDepth = (t) => {
    const slope = cm[t + 1] - cm[t - 1];
    const curvature = cm[t - 1] - 2 * cm[t] + cm[t + 1];
    return curvature > 0 ? cm[t] - slope * slope / (8 * curvature) : cm[t];
  };
  const firstDepth = dipDepth(tau);
  if (firstDepth > 0.003) {
    for (let k = 2; k <= 4; k++) {
      const centre = tau * k;
      const r = 2 * k;
      if (centre + r >= maxTau) break;
      let best = centre;
      for (let t = centre - r; t <= centre + r; t++) if (cm[t] < cm[best]) best = t;
      if (dipDepth(best) < firstDepth * 0.3) {
        tau = best;
        break;
      }
    }
  }

  // Step 5: parabolic interpolation for sub-sample precision
  let betterTau = tau;
  if (tau > 1 && tau < maxTau) {
    const s0 = cm[tau - 1], s1 = cm[tau], s2 = cm[tau + 1];
    const denom = s0 - 2 * s1 + s2;
    if (denom !== 0) betterTau = tau + (s0 - s2) / (2 * denom);
  }

  return { freq: sampleRate / betterTau, clarity: 1 - cm[tau] };
}

/** Full analysis of one raw buffer: gate on level, decimate, run YIN. */
export function detectPitch(raw, sampleRate, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const level = rms(raw);
  if (level < (o.rmsGate ?? 0.001)) return null;
  const factor = Math.max(1, Math.round(sampleRate / o.targetRate));
  const buf = decimate(raw, factor);
  const res = yin(buf, sampleRate / factor, o);
  if (!res) return null;
  return { ...res, rms: level };
}

const median = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Turns per-frame frequency estimates into a stable note.
 * - a new note must be detected `confirmFrames` times in a row before it is shown
 * - small deviations (< 0.65 semitone) stay on the current note (hysteresis)
 * - the frequency is median-smoothed over the last few frames
 * - the note is held for `holdMs` after the signal disappears (pizzicato decay)
 */
export class NoteStabilizer {
  constructor({ confirmFrames = 3, holdMs = 300, smoothFrames = 5 } = {}) {
    Object.assign(this, { confirmFrames, holdMs, smoothFrames });
    this.reset();
  }

  reset() {
    this.current = null; // { midi, freq, cents }
    this.history = [];
    this.pendingMidi = null;
    this.pendingCount = 0;
    this.lastValid = -Infinity;
  }

  /** @param freq Hz or null; @param now ms; @param a4 Hz. Returns current note or null. */
  update(freq, now, a4 = 440) {
    if (freq == null) {
      if (this.current && now - this.lastValid > this.holdMs) {
        this.current = null;
        this.history = [];
      }
      this.pendingMidi = null;
      this.pendingCount = 0;
      return this.current;
    }

    this.lastValid = now;
    const exact = freqToMidi(freq, a4);

    if (this.current && Math.abs(exact - this.current.midi) < 0.65) {
      this.pendingMidi = null;
      this.pendingCount = 0;
      this.push(freq, this.current.midi, a4);
      return this.current;
    }

    const midi = Math.round(exact);
    if (midi === this.pendingMidi) this.pendingCount++;
    else {
      this.pendingMidi = midi;
      this.pendingCount = 1;
    }

    if (this.pendingCount >= this.confirmFrames) {
      this.history = [];
      this.push(freq, midi, a4);
      this.pendingMidi = null;
      this.pendingCount = 0;
    }
    return this.current;
  }

  push(freq, midi, a4) {
    this.history.push(freq);
    if (this.history.length > this.smoothFrames) this.history.shift();
    const f = median(this.history);
    this.current = { midi, freq: f, cents: (freqToMidi(f, a4) - midi) * 100 };
  }
}

/** Connects an audio source to an analyser and runs detection on demand. */
export class PitchDetector {
  constructor(ctx, source, { fftSize = 2 ** Math.ceil(Math.log2(ctx.sampleRate * 0.08)), ...opts } = {}) {
    this.ctx = ctx;
    this.source = source;
    this.opts = opts;
    // Band-limit the input: remove rumble below the bass range and high-frequency
    // content that does not help (and can confuse) the period estimate.
    this.highpass = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 30, Q: 0.7 });
    this.lowpass = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 1200, Q: 0.7 });
    this.analyser = new AnalyserNode(ctx, { fftSize, smoothingTimeConstant: 0 });
    source.connect(this.highpass).connect(this.lowpass).connect(this.analyser);
    this.buffer = new Float32Array(fftSize);
  }

  read() {
    this.analyser.getFloatTimeDomainData(this.buffer);
    this.level = rms(this.buffer);
    return detectPitch(this.buffer, this.ctx.sampleRate, this.opts);
  }

  disconnect() {
    this.source.disconnect(this.highpass);
    this.highpass.disconnect();
    this.lowpass.disconnect();
  }
}
