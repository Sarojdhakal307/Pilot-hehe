import { describe, expect, it, beforeEach } from "vitest";
import { RoomManager, COUNTDOWN_MS, freshBudget, type Conn } from "../src/server/game/rooms";
import { serverCourse, loadServerTerrain } from "../src/server/game/terrain";
import { parseClientMsg, type ServerMsg, type RoomInfo, type StateTuple } from "../src/game/net/protocol";
import { iceServers, turnConfigured } from "../src/server/turn";
import { createHmac } from "node:crypto";

let now = 2_000_000;

function makeManager() {
  return new RoomManager({
    now: () => now,
    course: serverCourse,
    ground: () => loadServerTerrain(),
    saveRace: async () => {},
    bests: async () => new Map(),
  });
}

let nextId = 1;
function fakeConn(name: string) {
  const inbox: ServerMsg[] = [];
  const conn: Conn & { inbox: ServerMsg[]; closed: string | null } = {
    id: nextId++,
    user: { userId: `u-${name}-${nextId}`, name, color: 0xdc143c, guest: true, persistent: true },
    ping: 0,
    room: null,
    budget: freshBudget(now),
    inbox,
    closed: null,
    send(m) { inbox.push(m); },
    close(reason) { this.closed = reason; },
  };
  return conn;
}

const last = <T extends ServerMsg["t"]>(c: { inbox: ServerMsg[] }, t: T) =>
  [...c.inbox].reverse().find((m) => m.t === t) as Extract<ServerMsg, { t: T }> | undefined;
const roomOf = (c: { inbox: ServerMsg[] }): RoomInfo => last(c, "room")!.room;
const st = (x: number, flags = 0): StateTuple => [x, 3000, 0, 0, 0, 0, 1, 200, 0.7, flags];

function room(mode: "free" | "combat" | "dogfight" | "race", n: number) {
  const mgr = makeManager();
  const conns = Array.from({ length: n }, (_, i) => fakeConn(["Ama", "Bikash", "Chandra", "Dawa"][i]));
  for (const c of conns) mgr.connect(c);
  mgr.handle(conns[0], { t: "create", mode, course: "phewa", laps: 1, start: "pokhara-air", isPublic: false, difficulty: "pilot", teams: false, missiles: 4 });
  const code = roomOf(conns[0]).code;
  for (const c of conns.slice(1)) mgr.handle(c, { t: "join", code });
  return { mgr, conns };
}

