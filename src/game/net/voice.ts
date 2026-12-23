import { Emitter } from "../core/events";
import type { NetClient } from "./client";
import type { PlayerInfo, RtcData } from "./protocol";
import type { Settings } from "../types";

export type VoiceChannel = "crew" | "formation" | "radio";
export type MicState = "off" | "asking" | "ok" | "denied" | "none";

export interface VoicePeerStatus {
  slot: number;
  name: string;
  color: number;
  channel: VoiceChannel;
  /** WebRTC connection state. */
  state: RTCPeerConnectionState;
  /** Voice level 0..1 (smoothed). */
  level: number;
  /** Keying the radio right now (their PTT). */
  keyed: boolean;
}

export interface VoiceStatus {
  enabled: boolean;
  mic: MicState;
  /** Channel we're transmitting on now, or null. */
  tx: VoiceChannel | null;
  peers: VoicePeerStatus[];
  /** Our own mic level 0..1. */
  level: number;
}

interface Hooks {
  /** Held keys: radio (PTT to every jet) and intercom (PTT to the crew when intercom is PTT). */
  held(action: "radio" | "intercom"): boolean;
  /** Radio squelch click (game audio). */
  squelch(open: boolean): void;
  /** Distance to another jet (m), for radio static; Infinity if unknown. */
  distanceTo(ownerSlot: number): number;
}

interface Peer {
  slot: number;
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  track: MediaStreamTrack | null;
  sender: RTCRtpSender | null;
  channel: VoiceChannel;
  bitrate: number;
  // receive chain
  el: HTMLAudioElement | null;
  src: MediaStreamAudioSourceNode | null;
  clean: GainNode;
  radio: GainNode;
  hiss: GainNode;
  analyser: AnalyserNode;
  level: number;
  keyed: boolean;
  failedAt: number;
  pending: RTCIceCandidateInit[];
}

const BITRATE = { crew: 40000, formation: 40000, radio: 24000 } as const;
const _buf = new Float32Array(512);

/**
 * In-flight voice: a WebRTC mesh between the players in a room who switched voice on. Signalling
 * runs over the game socket ("perfect negotiation"); media goes peer to peer, or through the TURN
 * relay when a direct path can't be found.
 *
 * Three channels, chosen per peer from the room:
 *  - crew intercom: the two seats of one jet; open mic (or push-to-talk), clean and close.
 *  - formation: jets flying together; open mic, clean, higher bitrate and priority.
 *  - radio: everyone else; push-to-talk, band-limited with static that grows with distance.
 */
export class VoiceSystem {
  readonly events = new Emitter<{ status: VoiceStatus }>();
  private peers = new Map<number, Peer>();
  private mic: MediaStream | null = null;
  private micState: MicState = "off";
  private enabled = false;
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private micLevel = 0;
  private ice: RTCIceServer[] | null = null;
  private iceAt = 0;
  private timer = 0;
  private offs: Array<() => void> = [];
  private settings: Settings["voice"];
  private radioKeyed = false;
  private tx: VoiceChannel | null = null;
  private announcedRoom = "";
  private statusAcc = 0;

