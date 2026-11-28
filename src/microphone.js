// microphone.js — microphone input and raw pitch readings.
//
// Standard getUserMedia with the system's default input (the browser or OS decides
// which microphone that is). The browser's voice processing (echo cancellation,
// noise suppression, automatic gain) is switched off: it is designed for speech and
// removes or distorts sustained instrument tones.

import { PitchDetector } from './pitch.js';

const CONSTRAINTS = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

export class Microphone {
  /**
   * `boostDb` amplifies the input before detection (for quiet microphones).
   * `simulateHz` replaces the microphone by an inaudible test tone (for testing the UI).
   */
  constructor(ctx, { boostDb = 0, simulateHz = 0 } = {}) {
    this.ctx = ctx;
    this.simulateHz = simulateHz;
    this.boost = new GainNode(ctx);
    this.setBoost(boostDb);
    this.source = null;
    this.stream = null;
    this.oscillator = null;
    this.detector = null;
    this.onEnded = null;   // called if the device disappears (e.g. unplugged)
  }

  get running() {
    return this.detector !== null;
  }

  /** Name of the input in use ('' if not running). */
  get label() {
    if (this.oscillator) return `test tone (${this.oscillator.frequency.value.toFixed(2)} Hz)`;
    return this.stream?.getAudioTracks()[0]?.label ?? '';
  }

  /** Start listening. */
  async start() {
    if (this.running) return;
    let source;
    if (this.simulateHz) {
      this.oscillator = new OscillatorNode(this.ctx, { type: 'sawtooth', frequency: this.simulateHz });
      source = new GainNode(this.ctx, { gain: 0.3 });
      this.oscillator.connect(source);
      this.oscillator.start();
    } else {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('open the app on HTTPS (or localhost) in a browser with microphone support.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: CONSTRAINTS });
      this.stream = stream;
      source = this.ctx.createMediaStreamSource(stream);
      stream.getAudioTracks()[0].addEventListener('ended', () => {
        if (this.stream !== stream) return;
        this.stop();
        this.onEnded?.();
      });
    }
    this.source = source;
    source.connect(this.boost);
    this.detector = new PitchDetector(this.ctx, this.boost);
  }

  /** Amplify the input by `db` decibels (0 = unchanged). */
  setBoost(db) {
    this.boost.gain.setTargetAtTime(10 ** (db / 20), this.ctx.currentTime, 0.02);
  }

  stop() {
    this.detector?.disconnect();
    this.source?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.oscillator?.stop();
    this.detector = this.source = this.stream = this.oscillator = null;
  }

  /** Current reading: { freq: Hz or null, level: RMS 0..1 }. */
  read() {
    const est = this.detector.read();
    return { freq: est ? est.freq : null, level: this.detector.level };
  }

  /** Change the test tone (only with `simulateHz`). */
  simulate(hz) {
    this.oscillator?.frequency.setValueAtTime(hz, this.ctx.currentTime);
  }
}
