const LOOKAHEAD_SECONDS = 0.1;
const SCHEDULE_INTERVAL_MS = 25;

export class Metronome {
  constructor(ctx, bpm) {
    this.ctx = ctx;
    this.bpm = bpm;
    this.output = null;
  }

  get playing() {
    return this.output !== null;
  }

  async start() {
    await this.ctx.resume();
    if (this.playing) return;
    this.output = new GainNode(this.ctx);
    this.output.connect(this.ctx.destination);
    this.lastBeat = this.ctx.currentTime + 0.02 - 60 / this.bpm;
    this.schedule();
    this.timer = setInterval(() => this.schedule(), SCHEDULE_INTERVAL_MS);
  }

  stop() {
    clearInterval(this.timer);
    this.output?.disconnect();
    this.output = null;
  }

  schedule() {
    const now = this.ctx.currentTime;
    const interval = 60 / this.bpm;
    let nextBeat = this.lastBeat + interval;
    // Recover from a delayed timer without playing a burst of missed beats.
    if (nextBeat < now) nextBeat += Math.ceil((now - nextBeat) / interval) * interval;
    while (nextBeat < now + LOOKAHEAD_SECONDS) {
      this.click(nextBeat);
      this.lastBeat = nextBeat;
      nextBeat += interval;
    }
  }

  click(when) {
    const osc = new OscillatorNode(this.ctx, { frequency: 1000 });
    const gain = new GainNode(this.ctx, { gain: 0 });
    osc.connect(gain).connect(this.output);
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(0.18, when + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.001, when + 0.035);
    osc.start(when);
    osc.stop(when + 0.04);
    osc.onended = () => gain.disconnect();
  }
}
