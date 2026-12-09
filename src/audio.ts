/**
 * "Silent Night" (Gruber, 1818), in C, as [MIDI note, length in eighth notes]. Twenty-four bars of 3/4.
 */
const CAROL: [number, number][] = [
  [67, 3], [69, 1], [67, 2], [64, 6], [67, 3], [69, 1], [67, 2], [64, 6],
  [74, 4], [74, 2], [71, 6], [72, 4], [72, 2], [67, 6],
  [69, 4], [69, 2], [72, 3], [71, 1], [69, 2], [67, 3], [69, 1], [67, 2], [64, 6],
  [69, 4], [69, 2], [72, 3], [71, 1], [69, 2], [67, 3], [69, 1], [67, 2], [64, 6],
  [74, 4], [74, 2], [77, 3], [74, 1], [71, 2], [72, 6], [76, 6],
  [72, 2], [67, 2], [64, 2], [67, 3], [65, 1], [62, 2], [60, 6], [60, 6],
];
/** The chord of each bar, as the MIDI notes of root, third and fifth. */
const C_MAJ = [48, 52, 55];
const G_MAJ = [43, 47, 50];
const F_MAJ = [41, 45, 48];
const BARS = [
  C_MAJ, C_MAJ, C_MAJ, C_MAJ, G_MAJ, G_MAJ, C_MAJ, C_MAJ,
  F_MAJ, F_MAJ, C_MAJ, C_MAJ, F_MAJ, F_MAJ, C_MAJ, C_MAJ,
  G_MAJ, G_MAJ, C_MAJ, C_MAJ, C_MAJ, G_MAJ, C_MAJ, C_MAJ,
];
/** The tune laid out by the eighth note it starts on. */
const TUNE = new Map<number, [number, number]>();
{
  let at = 0;
  for (const note of CAROL) {
    TUNE.set(at, note);
    at += note[1];
  }
}
const TUNE_LENGTH = BARS.length * 6;
const hz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

