// metronome.js — clicks scheduled on the Web Audio clock, with accented bar starts.

const LOOKAHEAD_SECONDS = 0.1;
const SCHEDULE_INTERVAL_MS = 25;

// Accent pattern per beat: 2 = downbeat, 1 = secondary accent, 0 = plain click.
// The BPM always counts the clicks (quarters in x/4, eighths in x/8).
export const METERS = [
  { id: '1',    name: 'Off', accents: [0] },
  { id: '2/4',  name: '2/4', accents: [2, 0] },
  { id: '3/4',  name: '3/4', accents: [2, 0, 0] },
  { id: '4/4',  name: '4/4', accents: [2, 0, 0, 0] },
  { id: '5/4',  name: '5/4', accents: [2, 0, 0, 1, 0] },        // 3 + 2
  { id: '6/8',  name: '6/8', accents: [2, 0, 0, 1, 0, 0] },     // 3 + 3
  { id: '7/8',  name: '7/8', accents: [2, 0, 1, 0, 1, 0, 0] },  // 2 + 2 + 3
];

// Click sound per accent level, at full volume.
const CLICKS = [
  { frequency: 1000, peak: 0.33 },
  { frequency: 1250, peak: 0.45 },
  { frequency: 1600, peak: 0.6 },
];

export class Metronome {
  constructor(ctx, { bpm = 100, accents = [0], volume = 0.7 } = {}) {
    this.ctx = ctx;
    this.bpm = bpm;
    this.accents = accents;
    this.output = new GainNode(ctx);
    this.output.connect(ctx.destination);
    this.setVolume(volume);
    this.run = null;   // gain node of the current run; disconnecting it silences queued clicks
    this.timer = null;
    this.queue = [];   // [{ time, beat }] scheduled clicks, for the visual beat indicator
  }

  get playing() {
    return this.timer !== null;
  }

  /** volume 0..1 (perceptual curve applied). */
  setVolume(v) {
    const gain = Math.min(1, Math.max(0, v)) ** 2;
    this.output.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.05);
  }

  /** Change the meter; the next click starts a new bar. */
  setAccents(accents) {
    this.accents = accents;
    this.beat = -1;
  }

  start() {
    if (this.playing) return;
    this.run = new GainNode(this.ctx);
    this.run.connect(this.output);
    this.lastBeat = this.ctx.currentTime + 0.05 - 60 / this.bpm;
    this.beat = -1;
    this.queue = [];
    this.schedule();
    this.timer = setInterval(() => this.schedule(), SCHEDULE_INTERVAL_MS);
  }

  stop() {
    if (!this.playing) return;
    clearInterval(this.timer);
    this.timer = null;
    this.run.disconnect();
    this.run = null;
    this.queue = [];
  }

  /** Index of the beat sounding now (-1 if none yet), dropping clicks already played. */
  currentBeat() {
    const now = this.ctx.currentTime;
    while (this.queue.length > 1 && this.queue[1].time <= now) this.queue.shift();
    const q = this.queue[0];
    return q && q.time <= now ? q.beat : -1;
  }

  schedule() {
    const now = this.ctx.currentTime;
    const interval = 60 / this.bpm;
    let nextBeat = this.lastBeat + interval;
    // Recover from a delayed timer without playing a burst of missed beats.
    // Skipped beats still count, so the downbeat stays in place.
    if (nextBeat < now) {
      const missed = Math.ceil((now - nextBeat) / interval);
      nextBeat += missed * interval;
      this.beat = (this.beat + missed) % this.accents.length;
    }
    while (nextBeat < now + LOOKAHEAD_SECONDS) {
      this.beat = (this.beat + 1) % this.accents.length;
      this.click(nextBeat, this.accents[this.beat]);
      this.queue.push({ time: nextBeat, beat: this.beat });
      this.lastBeat = nextBeat;
      nextBeat += interval;
    }
  }

  click(when, accent) {
    const { frequency, peak } = CLICKS[accent];
    const osc = new OscillatorNode(this.ctx, { frequency });
    const gain = new GainNode(this.ctx, { gain: 0 });
    osc.connect(gain).connect(this.run);
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(peak, when + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.001, when + 0.035);
    osc.start(when);
    osc.stop(when + 0.04);
    osc.onended = () => gain.disconnect();
  }
}
