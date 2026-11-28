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

const CLICK = [
  { frequency: 1000, gain: 0.16 },
  { frequency: 1250, gain: 0.22 },
  { frequency: 1600, gain: 0.3 },
];

export class Metronome {
  constructor(ctx, bpm, accents = [0]) {
    this.ctx = ctx;
    this.bpm = bpm;
    this.accents = accents;
    this.output = null;
    this.queue = []; // [{ time, beat }] scheduled clicks, for the visual beat indicator
  }

  get playing() {
    return this.output !== null;
  }

  /** Change the meter; the next click starts a new bar. */
  setAccents(accents) {
    this.accents = accents;
    this.beat = -1;
  }

  async start() {
    await this.ctx.resume();
    if (this.playing) return;
    this.output = new GainNode(this.ctx);
    this.output.connect(this.ctx.destination);
    this.lastBeat = this.ctx.currentTime + 0.02 - 60 / this.bpm;
    this.beat = -1;
    this.queue = [];
    this.schedule();
    this.timer = setInterval(() => this.schedule(), SCHEDULE_INTERVAL_MS);
  }

  stop() {
    clearInterval(this.timer);
    this.output?.disconnect();
    this.output = null;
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
    const { frequency, gain: peak } = CLICK[accent];
    const osc = new OscillatorNode(this.ctx, { frequency });
    const gain = new GainNode(this.ctx, { gain: 0 });
    osc.connect(gain).connect(this.output);
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(peak, when + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.001, when + 0.035);
    osc.start(when);
    osc.stop(when + 0.04);
    osc.onended = () => gain.disconnect();
  }
}