describe("crews: shared jets", () => {
  beforeEach(() => { now = 2_000_000; });

  it("boards a back seat; the owner flies, the newcomer works the weapons", () => {
    const { mgr, conns: [a, b] } = room("free", 2);
    mgr.handle(b, { t: "board", owner: 0 });
    const info = roomOf(a);
    const owner = info.players.find((p) => p.slot === 0)!, back = info.players.find((p) => p.slot === 1)!;
    expect(back.crewOf).toBe(0);
    expect(owner.seat2).toBe(1);
    expect(owner.flyer).toBe(0);
    expect(owner.gunner).toBe(1);
    expect(last(b, "crew")).toMatchObject({ owner: 0, flyer: 0, gunner: 1 });
  });

  it("only accepts flight states from the jet's pilot", () => {
    const { mgr, conns: [a, b, c] } = room("free", 3);
    mgr.handle(b, { t: "board", owner: 0 });
    now += 50;
    mgr.handle(a, { t: "st", ts: now, d: st(100) });
    mgr.handle(b, { t: "st", ts: now, d: st(99999) }); // the back seat can't move the jet
    now += 50;
    mgr.tick();
    const snap = last(c, "snap")!;
    const jet0 = snap.p.find((e) => e[0] === 0)!;
    expect(jet0[2]).toBe(100);
    // back-seaters don't appear as jets of their own
    expect(snap.p.find((e) => e[0] === 1)).toBeUndefined();
  });

  it("taking the controls is a request the pilot must accept; the handoff carries the jet's state", () => {
    const { mgr, conns: [a, b] } = room("free", 2);
    mgr.handle(b, { t: "board", owner: 0 });
    now += 50;
    mgr.handle(a, { t: "st", ts: now, d: st(500) });
    // B asks for the stick
    mgr.handle(b, { t: "roles", flyer: 1, gunner: 0, hs: null });
    expect(last(a, "crewreq")).toMatchObject({ from: 1, flyer: 1, gunner: 0 });
    expect(roomOf(a).players.find((p) => p.slot === 0)!.flyer).toBe(0);
    // A accepts, handing over its exact state
    const hs: [number, number, number, number, number, number, number, number, number, number, number, number] = [510, 3000, 0, 0, 0, 0, 1, 0, 0, -200, 0.7, 0];
    mgr.handle(a, { t: "roles", flyer: 1, gunner: 0, hs });
    const crew = last(b, "crew")!;
    expect(crew).toMatchObject({ owner: 0, flyer: 1, gunner: 0 });
    expect(crew.hs).toEqual(hs);
    expect(roomOf(a).players.find((p) => p.slot === 0)!.flyer).toBe(1);
    // now B's states move the jet and A's don't
    now += 50;
    mgr.handle(b, { t: "st", ts: now, d: st(520) });
    mgr.handle(a, { t: "st", ts: now, d: st(-1) });
    now += 50;
    mgr.tick();
    expect(last(a, "snap")!.p.find((e) => e[0] === 0)![2]).toBe(520);
  });

  it("giving a role away applies at once", () => {
    const { mgr, conns: [a, b] } = room("free", 2);
    mgr.handle(b, { t: "board", owner: 0 });
    // B (weapons) hands the weapons to A: no request needed
    mgr.handle(b, { t: "roles", flyer: 0, gunner: 0, hs: null });
    expect(last(a, "crewreq")).toBeUndefined();
    expect(roomOf(a).players.find((p) => p.slot === 0)!.gunner).toBe(0);
  });

  it("leaving the back seat in free flight gives you a jet of your own alongside", () => {
    const { mgr, conns: [a, b] } = room("free", 2);
    mgr.handle(b, { t: "board", owner: 0 });
    now += 50;
    mgr.handle(a, { t: "st", ts: now, d: st(1000) });
    mgr.handle(b, { t: "unboard" });
    const crew = last(b, "crew")!;
    expect(crew).toMatchObject({ owner: 1, flyer: 1, gunner: 1 });
    expect(crew.hs).not.toBeNull();
    expect(crew.hs![0]).toBeCloseTo(1060, 0); // 60 m off the right wing
    expect(roomOf(a).players.find((p) => p.slot === 1)!.crewOf).toBeNull();
  });

  it("races are flown solo", () => {
    const { mgr, conns: [, b] } = room("race", 2);
    mgr.handle(b, { t: "board", owner: 0 });
    expect(last(b, "error")!.message).toMatch(/solo/i);
  });

  it("the pilot staying behind keeps the jet when the back-seater disconnects", () => {
    const { mgr, conns: [a, b] } = room("free", 2);
    mgr.handle(b, { t: "board", owner: 0 });
    mgr.handle(a, { t: "roles", flyer: 1, gunner: 1, hs: null }); // A hands B the stick (and keeps nothing)
    expect(roomOf(a).players.find((p) => p.slot === 0)!.flyer).toBe(1);
    mgr.disconnect(b);
    now += 31_000; // past any reconnect grace
    mgr.tick();
    const owner = roomOf(a).players.find((p) => p.slot === 0)!;
    expect(owner.seat2).toBeNull();
    expect(owner.flyer).toBe(0);
  });
});

describe("formation", () => {
  beforeEach(() => { now = 2_000_000; });

  it("assigns wing positions in join order and refuses loops", () => {
    const { mgr, conns: [a, b, c, d] } = room("free", 4);
    mgr.handle(b, { t: "form", leader: 0 });
    mgr.handle(c, { t: "form", leader: 0 });
    let info = roomOf(a);
    expect(info.players.find((p) => p.slot === 1)).toMatchObject({ formWith: 0, formPos: 1 });
    expect(info.players.find((p) => p.slot === 2)).toMatchObject({ formWith: 0, formPos: 2 });
    // the leader can't formate on its own wingman
    mgr.handle(a, { t: "form", leader: 1 });
    expect(last(a, "error")!.message).toMatch(/wing/i);
    // leaving renumbers the rest
    mgr.handle(b, { t: "form", leader: null });
    info = roomOf(a);
    expect(info.players.find((p) => p.slot === 2)).toMatchObject({ formWith: 0, formPos: 1 });
    mgr.handle(d, { t: "form", leader: 2 });
    expect(roomOf(a).players.find((p) => p.slot === 3)).toMatchObject({ formWith: 2, formPos: 1 });
  });

  it("only the pilot of a shared jet can formate", () => {
    const { mgr, conns: [a, b, c] } = room("free", 3);
    mgr.handle(b, { t: "board", owner: 0 });
    mgr.handle(b, { t: "form", leader: 2 }); // B is in the weapons seat
    expect(roomOf(a).players.find((p) => p.slot === 0)!.formWith).toBeNull();
    mgr.handle(a, { t: "form", leader: 2 });
    expect(roomOf(c).players.find((p) => p.slot === 0)!.formWith).toBe(2);
  });
});