/** All sounds are synthesised here: there are no audio files. */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  muted = false;
  private musicGain: GainNode | null = null;
  private musicTimer: number | undefined;
  private musicStep = 0;
  /** When the siren joins in, in audio time, or -1. */
  private sirenFrom = -1;
  private musicNext = 0;
  /** 0 is a calm carol, 1 is the same carol in a panic. */
  private chaos = 0;
  private chaosTarget = 0;

  /** Has to be called from a key press or a click, or the browser keeps it silent. */
  wake(): void {
    if (this.ctx === null) {
      try {
        this.ctx = new AudioContext();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.5;
        this.master.connect(this.ctx.destination);
      } catch {
        this.ctx = null;
      }
    }
    if (this.ctx !== null && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master !== null) this.master.gain.value = muted ? 0 : 0.5;
  }

  private tone(
    freq: number,
    dur: number,
    type: OscillatorType = 'sine',
    vol = 0.3,
    slideTo?: number,
    delay = 0,
  ): void {
    const ctx = this.ctx;
    if (ctx === null || this.master === null) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  private noise(dur: number, vol: number, freq: number, type: BiquadFilterType = 'highpass', delay = 0): void {
    const ctx = this.ctx;
    if (ctx === null || this.master === null) return;
    const t0 = ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t0);
  }

  // ------------------------------------------------------------------ music

  /** How wrecked the tree is, 0 to 1. The carol follows it a little behind. */
  setChaos(level: number): void {
    this.chaosTarget = Math.min(1, Math.max(0, level));
  }

  startMusic(): void {
    const ctx = this.ctx;
    if (ctx === null || this.master === null || this.musicTimer !== undefined) return;
    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = 0.55;
    this.musicGain.connect(this.master);
    this.musicStep = 0;
    this.musicNext = ctx.currentTime + 0.3;
    // Notes are booked a little ahead of time, so a slow frame does not make the tune stumble.
    this.musicTimer = window.setInterval(() => this.scheduleMusic(), 40);
  }

  /**
   * A fire engine outside, after a delay for the drive over. Its two-tone horn is played
   * by the carol's own clock: two notes of the bar's chord, on the beat, so it is in key
   * and in time however fast and sour the rest has become.
   */
  startSiren(delay: number): void {
    if (this.ctx !== null && this.sirenFrom < 0) this.sirenFrom = this.ctx.currentTime + delay;
  }

  stopMusic(): void {
    this.sirenFrom = -1;
    if (this.musicTimer !== undefined) window.clearInterval(this.musicTimer);
    this.musicTimer = undefined;
    const ctx = this.ctx;
    if (ctx !== null && this.musicGain !== null) {
      this.musicGain.gain.setTargetAtTime(0, ctx.currentTime, 0.4);
    }
  }

  private voice(midi: number, at: number, dur: number, vol: number, type: OscillatorType, cents: number): void {
    const ctx = this.ctx;
    if (ctx === null || this.musicGain === null) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = hz(midi);
    osc.detune.value = cents;
    const attack = Math.min(0.06, dur * 0.3);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(vol, at + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    osc.connect(gain).connect(this.musicGain);
    osc.start(at);
    osc.stop(at + dur + 0.05);
  }

  private tick(at: number, vol: number): void {
    const ctx = this.ctx;
    if (ctx === null || this.musicGain === null) return;
    const len = Math.floor(ctx.sampleRate * 0.03);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 6000;
    const gain = ctx.createGain();
    gain.gain.value = vol;
    src.connect(filter).connect(gain).connect(this.musicGain);
    src.start(at);
  }

  private scheduleMusic(): void {
    const ctx = this.ctx;
    if (ctx === null) return;
    if (this.musicNext < ctx.currentTime) this.musicNext = ctx.currentTime + 0.05;
    while (this.musicNext < ctx.currentTime + 0.25) {
      this.chaos += (this.chaosTarget - this.chaos) * 0.06;
      const c = this.chaos;
      // From a lullaby at 84 beats a minute to a stampede at 250.
      const eighth = 60 / (84 + 166 * c * c) / 2;
      const at = this.musicNext;
      const step = this.musicStep;
      const sour = c * c * 70;
      const wobble = (): number => (Math.random() * 2 - 1) * sour;
      const type: OscillatorType = c < 0.3 ? 'sine' : c < 0.65 ? 'triangle' : 'sawtooth';
      const loud = type === 'sawtooth' ? 0.5 : 1;

      const note = TUNE.get(step);
      if (note !== undefined) {
        let midi = note[0];
        // Wrong notes: first the odd semitone, later whole tritones.
        if (Math.random() < c * 0.32) midi += Math.random() < c * 0.5 ? 6 : Math.random() < 0.5 ? 1 : -1;
        const dur = Math.max(eighth * 0.9, note[1] * eighth * (1 - 0.45 * c));
        this.voice(midi, at, dur, 0.2 * loud, type, wobble());
        if (c > 0.25) this.voice(midi + 12, at, dur * 0.6, 0.07 * c * loud, 'triangle', wobble());
        // A second player, a semitone out, who thinks they are helping.
        if (c > 0.55) this.voice(midi + (Math.random() < 0.5 ? 1 : 6), at + eighth * 0.08, dur * 0.7, 0.11 * (c - 0.5) * loud, 'square', wobble());
      } else if (c > 0.75 && Math.random() < (c - 0.7) * 1.2) {
        // Panic fills in the long notes.
        this.voice(72 + Math.floor(Math.random() * 13), at, eighth * 0.8, 0.07, 'square', wobble());
      }

      const chord = BARS[Math.floor(step / 6) % BARS.length] ?? C_MAJ;
      const beat = step % 6;
      const bassVol = 0.14 + 0.06 * c;
      if (beat === 0) this.voice((chord[0] ?? 48) - (c > 0.6 && Math.random() < 0.3 ? 1 : 0), at, eighth * (c < 0.5 ? 5 : 1.6), bassVol, c < 0.65 ? 'sine' : 'triangle', wobble());
      else if (beat === 2 || beat === 4) {
        this.voice((chord[1] ?? 52) + 12, at, eighth * 1.6, 0.06, 'sine', wobble());
        this.voice((chord[2] ?? 55) + 12, at, eighth * 1.6, 0.06, 'sine', wobble());
      } else if (c > 0.45) {
        this.voice((chord[beat % 3] ?? 48) + 12, at, eighth * 0.8, 0.05 * c, 'triangle', wobble());
      }

      // The siren: high note on the first beat of the bar, low note on the second half.
      if (this.sirenFrom >= 0 && at >= this.sirenFrom && beat % 3 === 0) {
        const near = Math.min(1, (at - this.sirenFrom) / 6);
        const high = beat === 0;
        const midi = (high ? (chord[2] ?? 55) : (chord[0] ?? 48)) + 24;
        this.voice(midi, at, eighth * 2.9, 0.035 + 0.075 * near, 'square', 0);
        this.voice(midi + 12, at, eighth * 2.9, 0.02 * near, 'sine', 0);
      }

      // Sleigh bells that turn into a rattle.
      if (c > 0.2 && (beat % 2 === 0 || c > 0.6)) this.tick(at, 0.05 + 0.12 * c);
      if (c > 0.85) this.tick(at + eighth / 2, 0.1);

      this.musicNext += eighth * (1 + (Math.random() * 2 - 1) * 0.12 * c * c);
      this.musicStep = (step + 1) % TUNE_LENGTH;
    }
  }

  // ----------------------------------------------------------------- effects

  shatter(big = false): void {
    this.noise(big ? 0.35 : 0.22, 0.35, 3500);
    const base = 1800 + Math.random() * 1400;
    this.tone(base, 0.18, 'triangle', 0.16);
    this.tone(base * 1.37, 0.14, 'triangle', 0.12, undefined, 0.03);
    this.tone(base * 0.74, 0.2, 'sine', 0.1, undefined, 0.06);
  }

  bell(): void {
    for (const [f, v] of [
      [660, 0.3],
      [1320, 0.16],
      [1985, 0.1],
    ] as const)
      this.tone(f, 0.9, 'sine', v);
  }

  tink(): void {
    this.tone(2300 + Math.random() * 500, 0.08, 'triangle', 0.15);
  }

  grab(): void {
    this.noise(0.05, 0.12, 900, 'bandpass');
  }

  pounce(): void {
    this.noise(0.16, 0.1, 700, 'bandpass');
    this.tone(260, 0.14, 'sine', 0.1, 520);
  }

  meow(): void {
    this.tone(520, 0.42, 'sawtooth', 0.09, 300);
    this.tone(1040, 0.3, 'triangle', 0.05, 640);
  }

  /** A cat that has found something hot. */
  hiss(): void {
    this.noise(0.55, 0.3, 4200, 'bandpass');
    this.noise(0.4, 0.16, 7000, 'highpass', 0.03);
    this.tone(900, 0.16, 'sawtooth', 0.07, 1500);
  }

  zap(): void {
    for (let i = 0; i < 5; i++) this.tone(180 + Math.random() * 900, 0.05, 'square', 0.12, undefined, i * 0.045);
    this.noise(0.25, 0.18, 2500);
  }

  crack(): void {
    this.noise(0.07, 0.3, 1200, 'bandpass');
  }

  snip(): void {
    this.noise(0.04, 0.3, 3200, 'highpass');
    this.tone(1900, 0.06, 'triangle', 0.08, 1200);
  }

  snap(): void {
    this.noise(0.16, 0.45, 600, 'bandpass');
    this.tone(140, 0.2, 'square', 0.14, 50);
  }

  slip(): void {
    this.tone(900, 0.2, 'sine', 0.08, 300);
  }

  boing(): void {
    this.tone(160, 0.4, 'sine', 0.3, 640);
    this.tone(320, 0.3, 'triangle', 0.1, 900, 0.03);
  }

  power(): void {
    for (const [i, f] of [523, 659, 784, 1047].entries()) this.tone(f, 0.16, 'triangle', 0.18, undefined, i * 0.07);
  }

  catchFall(): void {
    this.tone(300, 0.3, 'sine', 0.2, 500);
    this.noise(0.2, 0.12, 4000);
  }

  win(): void {
    for (const [i, f] of [523, 659, 784, 1047, 1319, 1568].entries())
      this.tone(f, 0.4, 'triangle', 0.2, undefined, i * 0.11);
  }

  /** A key in the lock, and a door. */
  door(): void {
    this.tone(1800, 0.04, 'square', 0.08);
    this.tone(1400, 0.05, 'square', 0.08, undefined, 0.12);
    this.tone(140, 0.6, 'sawtooth', 0.07, 210, 0.3);
    this.noise(0.25, 0.12, 300, 'lowpass', 0.8);
  }

  /** Two people breathing in at once. */
  gasp(): void {
    this.noise(0.45, 0.16, 1800, 'bandpass');
    this.tone(330, 0.4, 'sine', 0.06, 520);
    this.tone(260, 0.4, 'sine', 0.05, 410, 0.05);
  }

  /** A fire hose, for a few seconds, after a delay. */
  hose(delay: number): void {
    this.noise(4.8, 0.3, 700, 'bandpass', delay);
    this.noise(4.8, 0.16, 250, 'lowpass', delay);
    this.noise(4.8, 0.1, 3000, 'highpass', delay);
  }

  lose(): void {
    this.tone(196, 0.5, 'sawtooth', 0.14, 110);
    this.tone(147, 0.7, 'sawtooth', 0.14, 70, 0.35);
    this.noise(0.4, 0.2, 200, 'lowpass');
  }
}
