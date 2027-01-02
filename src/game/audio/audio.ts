import type { Settings } from "../types";
import { clamp } from "../core/math";
import { alertLevel, duckLevel, spoolRpm, targetRpm, weatherMix } from "./mix";

export interface AudioFrame {
  active: boolean; // engine running and in flight view
  throttle: number;
  speedKmh: number;
  afterburner: boolean;
  agl: number;
  gForce: number;
  /** Airframe buffet near the stall, 0..1 (see buffetAmount). */
  buffet: number;
  /** Tyre rumble on the runway, 0..1 (see rollAmount). */
  roll: number;
  /** Falling snow in the current weather, 0..1. */
  snowfall: number;
  /** 0..1 while the camera is inside a cloud. */
  inCloud: number;
  /** Propellers instead of jet engines. */
  prop?: boolean;
}

/** D major pentatonic (Bhupali: Sa Re Ga Pa Dha), Hz. */
const SCALE = [146.83, 164.81, 185.0, 220.0, 246.94, 293.66, 329.63, 369.99, 440.0, 493.88, 587.33];

/**
 * Fully procedural sound: no audio files. All continuous sounds are long-lived nodes whose
 * parameters are automated each frame; one-shots create short-lived nodes.
 */
export class AudioSystem {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engineBus!: GainNode;
  private fxBus!: GainNode;
  private musicBus!: GainNode;
  /** Everything except warnings passes through here, so warnings can duck the rest. */
  private duck!: GainNode;
  /** Warnings: not ducked, and never quieter than alertLevel(). */
  private alertBus!: GainNode;
  private noise!: AudioBuffer;
  private brown!: AudioBuffer;
  private roarGain!: GainNode;
  private roarFilter!: BiquadFilterNode;
  private whine!: OscillatorNode;
  private whineGain!: GainNode;
  private whineFilter!: BiquadFilterNode;
  private abGain!: GainNode;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private whooshGain!: GainNode;
  private coreGain!: GainNode;
  private coreFilter!: BiquadFilterNode;
  private buffetGain!: GainNode;
  private buffetDepth!: GainNode;
  private buffetLfo!: OscillatorNode;
  private rollGain!: GainNode;
  private rollFilter!: BiquadFilterNode;
  private gustGain!: GainNode;
  private gustFilter!: BiquadFilterNode;
  private hissGain!: GainNode;
  private rpm = 0;
  private lastT = 0;
  private nextGust = 0;
  private nextThunder = 0;
  private sources: AudioScheduledSourceNode[] = [];
  private warnOn = false;
  private nextBeep = 0;
  private musicOn = false;
  private nextNote = 0;
  private drone: { osc: OscillatorNode[]; gain: GainNode } | null = null;
  private delay!: DelayNode;
  private volumes = { master: 0.8, engine: 0.8, effects: 0.9, music: 0.35, muted: false };
  // combat cockpit tones
  private lockOsc: OscillatorNode | null = null;
  private lockGain: GainNode | null = null;
  private lockLfo: OscillatorNode | null = null;
  private lockLfoGain: GainNode | null = null;
  private warnLevel = 0;
  private nextWarn = 0;
  private warnHigh = false;
  private hidden = false;

  get ready(): boolean {
    return !!this.ctx && this.ctx.state === "running";
  }