describe("voice signalling", () => {
  beforeEach(() => { now = 2_000_000; });

  it("relays WebRTC messages only between players with voice on", () => {
    const { mgr, conns: [a, b, c] } = room("free", 3);
    mgr.handle(a, { t: "rtc", to: 1, d: { type: "offer", sdp: "v=0" } });
    expect(last(b, "rtc")).toBeUndefined();
    mgr.handle(a, { t: "voice", on: true });
    mgr.handle(b, { t: "voice", on: true });
    mgr.handle(a, { t: "rtc", to: 1, d: { type: "offer", sdp: "v=0" } });
    expect(last(b, "rtc")).toEqual({ t: "rtc", from: 0, d: { type: "offer", sdp: "v=0" } });
    expect(last(c, "rtc")).toBeUndefined();
    expect(roomOf(c).players.find((p) => p.slot === 0)!.voice).toBe(true);
    mgr.handle(a, { t: "ptt", on: true });
    expect(last(b, "ptt")).toEqual({ t: "ptt", slot: 0, on: true });
  });

  it("parses signalling strictly", () => {
    expect(parseClientMsg(JSON.stringify({ t: "rtc", to: 1, d: { type: "answer", sdp: "v=0" } }))).not.toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: "rtc", to: 1, d: { type: "pranswer", sdp: "v=0" } }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: "rtc", to: 99, d: { type: "offer", sdp: "v=0" } }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: "rtc", to: 1, d: { candidate: "candidate:1 1 udp 1 1.2.3.4 5 typ host", sdpMid: "0", sdpMLineIndex: 0, usernameFragment: null } }))).not.toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: "roles", flyer: 0, gunner: 1, hs: [1, 2, 3] }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: "form", leader: null }))).toEqual({ t: "form", leader: null });
    expect(parseClientMsg(JSON.stringify({ t: "fire", target: 101 }))).toEqual({ t: "fire", target: 101 });
    // a huge non-rtc message is refused
    expect(parseClientMsg(JSON.stringify({ t: "chat", text: "x".repeat(5000) }))).toBeNull();
  });

  it("issues time-limited TURN credentials (coturn use-auth-secret)", () => {
    const env = { ...process.env };
    process.env.TURN_SECRET = "s3cret";
    process.env.TURN_URLS = "turn:turn.example.com:3478?transport=udp,turn:turn.example.com:3478?transport=tcp";
    delete process.env.STUN_URLS;
    try {
      expect(turnConfigured()).toBe(true);
      const list = iceServers("user-1", 1_000_000_000);
      const turn = list.find((s) => s.username)!;
      expect(turn.username).toBe(`${1_000_000 + 12 * 3600}:user-1`);
      expect(turn.credential).toBe(createHmac("sha1", "s3cret").update(turn.username!).digest("base64"));
      expect(list[0].urls[0]).toBe("stun:turn.example.com:3478");
    } finally {
      process.env = env;
    }
  });
});

describe("battle rooms", () => {
  beforeEach(() => { now = 2_000_000; });

  it("counts down into a battle and reports results with crews", () => {
    const { mgr, conns: [a, b, c] } = room("dogfight", 3);
    mgr.handle(b, { t: "board", owner: 0 });
    mgr.handle(b, { t: "ready", ready: true });
    mgr.handle(c, { t: "ready", ready: true });
    mgr.handle(a, { t: "start" });
    expect(roomOf(a).phase).toBe("countdown");
    // seats are fixed once the battle is on
    mgr.handle(b, { t: "unboard" });
    expect(last(b, "error")!.message).toMatch(/between battles/i);
    now += COUNTDOWN_MS;
    mgr.tick();
    expect(roomOf(a).phase).toBe("battle");
    // the weapons officer (B) can lock; the pilot (A) can't fire the weapons
    mgr.handle(a, { t: "flare" });
    expect(last(c, "flare")).toEqual({ t: "flare", jet: 0 });
    now += 1000;
    mgr.tick();
    expect(last(c, "bstat")!.board.map((r) => r.slot).sort()).toEqual([0, 1, 2]);
    expect(last(c, "bstat")!.board.find((r) => r.slot === 1)!.jet).toBe(0);
  });
  it("team dogfights: balanced teams, switching in the lobby, crews fly for their pilot's team", () => {
    const { mgr, conns: [a, b, c, d] } = room("dogfight", 4);
    expect(roomOf(a).teams).toBe(false);
    expect(roomOf(a).players.every((p) => p.team === -1)).toBe(true);
    mgr.handle(a, { t: "config", course: "phewa", laps: 1, start: "lukla", isPublic: false, difficulty: "pilot", teams: true, missiles: 4 });
    const r = roomOf(a);
    expect(r.teams).toBe(true);
    expect(r.start).toBe("lukla");
    expect(r.players.filter((p) => p.team === 0)).toHaveLength(2);
    expect(r.players.filter((p) => p.team === 1)).toHaveLength(2);
    // switch team
    const bTeam = roomOf(b).players.find((p) => p.slot === 1)!.team;
    mgr.handle(b, { t: "team", team: 1 - bTeam });
    expect(roomOf(b).players.find((p) => p.slot === 1)!.team).toBe(1 - bTeam);
    // a crew member shows their pilot's team and can't switch alone
    mgr.handle(d, { t: "board", owner: 2 });
    const r2 = roomOf(d);
    expect(r2.players.find((p) => p.slot === 3)!.team).toBe(r2.players.find((p) => p.slot === 2)!.team);
    mgr.handle(d, { t: "team", team: 0 });
    expect(last(d, "error")!.message).toMatch(/pilot's team/i);
    // the battle reports team scores
    for (const x of [b, c, d]) mgr.handle(x, { t: "ready", ready: true });
    mgr.handle(a, { t: "start" });
    now += COUNTDOWN_MS + 1000;
    mgr.tick();
    expect(last(a, "bstat")!.teamKills).toEqual([0, 0]);
  });

  it("Strike rooms carry the difficulty; a solo host can start alone", () => {
    const mgr = makeManager();
    const a = fakeConn("Ama");
    mgr.connect(a);
    mgr.handle(a, { t: "create", mode: "combat", course: "phewa", laps: 1, start: "everest-air", isPublic: false, difficulty: "ace", teams: false, missiles: 4 });
    expect(roomOf(a).difficulty).toBe("ace");
    mgr.handle(a, { t: "start" });
    expect(roomOf(a).phase).toBe("countdown");
    // older clients without the new fields still parse, with defaults
    expect(parseClientMsg(JSON.stringify({ t: "config", course: "phewa", laps: 1, start: "kathmandu", isPublic: true })))
      .toMatchObject({ difficulty: "pilot", teams: false, missiles: 4 });
    expect(parseClientMsg(JSON.stringify({ t: "create", mode: "combat", course: "phewa", laps: 1, start: "kathmandu", isPublic: true, difficulty: "godlike" }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: "team", team: 2 }))).toBeNull();
  });
});

