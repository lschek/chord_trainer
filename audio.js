// audio.js — sustained chord accompaniment.
//
// Accompaniment handles start/stop, volume and smooth chord changes.
// The actual sound comes from an "engine" with a single method:
//
//     engine.createVoice(ctx, frequencies, destination) -> voice
//     voice.fadeIn(when, seconds)
//     voice.fadeOut(when, seconds)   // must free its own resources afterwards
//
// To switch to a sampled instrument later, write another engine with the same
// interface and pass it to `new Accompaniment(ctx, { engine })`.

const FADE_IN = 0.8;   // seconds
const FADE_OUT = 0.8;
const CROSSFADE = 0.6;

/** Ramp an AudioParam from wherever it currently is to `value`. */
function rampFromCurrent(param, value, when, seconds) {
  if (param.cancelAndHoldAtTime) {
    param.cancelAndHoldAtTime(when);
  } else {
    const current = param.value;
    param.cancelScheduledValues(when);
    param.setValueAtTime(current, when);
  }
  param.linearRampToValueAtTime(value, when + seconds);
}

/**
 * Placeholder engine: a soft, organ-like pad. Each note uses two slightly detuned
 * oscillators with a gentle harmonic spectrum, followed by a low-pass filter.
 */
export const organPadEngine = {
  harmonics: [0, 1, 0.32, 0.12, 0.06, 0.03], // index = partial number

  createVoice(ctx, frequencies, destination) {
    const real = new Float32Array(this.harmonics.length);
    const imag = Float32Array.from(this.harmonics);
    const wave = ctx.createPeriodicWave(real, imag);

    const out = new GainNode(ctx, { gain: 0 });
    const filter = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 1800, Q: 0.5 });
    out.connect(filter).connect(destination);

    const perNote = 0.22 / Math.max(1, frequencies.length);
    const oscillators = [];
    for (const f of frequencies) {
      for (const detune of [-5, 5]) {
        const osc = new OscillatorNode(ctx, { frequency: f, detune });
        osc.setPeriodicWave(wave);
        const g = new GainNode(ctx, { gain: perNote });
        osc.connect(g).connect(out);
        osc.start();
        oscillators.push(osc);
      }
    }

    return {
      fadeIn(when, seconds) {
        rampFromCurrent(out.gain, 1, when, seconds);
      },
      fadeOut(when, seconds) {
        rampFromCurrent(out.gain, 0, when, seconds);
        const end = when + seconds + 0.05;
        for (const osc of oscillators) osc.stop(end);
        oscillators[0].onended = () => {
          out.disconnect();
          filter.disconnect();
        };
      },
    };
  },
};

export class Accompaniment {
  constructor(ctx, { engine = organPadEngine, volume = 0.6 } = {}) {
    this.ctx = ctx;
    this.engine = engine;
    this.master = new GainNode(ctx, { gain: 0 });
    this.master.connect(ctx.destination);
    this.voice = null;
    this.frequencies = null;
    this.playing = false;
    this.setVolume(volume);
  }

  /** volume 0..1 (perceptual curve applied). */
  setVolume(v) {
    const gain = Math.pow(Math.min(1, Math.max(0, v)), 2);
    this.master.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.05);
  }

  /** Set the chord (array of frequencies in Hz). Crossfades if already playing. */
  setChord(frequencies) {
    const same = this.frequencies &&
      frequencies.length === this.frequencies.length &&
      frequencies.every((f, i) => Math.abs(f - this.frequencies[i]) < 1e-6);
    this.frequencies = frequencies;
    if (!this.playing || same) return;
    const now = this.ctx.currentTime;
    if (this.voice) this.voice.fadeOut(now, CROSSFADE);
    this.voice = this.engine.createVoice(this.ctx, frequencies, this.master);
    this.voice.fadeIn(now, CROSSFADE);
  }

  async start() {
    if (this.playing || !this.frequencies) return;
    await this.ctx.resume();
    this.playing = true;
    this.voice = this.engine.createVoice(this.ctx, this.frequencies, this.master);
    this.voice.fadeIn(this.ctx.currentTime, FADE_IN);
  }

  stop() {
    if (!this.playing) return;
    this.playing = false;
    if (this.voice) this.voice.fadeOut(this.ctx.currentTime, FADE_OUT);
    this.voice = null;
  }
}