  /** Must be called from a user gesture (iOS/Safari autoplay rules). Safe to call repeatedly. */
  unlock(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor({ latencyHint: "interactive" });
      this.build();
    }
    if (this.ctx.state !== "running" && !this.hidden) void this.ctx.resume();
    // a silent one-sample buffer fully unlocks output on older iOS
    const b = this.ctx.createBuffer(1, 1, 22050);
    const s = this.ctx.createBufferSource();
    s.buffer = b;
    s.connect(this.ctx.destination);
    s.start(0);
  }

  private build(): void {
    const ctx = this.ctx!;
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);
    this.duck = ctx.createGain();
    this.duck.connect(this.master);
    this.alertBus = ctx.createGain();
    this.alertBus.connect(this.master);
    const mk = () => { const g = ctx.createGain(); g.connect(this.duck); return g; };
    this.engineBus = mk();
    this.fxBus = mk();
    this.musicBus = mk();

    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    this.brown = ctx.createBuffer(1, len, ctx.sampleRate);
    const w = this.noise.getChannelData(0), br = this.brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const r = Math.random() * 2 - 1;
      w[i] = r;
      last = (last + 0.02 * r) / 1.02;
      br[i] = last * 3.5;
    }

    const loop = (buf: AudioBuffer) => {
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.loopStart = Math.random();
      this.sources.push(s);
      return s;
    };
    // jet roar: brown noise through a lowpass that opens with RPM
    this.roarFilter = ctx.createBiquadFilter();
    this.roarFilter.type = "lowpass";
    this.roarGain = ctx.createGain();
    this.roarGain.gain.value = 0;
    loop(this.brown).connect(this.roarFilter).connect(this.roarGain).connect(this.engineBus);
    // turbine whine
    this.whine = ctx.createOscillator();
    this.whine.type = "sawtooth";
    this.whineFilter = ctx.createBiquadFilter();
    this.whineFilter.type = "bandpass";
    this.whineFilter.Q.value = 6;
    this.whineGain = ctx.createGain();
    this.whineGain.gain.value = 0;
    this.whine.connect(this.whineFilter).connect(this.whineGain).connect(this.engineBus);
    this.sources.push(this.whine);
    // afterburner rumble
    const abF = ctx.createBiquadFilter();
    abF.type = "lowpass";
    abF.frequency.value = 420;
    this.abGain = ctx.createGain();
    this.abGain.gain.value = 0;
    loop(this.noise).connect(abF).connect(this.abGain).connect(this.engineBus);
    // wind
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = "bandpass";
    this.windFilter.Q.value = 0.7;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    loop(this.noise).connect(this.windFilter).connect(this.windGain).connect(this.fxBus);
    // low-altitude whoosh
    const wh = ctx.createBiquadFilter();
    wh.type = "highpass";
    wh.frequency.value = 1800;
    this.whooshGain = ctx.createGain();
    this.whooshGain.gain.value = 0;
    loop(this.noise).connect(wh).connect(this.whooshGain).connect(this.fxBus);
    // engine core: the mid-band compressor roar between the low rumble and the whine
    this.coreFilter = ctx.createBiquadFilter();
    this.coreFilter.type = "bandpass";
    this.coreFilter.Q.value = 1.1;
    this.coreGain = ctx.createGain();
    this.coreGain.gain.value = 0;
    loop(this.noise).connect(this.coreFilter).connect(this.coreGain).connect(this.engineBus);
    // buffet: low rumble whose level is shaken by a fast LFO (the airframe rattling)
    const bf = ctx.createBiquadFilter();
    bf.type = "lowpass";
    bf.frequency.value = 180;
    this.buffetGain = ctx.createGain();
    this.buffetGain.gain.value = 0;
    this.buffetLfo = ctx.createOscillator();
    this.buffetLfo.type = "triangle";
    this.buffetLfo.frequency.value = 9;
    this.buffetDepth = ctx.createGain();
    this.buffetDepth.gain.value = 0;
    this.buffetLfo.connect(this.buffetDepth).connect(this.buffetGain.gain);
    loop(this.brown).connect(bf).connect(this.buffetGain).connect(this.fxBus);
    this.sources.push(this.buffetLfo);
    // tyre rumble on the runway
    this.rollFilter = ctx.createBiquadFilter();
    this.rollFilter.type = "bandpass";
    this.rollFilter.Q.value = 0.9;
    this.rollGain = ctx.createGain();
    this.rollGain.gain.value = 0;
    loop(this.brown).connect(this.rollFilter).connect(this.rollGain).connect(this.fxBus);
    // weather: gusting wind in falling snow, and a soft hiss inside cloud
    this.gustFilter = ctx.createBiquadFilter();
    this.gustFilter.type = "bandpass";
    this.gustFilter.Q.value = 1.4;
    this.gustFilter.frequency.value = 500;
    this.gustGain = ctx.createGain();
    this.gustGain.gain.value = 0;
    loop(this.noise).connect(this.gustFilter).connect(this.gustGain).connect(this.fxBus);
    const hf = ctx.createBiquadFilter();
    hf.type = "highpass";
    hf.frequency.value = 3200;
    this.hissGain = ctx.createGain();
    this.hissGain.gain.value = 0;
    loop(this.noise).connect(hf).connect(this.hissGain).connect(this.fxBus);
    // shared echo for music
    this.delay = ctx.createDelay(2);
    this.delay.delayTime.value = 0.42;
    const fb = ctx.createGain();
    fb.gain.value = 0.38;
    const dl = ctx.createBiquadFilter();
    dl.type = "lowpass";
    dl.frequency.value = 2200;
    this.delay.connect(dl).connect(fb).connect(this.delay);
    this.delay.connect(this.musicBus);

    for (const s of this.sources) s.start();
    this.applyVolumes();
    // music may have been requested before the context existed
    const wantMusic = this.musicOn;
    this.musicOn = false;
    this.setMusic(wantMusic);
  }

  setVolumes(s: Settings): void {
    this.volumes = { ...s.volume, muted: s.muted };
    this.applyVolumes();
    this.setMusic(s.music);
  }

  private applyVolumes(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, v = this.volumes;
    this.master.gain.setTargetAtTime(v.muted ? 0 : v.master, t, 0.05);
    this.engineBus.gain.setTargetAtTime(v.engine, t, 0.05);
    this.fxBus.gain.setTargetAtTime(v.effects, t, 0.05);
    this.musicBus.gain.setTargetAtTime(v.music, t, 0.3);
    this.alertBus.gain.setTargetAtTime(alertLevel(v.effects), t, 0.05);
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    if (!this.ctx) return;
    if (hidden) void this.ctx.suspend();
    else void this.ctx.resume();
  }

  setWarning(on: boolean): void {
    this.warnOn = on;
  }

  update(f: AudioFrame): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running") return;
    const t = ctx.currentTime;
    const dt = Math.min(0.25, Math.max(0, t - this.lastT));
    this.lastT = t;
    // the turbine spools up and down with lag; every engine layer follows the spooled RPM
    this.rpm = spoolRpm(this.rpm, targetRpm(f.active, f.throttle, f.afterburner), dt);
    const rpm = this.rpm;
    const on = rpm > 0.02 ? Math.min(1, rpm / 0.25) : 0;
    const speed = clamp(f.speedKmh / 1400, 0, 1.4);
    const speedMs = f.speedKmh / 3.6;
    const tc = 0.08;
    this.roarFilter.frequency.setTargetAtTime(200 + rpm * 900 + (f.afterburner ? 600 : 0), t, tc);
    this.roarGain.gain.setTargetAtTime(on * (0.18 + rpm * 0.32), t, tc);
    this.coreFilter.frequency.setTargetAtTime(500 + rpm * 900, t, tc);
    this.coreGain.gain.setTargetAtTime(on * rpm * rpm * 0.1, t, tc);
    this.whine.frequency.setTargetAtTime(380 + rpm * 1500, t, 0.05);
    this.whineFilter.frequency.setTargetAtTime(1800 + rpm * 2600, t, 0.05);
    this.whineGain.gain.setTargetAtTime(on * (0.012 + rpm * 0.028), t, tc);
    if (f.prop) {
      // the same layers, retuned: a low blade drone with little jet roar
      this.roarGain.gain.setTargetAtTime(on * (0.1 + rpm * 0.14), t, tc);
      this.coreGain.gain.setTargetAtTime(on * rpm * 0.03, t, tc);
      this.whine.frequency.setTargetAtTime(62 + rpm * 34, t, 0.1);
      this.whineFilter.frequency.setTargetAtTime(190 + rpm * 150, t, 0.1);
      this.whineGain.gain.setTargetAtTime(on * (0.12 + rpm * 0.14), t, tc);
    }
    this.abGain.gain.setTargetAtTime(f.active && f.afterburner ? 0.38 : 0, t, 0.15);
    this.windFilter.frequency.setTargetAtTime(300 + speed * 1300 + Math.max(0, f.gForce - 2) * 120, t, tc);
    this.windGain.gain.setTargetAtTime(f.active ? speed * speed * 0.22 : 0, t, tc);
    const low = f.active && f.agl < 120 ? (1 - f.agl / 120) * speed : 0;
    this.whooshGain.gain.setTargetAtTime(low * 0.16, t, 0.12);
    const buffet = f.active ? clamp(f.buffet, 0, 1) : 0;
    this.buffetGain.gain.setTargetAtTime(buffet * 0.22, t, 0.06);
    this.buffetDepth.gain.setTargetAtTime(buffet * 0.2, t, 0.06);
    this.buffetLfo.frequency.setTargetAtTime(7 + buffet * 6, t, 0.2);
    const roll = clamp(f.roll, 0, 1);
    this.rollGain.gain.setTargetAtTime(roll * 0.35, t, 0.05);
    this.rollFilter.frequency.setTargetAtTime(90 + roll * 260, t, 0.05);
    const w = weatherMix(f.snowfall, f.inCloud, speedMs);
    if (t >= this.nextGust) {
      // a new gust every couple of seconds: level and pitch wander so the bed never loops audibly
      this.nextGust = t + 1.2 + Math.random() * 2.2;
      const g = 0.4 + Math.random() * 0.9;
      this.gustGain.gain.setTargetAtTime(w.gust * g, t, 0.7);
      this.gustFilter.frequency.setTargetAtTime(320 + Math.random() * 520, t, 0.9);
    } else if (w.gust < 0.001) this.gustGain.gain.setTargetAtTime(0, t, 0.4);
    this.hissGain.gain.setTargetAtTime(w.hiss, t, 0.3);
    // thundersnow: rare distant rumbles while flying through snow cloud
    if (f.snowfall > 0.3 && f.inCloud > 0.5) {
      if (this.nextThunder === 0) this.nextThunder = t + 8 + Math.random() * 15;
      else if (t >= this.nextThunder) { this.thunder(0.5 + Math.random() * 0.5); this.nextThunder = t + 20 + Math.random() * 30; }
    } else this.nextThunder = 0;
    // warnings duck everything else so they always cut through
    const alerting = this.warnOn || this.warnLevel > 0;
    this.duck.gain.setTargetAtTime(duckLevel(alerting), t, alerting ? 0.03 : 0.4);

    if (this.warnLevel > 0 && t >= this.nextWarn) {
      // radar warning: faster and higher as the missile closes
      this.tone(this.warnHigh ? 1720 : 1320, 0.07, 0.16 + this.warnLevel * 0.1, "square", t, this.alertBus);
      this.warnHigh = !this.warnHigh;
      this.nextWarn = t + Math.max(0.09, 0.5 - this.warnLevel * 0.42);
    }
    if (this.warnOn && t >= this.nextBeep) {
      this.tone(1046, 0.09, 0.22, "square", t, this.alertBus);
      this.tone(1046, 0.09, 0.22, "square", t + 0.16, this.alertBus);
      this.nextBeep = t + 0.75;
    }
    if (this.musicOn) this.scheduleMusic(t);
  }

  private tone(freq: number, dur: number, vol: number, type: OscillatorType, at: number, bus: AudioNode = this.fxBus): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(vol, at + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0005, at + dur);
    o.connect(g).connect(bus);
    o.start(at);
    o.stop(at + dur + 0.05);
  }

  private burst(dur: number, vol: number, from: number, to: number, at: number, type: BiquadFilterType = "lowpass", bus: AudioNode = this.fxBus): void {
    const ctx = this.ctx!;
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(from, at);
    f.frequency.exponentialRampToValueAtTime(Math.max(20, to), at + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, at);
    g.gain.exponentialRampToValueAtTime(0.0005, at + dur);
    s.connect(f).connect(g).connect(bus);
    s.start(at, Math.random());
    s.stop(at + dur + 0.05);
  }

  click(): void {
    if (!this.ready) return;
    this.tone(880, 0.05, 0.12, "sine", this.ctx!.currentTime);
  }

  chime(): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    [587.33, 739.99, 880, 1174.66].forEach((f, i) => this.tone(f, 0.9, 0.16, "sine", t + i * 0.11));
  }

  bonus(): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    this.tone(659.25, 0.18, 0.1, "triangle", t);
    this.tone(987.77, 0.25, 0.1, "triangle", t + 0.07);
  }

  explosion(): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    this.burst(2.6, 1.0, 3000, 60, t);
    this.burst(1.2, 0.8, 900, 40, t + 0.05);
    const o = this.ctx!.createOscillator();
    const g = this.ctx!.createGain();
    o.frequency.setValueAtTime(90, t);
    o.frequency.exponentialRampToValueAtTime(25, t + 1.2);
    g.gain.setValueAtTime(0.9, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.4);
    o.connect(g).connect(this.fxBus);
    o.start(t);
    o.stop(t + 1.5);
  }

  sonicBoom(): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    this.burst(0.7, 0.9, 1400, 50, t);
    this.burst(0.8, 0.8, 1200, 45, t + 0.13);
  }

  thump(): void {
    if (!this.ready) return;
    this.burst(0.35, 0.5, 600, 60, this.ctx!.currentTime);
  }

  /** Gear travelling: a hydraulic motor whine, then the clunk of the gear locking (heavier going down). */
  gear(down = true): void {
    if (!this.ready) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    const o = ctx.createOscillator();
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(down ? 210 : 170, t);
    o.frequency.linearRampToValueAtTime(down ? 160 : 240, t + 1.3);
    f.type = "bandpass";
    f.frequency.value = 700;
    f.Q.value = 2;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.035, t + 0.15);
    g.gain.setValueAtTime(0.035, t + 1.15);
    g.gain.linearRampToValueAtTime(0, t + 1.35);
    o.connect(f).connect(g).connect(this.fxBus);
    o.start(t);
    o.stop(t + 1.4);
    this.burst(1.3, 0.05, 500, 300, t, "bandpass");
    this.tone(down ? 95 : 130, 0.14, down ? 0.2 : 0.12, "square", t + 1.32);
    this.burst(0.18, down ? 0.3 : 0.18, 900, 80, t + 1.32);
  }

  /** Wheels meeting the runway: a tyre chirp and a thump, both scaled by intensity 0..1. */
  touchdown(intensity: number): void {
    if (!this.ready) return;
    const ctx = this.ctx!, t = ctx.currentTime;
    const k = clamp(intensity, 0, 1);
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "triangle";
    o.frequency.setValueAtTime(1150, t);
    o.frequency.exponentialRampToValueAtTime(650, t + 0.22);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.06 + k * 0.08, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.25);
    o.connect(g).connect(this.fxBus);
    o.start(t);
    o.stop(t + 0.3);
    this.burst(0.2, 0.12 + k * 0.12, 4000, 1500, t, "bandpass");
    this.burst(0.3 + k * 0.15, 0.25 + k * 0.4, 600, 50, t);
  }

  /** Distant thunder: a slow, low rumble with a softer second roll. */
  thunder(strength = 1): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    const k = clamp(strength, 0, 1);
    this.burst(3.2, 0.35 * k, 260, 35, t);
    this.burst(2.4, 0.22 * k, 180, 30, t + 0.6 + Math.random() * 0.5);
  }

  // ---------------------------------------------------------------- combat

  /** One gun burst from our own nose cannon: a short, tearing buzz. */
  gun(): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    this.burst(0.09, 0.32, 2600, 700, t, "bandpass");
    this.tone(95, 0.08, 0.22, "sawtooth", t);
  }

  /** Someone else's gun, quieter with distance. */
  gunDistant(dist: number): void {
    if (!this.ready) return;
    const v = Math.max(0, 1 - dist / 2500) * 0.16;
    if (v > 0.01) this.burst(0.12, v, 900, 300, this.ctx!.currentTime);
  }

  hitTaken(): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    this.burst(0.25, 0.55, 1800, 120, t);
    this.tone(70, 0.2, 0.4, "square", t);
  }

  hitConfirm(): void {
    if (!this.ready) return;
    this.tone(2200, 0.04, 0.09, "sine", this.ctx!.currentTime);
  }

  missileLaunch(): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    this.burst(1.6, 0.5, 4000, 300, t);
    this.burst(0.3, 0.35, 800, 100, t);
  }

  flare(): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    for (let i = 0; i < 3; i++) this.burst(0.12, 0.18, 3000, 900, t + i * 0.07, "highpass");
  }

  /** Missile seeker: a pulsing growl while searching, a steady high tone when locked. */
  setLockTone(state: "none" | "seek" | "locked"): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.lockOsc) {
      this.lockOsc = ctx.createOscillator();
      this.lockOsc.type = "sine";
      this.lockGain = ctx.createGain();
      this.lockGain.gain.value = 0;
      this.lockLfo = ctx.createOscillator();
      this.lockLfo.frequency.value = 9;
      this.lockLfoGain = ctx.createGain();
      this.lockLfoGain.gain.value = 0;
      this.lockLfo.connect(this.lockLfoGain).connect(this.lockGain.gain);
      this.lockOsc.connect(this.lockGain).connect(this.fxBus);
      this.lockOsc.start();
      this.lockLfo.start();
      this.sources.push(this.lockOsc, this.lockLfo);
    }
    const t = ctx.currentTime;
    const g = this.lockGain!.gain, lfo = this.lockLfoGain!.gain, f = this.lockOsc.frequency;
    if (state === "none") { g.setTargetAtTime(0, t, 0.03); lfo.setTargetAtTime(0, t, 0.03); return; }
    if (state === "seek") { f.setTargetAtTime(820, t, 0.02); g.setTargetAtTime(0.05, t, 0.03); lfo.setTargetAtTime(0.05, t, 0.03); return; }
    f.setTargetAtTime(1650, t, 0.02);
    lfo.setTargetAtTime(0, t, 0.02);
    g.setTargetAtTime(0.085, t, 0.02);
  }

  /** Incoming missile warning, 0 (off) … 1 (imminent). */
  setMissileWarning(level: number): void {
    this.warnLevel = level;
  }

  /** Radio squelch: the click and hiss at the start or end of someone's transmission. */
  squelch(open: boolean): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    this.burst(open ? 0.08 : 0.16, 0.12, 4000, 1500, t, "bandpass");
    this.tone(open ? 1200 : 900, 0.03, 0.06, "square", t);
  }

  private setMusic(on: boolean): void {
    if (on === this.musicOn || !this.ctx) { this.musicOn = on; return; }
    this.musicOn = on;
    const ctx = this.ctx;
    if (on) {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.gain.setTargetAtTime(0.06, ctx.currentTime, 2);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 900;
      gain.connect(lp).connect(this.musicBus);
      // tanpura-like drone on Sa and Pa
      const osc = [73.42, 110, 146.83].map((f, i) => {
        const o = ctx.createOscillator();
        o.type = i === 1 ? "sawtooth" : "triangle";
        o.frequency.value = f;
        o.detune.value = (i - 1) * 4;
        o.connect(gain);
        o.start();
        return o;
      });
      this.drone = { osc, gain };
      this.nextNote = ctx.currentTime + 1;
    } else if (this.drone) {
      const d = this.drone;
      d.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.6);
      d.osc.forEach((o) => o.stop(ctx.currentTime + 3));
      this.drone = null;
    }
  }

  private scheduleMusic(t: number): void {
    while (this.nextNote < t + 0.3) {
      const at = this.nextNote;
      const f = SCALE[Math.floor(Math.random() * SCALE.length)];
      const ctx = this.ctx!;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "triangle";
      o.frequency.value = f;
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(0.07, at + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0005, at + 2.2);
      o.connect(g);
      g.connect(this.musicBus);
      g.connect(this.delay);
      o.start(at);
      o.stop(at + 2.3);
      this.nextNote += [0.6, 1.2, 1.2, 1.8, 2.4][Math.floor(Math.random() * 5)];
    }
  }

  dispose(): void {
    if (!this.ctx) return;
    for (const s of this.sources) { try { s.stop(); } catch { /* already stopped */ } }
    this.sources = [];
    this.lockOsc = this.lockLfo = null;
    this.rpm = 0;
    this.lastT = 0;
    this.lockGain = this.lockLfoGain = null;
    void this.ctx.close();
    this.ctx = null;
  }
}