describe("hangar: aircraft and paint", () => {
  beforeEach(() => { now = 2_000_000; });

  it("shows each player's aircraft and paint to the room (the fighter in grey until chosen)", () => {
    const { mgr, conns: [a, b] } = room("dogfight", 2);
    expect(roomOf(b).players.find((p) => p.slot === 0)!.aircraft).toBe("fighter");
    mgr.handle(a, { t: "plane", aircraft: "stealth", skin: "tiger" });
    const me = roomOf(b).players.find((p) => p.slot === 0)!;
    expect(me.aircraft).toBe("stealth");
    expect(me.skin).toBe("tiger");
    expect(me.mod).toBeUndefined();
    mgr.handle(a, { t: "plane", aircraft: "fighter", skin: "neon", mod: { c1: 0xff00ff, glow: 2 } });
    const again = roomOf(b).players.find((p) => p.slot === 0)!;
    expect(again.skin).toBe("neon");
    expect(again.mod).toEqual({ c1: 0xff00ff, glow: 2 });
  });

  it("lets the host set the missile load in the lobby", () => {
    const { mgr, conns: [a, b] } = room("dogfight", 2);
    expect(roomOf(a).missiles).toBe(4);
    mgr.handle(a, { t: "config", course: "phewa", laps: 1, start: "lukla", isPublic: false, difficulty: "pilot", teams: false, missiles: 12 });
    expect(roomOf(b).missiles).toBe(12);
  });

  it("parses plane and missile options strictly", () => {
    expect(parseClientMsg(JSON.stringify({ t: "plane", aircraft: "stealth", skin: "gold" }))).toEqual({ t: "plane", aircraft: "stealth", skin: "gold" });
    expect(parseClientMsg(JSON.stringify({ t: "plane", aircraft: "f22", skin: "gold" }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: "plane", aircraft: "light", skin: "rainbow" }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: "plane", aircraft: "light", skin: "dragon", mod: { metal: 9, c2: "red", hack: 1 } })))
      .toEqual({ t: "plane", aircraft: "light", skin: "dragon", mod: { metal: 1 } });
    expect(parseClientMsg(JSON.stringify({ t: "plane", aircraft: "light", skin: "dragon", mod: { junk: 1 } })))
      .toEqual({ t: "plane", aircraft: "light", skin: "dragon" });
    const base = { t: "create", mode: "dogfight", course: "phewa", laps: 1, start: "lukla", isPublic: true };
    expect((parseClientMsg(JSON.stringify(base)) as { missiles: number }).missiles).toBe(4);
    expect(parseClientMsg(JSON.stringify({ ...base, missiles: 3 }))).toBeNull();
    expect((parseClientMsg(JSON.stringify({ ...base, missiles: 0 })) as { missiles: number }).missiles).toBe(0);
  });
});
