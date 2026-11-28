// microphone.js — microphone input and raw pitch readings.
//
// Standard getUserMedia only. The browser's voice processing (echo cancellation,
// noise suppression, automatic gain) is switched off: it is designed for speech and
// removes or distorts sustained instrument tones.

import { PitchDetector } from './pitch.js';

const CONSTRAINTS = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

export class Microphone {
  /** `simulateHz` replaces the microphone by an inaudible test tone (for testing the UI). */
  constructor(ctx, { simulateHz = 0 } = {}) {
    this.ctx = ctx;
    this.simulateHz = simulateHz;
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

  /** Start listening; `deviceId` selects an input, '' uses the system default. */
  async start(deviceId = '') {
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
      const audio = deviceId ? { ...CONSTRAINTS, deviceId: { exact: deviceId } } : CONSTRAINTS;
      const stream = await navigator.mediaDevices.getUserMedia({ audio });
      this.stream = stream;
      source = this.ctx.createMediaStreamSource(stream);
      stream.getAudioTracks()[0].addEventListener('ended', () => {
        if (this.stream !== stream) return;
        this.stop();
        this.onEnded?.();
      });
    }
    this.detector = new PitchDetector(this.ctx, source);
  }

  stop() {
    this.detector?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.oscillator?.stop();
    this.detector = this.stream = this.oscillator = null;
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

/**
 * Available microphones as [{ deviceId, label }]. Browsers only reveal the names after
 * microphone access was granted, so this is empty until the microphone was started once.
 */
export async function listMicrophones() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((d) => d.kind === 'audioinput' && d.deviceId && d.label)
    // Chrome adds aliases for the system default; the list has its own default entry.
    .filter((d) => d.deviceId !== 'default' && d.deviceId !== 'communications')
    .map(({ deviceId, label }) => ({ deviceId, label }));
}