  constructor(private net: NetClient, private hooks: Hooks, settings: Settings["voice"]) {
    this.settings = settings;
    this.offs.push(
      net.events.on("room", () => this.sync()),
      net.events.on("rtc", ({ from, d }) => void this.onRtc(from, d)),
      net.events.on("ptt", ({ slot, on }) => {
        const p = this.peers.get(slot);
        if (!p || p.keyed === on) return;
        p.keyed = on;
        if (p.channel === "radio") this.hooks.squelch(on);
      }),
      net.events.on("status", (s) => { if (s !== "open") this.closeAll(); }),
    );
    this.timer = window.setInterval(() => this.update(0.1), 100);
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  applySettings(v: Settings["voice"]): void {
    this.settings = v;
    if (this.out && this.ctx) this.out.gain.setTargetAtTime(v.volume, this.ctx.currentTime, 0.05);
    if (v.enabled !== this.enabled) void this.setEnabled(v.enabled);
  }

  /** Switch voice on (asks for the microphone) or off. Call from a user gesture the first time. */
  async setEnabled(on: boolean): Promise<void> {
    this.enabled = on;
    if (!on) {
      this.closeAll();
      this.mic?.getTracks().forEach((t) => t.stop());
      this.mic = null;
      this.micAnalyser = null;
      this.micState = "off";
      if (this.net.meInfo?.voice) this.net.voice(false);
      this.announcedRoom = "";
      this.emitStatus();
      return;
    }
    this.audio();
    if (!this.mic && typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia) {
      this.micState = "asking";
      this.emitStatus();
      try {
        this.mic = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
          video: false,
        });
        this.micState = "ok";
        const ctx = this.ctx!;
        this.micAnalyser = ctx.createAnalyser();
        this.micAnalyser.fftSize = 512;
        ctx.createMediaStreamSource(this.mic).connect(this.micAnalyser);
      } catch (e) {
        // listen-only without a microphone
        this.micState = (e as Error)?.name === "NotAllowedError" ? "denied" : "none";
      }
    } else if (!this.mic) this.micState = "none";
    if (!this.enabled) { this.mic?.getTracks().forEach((t) => t.stop()); this.mic = null; return; }
    await this.iceServers();
    this.announcedRoom = "";
    this.sync();
    this.emitStatus();
  }

  dispose(): void {
    clearInterval(this.timer);
    for (const off of this.offs) off();
    this.offs = [];
    void this.setEnabled(false);
    void this.ctx?.close();
    this.ctx = null;
  }

  // ------------------------------------------------------------ audio graph

  private audio(): AudioContext {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctor({ latencyHint: "interactive" });
      this.out = this.ctx.createGain();
      this.out.gain.value = this.settings.volume;
      this.out.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state !== "running") void this.ctx.resume();
    return this.ctx;
  }

  /** Per-peer receive chain: a clean path and a radio path (band-pass, light drive, hiss). */
  private chain(): Pick<Peer, "clean" | "radio" | "hiss" | "analyser"> {
    const ctx = this.audio();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    const clean = ctx.createGain();
    clean.gain.value = 0;
    clean.connect(this.out!);
    const radio = ctx.createGain();
    radio.gain.value = 0;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 380;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 2900;
    const drive = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) { const x = i / 127.5 - 1; curve[i] = Math.tanh(x * 2.2); }
    drive.curve = curve;
    const radioOut = ctx.createGain();
    radioOut.gain.value = 0.85;
    radio.connect(hp).connect(drive).connect(lp).connect(radioOut).connect(this.out!);
    const hiss = ctx.createGain();
    hiss.gain.value = 0;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 2200;
    bp.Q.value = 0.7;
    src.connect(bp).connect(hiss).connect(this.out!);
    src.start();
    return { clean, radio, hiss, analyser };
  }

  // ------------------------------------------------------------ peers

  /** Who we talk to, and on which channel, from the room. */
  private channelFor(me: PlayerInfo, p: PlayerInfo, players: PlayerInfo[]): VoiceChannel {
    const jetOf = (q: PlayerInfo) => q.crewOf ?? q.slot;
    if (jetOf(me) === jetOf(p)) return "crew";
    const bySlot = new Map(players.map((q) => [q.slot, q]));
    const root = (jet: number) => {
      let s = jet;
      for (let n = 0; n < 8; n++) {
        const q = bySlot.get(s);
        if (!q || q.formWith === null) break;
        s = q.formWith;
      }
      return s;
    };
    const a = jetOf(me), b = jetOf(p);
    const together = root(a) === root(b) && (bySlot.get(a)?.formWith !== null || bySlot.get(b)?.formWith !== null);
    return together ? "formation" : "radio";
  }

  private sync(): void {
    const room = this.net.room, me = this.net.meInfo;
    if (!room || !me || !this.enabled) { this.closeAll(); return; }
    if (this.announcedRoom !== room.code || !me.voice) {
      this.announcedRoom = room.code;
      if (!me.voice) this.net.voice(true);
    }
    const want = new Map<number, PlayerInfo>();
    for (const p of room.players) if (p.slot !== me.slot && p.voice) want.set(p.slot, p);
    for (const [slot, peer] of this.peers) if (!want.has(slot)) this.close(peer);
    for (const p of want.values()) {
      const peer = this.peers.get(p.slot) ?? this.open(p.slot);
      const ch = this.channelFor(me, p, room.players);
      if (peer.channel !== ch) {
        peer.channel = ch;
        void this.tuneSender(peer);
      }
    }
    this.emitStatus();
  }

  private async iceServers(): Promise<RTCIceServer[]> {
    if (this.ice && Date.now() - this.iceAt < 3600_000) return this.ice;
    try {
      const r = await fetch("/api/voice/ice", { credentials: "same-origin" });
      if (r.ok) {
        const j = (await r.json()) as { iceServers: RTCIceServer[] };
        this.ice = j.iceServers;
        this.iceAt = Date.now();
        return this.ice;
      }
    } catch { /* offline: fall through */ }
    return this.ice ?? [{ urls: ["stun:stun.l.google.com:19302"] }];
  }

  private open(slot: number): Peer {
    const pc = new RTCPeerConnection({ iceServers: this.ice ?? [], bundlePolicy: "max-bundle" });
    const peer: Peer = {
      slot, pc, polite: this.net.slot > slot, makingOffer: false, ignoreOffer: false, track: null, sender: null, channel: "radio",
      bitrate: 0, el: null, src: null, ...this.chain(), level: 0, keyed: false, failedAt: 0, pending: [],
    };
    this.peers.set(slot, peer);
    // fresh ICE servers (TURN credentials) as soon as we have them
    void this.iceServers().then((ice) => { if (this.peers.get(slot) === peer) pc.setConfiguration({ iceServers: ice, bundlePolicy: "max-bundle" }); });

    const micTrack = this.mic?.getAudioTracks()[0];
    if (micTrack) {
      // each peer gets its own copy of the mic, so the channel can be gated per peer
      peer.track = micTrack.clone();
      peer.track.enabled = false;
      peer.sender = pc.addTrack(peer.track, new MediaStream([peer.track]));
    } else pc.addTransceiver("audio", { direction: "recvonly" });

    pc.onnegotiationneeded = async () => {
      try {
        peer.makingOffer = true;
        await pc.setLocalDescription();
        if (pc.localDescription) this.send(slot, { type: pc.localDescription.type as "offer" | "answer", sdp: pc.localDescription.sdp });
      } catch { /* superseded */ } finally {
        peer.makingOffer = false;
      }
    };
    pc.onicecandidate = ({ candidate }) => {
      if (!candidate) return;
      this.send(slot, { candidate: candidate.candidate, sdpMid: candidate.sdpMid, sdpMLineIndex: candidate.sdpMLineIndex, usernameFragment: candidate.usernameFragment });
    };
    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === "failed") pc.restartIce();
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") peer.failedAt ||= performance.now();
      else if (pc.connectionState === "connected") { peer.failedAt = 0; void this.tuneSender(peer); }
      this.emitStatus();
    };
    pc.ontrack = ({ track, streams }) => {
      const stream = streams[0] ?? new MediaStream([track]);
      // Chrome only feeds remote WebRTC audio into Web Audio while a (muted) media element plays it
      const el = new Audio();
      el.muted = true;
      el.srcObject = stream;
      void el.play().catch(() => {});
      peer.el = el;
      peer.src?.disconnect();
      const src = this.audio().createMediaStreamSource(stream);
      src.connect(peer.clean);
      src.connect(peer.radio);
      src.connect(peer.analyser);
      peer.src = src;
    };
    return peer;
  }

  private close(peer: Peer): void {
    this.peers.delete(peer.slot);
    peer.pc.onnegotiationneeded = peer.pc.onicecandidate = peer.pc.ontrack = null;
    peer.pc.onconnectionstatechange = peer.pc.oniceconnectionstatechange = null;
    peer.pc.close();
    peer.track?.stop();
    peer.src?.disconnect();
    peer.clean.disconnect();
    peer.radio.disconnect();
    peer.hiss.disconnect();
    if (peer.el) { peer.el.srcObject = null; peer.el = null; }
  }

  private closeAll(): void {
    for (const p of [...this.peers.values()]) this.close(p);
    this.radioKeyed = false;
    this.tx = null;
  }

  private send(to: number, d: RtcData): void {
    this.net.rtc(to, d);
  }

  private async onRtc(from: number, d: RtcData): Promise<void> {
    if (!this.enabled) return;
    let peer = this.peers.get(from);
    if (!peer) {
      // their room info got here first: answer if they're in the room
      const p = this.net.room?.players.find((q) => q.slot === from);
      if (!p) return;
      peer = this.open(from);
    }
    const pc = peer.pc;
    try {
      if ("type" in d) {
        const collision = d.type === "offer" && (peer.makingOffer || pc.signalingState !== "stable");
        peer.ignoreOffer = !peer.polite && collision;
        if (peer.ignoreOffer) return;
        await pc.setRemoteDescription({ type: d.type, sdp: d.sdp });
        for (const c of peer.pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
        if (d.type === "offer") {
          await pc.setLocalDescription();
          if (pc.localDescription) this.send(from, { type: "answer", sdp: pc.localDescription.sdp });
        }
      } else {
        const c: RTCIceCandidateInit = { candidate: d.candidate, sdpMid: d.sdpMid, sdpMLineIndex: d.sdpMLineIndex, usernameFragment: d.usernameFragment ?? undefined };
        if (!pc.remoteDescription) { if (peer.pending.length < 40) peer.pending.push(c); return; }
        await pc.addIceCandidate(c).catch((e) => { if (!peer!.ignoreOffer) throw e; });
      }
    } catch { /* a stale or glare-lost description: the next negotiation fixes it */ }
  }

  /** Bitrate and priority for the channel (formation and crew get the most). */
  private async tuneSender(peer: Peer): Promise<void> {
    const s = peer.sender;
    if (!s || peer.pc.connectionState !== "connected") return;
    const want = BITRATE[peer.channel];
    if (peer.bitrate === want) return;
    try {
      const p = s.getParameters();
      if (!p.encodings?.length) p.encodings = [{}];
      p.encodings[0].maxBitrate = want;
      const prio: RTCPriorityType = peer.channel === "radio" ? "low" : "high";
      (p.encodings[0] as RTCRtpEncodingParameters & { priority?: RTCPriorityType; networkPriority?: RTCPriorityType }).priority = prio;
      (p.encodings[0] as RTCRtpEncodingParameters & { networkPriority?: RTCPriorityType }).networkPriority = prio;
      await s.setParameters(p);
      peer.bitrate = want;
    } catch { /* not supported: defaults are fine */ }
  }

  // ------------------------------------------------------------ per tick

  private level(a: AnalyserNode): number {
    a.getFloatTimeDomainData(_buf);
    let sum = 0;
    for (let i = 0; i < _buf.length; i++) sum += _buf[i] * _buf[i];
    return Math.min(1, Math.sqrt(sum / _buf.length) * 6);
  }

  private update(dt: number): void {
    if (!this.enabled) return;
    const s = this.settings;
    // transmit: radio key → everyone; intercom key or open intercom → crew; formation open mic
    const radio = this.hooks.held("radio");
    const intercom = s.intercom === "open" || this.hooks.held("intercom");
    if (radio !== this.radioKeyed) {
      this.radioKeyed = radio;
      this.net.ptt(radio);
      this.hooks.squelch(radio);
    }
    let tx: VoiceChannel | null = null;
    const now = performance.now();
    for (const p of [...this.peers.values()]) {
      const send = radio || (p.channel === "crew" && intercom) || (p.channel === "formation" && s.formationOpen);
      if (p.track && p.track.enabled !== send) p.track.enabled = send;
      if (send && this.micState === "ok") tx = radio ? "radio" : tx === "crew" || p.channel === "crew" ? "crew" : "formation";
      // receive mix
      const ctx = this.ctx!;
      const radioFx = p.channel === "radio" && s.radioFx;
      p.clean.gain.setTargetAtTime(radioFx ? 0 : p.channel === "crew" ? 1.15 : 1, ctx.currentTime, 0.04);
      p.radio.gain.setTargetAtTime(radioFx ? 1.3 : 0, ctx.currentTime, 0.04);
      const d = this.hooks.distanceTo(this.ownerOf(p.slot));
      const staticAmt = radioFx && p.keyed ? 0.012 + Math.min(0.05, Number.isFinite(d) ? d / 600000 : 0.02) : 0;
      p.hiss.gain.setTargetAtTime(staticAmt, ctx.currentTime, 0.05);
      p.level += (this.level(p.analyser) - p.level) * 0.5;
      // a connection that stays failed after an ICE restart is rebuilt from scratch
      if (p.failedAt && now - p.failedAt > 12000) {
        this.close(p);
        this.sync();
      }
    }
    if (this.micAnalyser) this.micLevel += (this.level(this.micAnalyser) - this.micLevel) * 0.5;
    this.tx = tx;
    this.statusAcc += dt;
    if (this.statusAcc >= 0.2) { this.statusAcc = 0; this.emitStatus(); }
  }

  private ownerOf(slot: number): number {
    const p = this.net.room?.players.find((q) => q.slot === slot);
    return p ? p.crewOf ?? p.slot : slot;
  }

  get status(): VoiceStatus {
    const room = this.net.room;
    const peers: VoicePeerStatus[] = [];
    for (const p of this.peers.values()) {
      const info = room?.players.find((q) => q.slot === p.slot);
      peers.push({
        slot: p.slot, name: info?.name ?? "", color: info?.color ?? 0xffffff, channel: p.channel, state: p.pc.connectionState,
        level: p.level, keyed: p.keyed,
      });
    }
    const order = { crew: 0, formation: 1, radio: 2 };
    peers.sort((a, b) => order[a.channel] - order[b.channel] || a.slot - b.slot);
    return { enabled: this.enabled, mic: this.micState, tx: this.tx, peers, level: this.micLevel };
  }

  private emitStatus(): void {
    this.events.emit("status", this.status);
  }
}
