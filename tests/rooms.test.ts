import { describe, expect, it, beforeEach } from "vitest";
import { parseClientMsg } from "../src/game/net/protocol";
import { RoomManager, COUNTDOWN_MS, freshBudget, type Conn } from "../src/server/game/rooms";
import { serverCourse } from "../src/server/game/terrain";
import { gateIndexFor, type BuiltCourse } from "../src/game/race/courses";
import type { ServerMsg, StateTuple, RoomInfo } from "../src/game/net/protocol";

let now = 1_000_000;
let saved: Array<{ course: string; rows: unknown[] }> = [];

function makeManager() {
  saved = [];
  return new RoomManager({
    now: () => now,
    course: serverCourse,
    saveRace: async (course, _laps, _code, _at, rows) => { saved.push({ course, rows }); },
    bests: async () => new Map(),
  });
}

let nextId = 1;
function fakeConn(name: string, persistent = true) {
  const inbox: ServerMsg[] = [];
  const conn: Conn & { inbox: ServerMsg[]; closed: string | null } = {
    id: nextId++,
    user: { userId: `u-${name}`, name, color: 0xdc143c, guest: true, persistent },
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

/** Points along the racing line, 12.5 m apart (250 m/s at 20 Hz). */
function flightPath(c: BuiltCourse, slotOffset = 0): Array<[number, number, number]> {
  const way: Array<[number, number, number]> = [[c.start.x + slotOffset, c.start.y, c.start.z]];
  for (let k = 0; k < c.total; k++) {
    const g = c.gates[gateIndexFor(c, k)];
    way.push([g.x - g.nx * 120, g.y, g.z - g.nz * 120], [g.x + g.nx * 120, g.y, g.z + g.nz * 120]);
  }
  const out: Array<[number, number, number]> = [];
  for (let i = 1; i < way.length; i++) {
    const [ax, ay, az] = way[i - 1], [bx, by, bz] = way[i];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay, bz - az) / 12.5));
    for (let j = 0; j < n; j++) out.push([ax + (bx - ax) * (j / n), ay + (by - ay) * (j / n), az + (bz - az) * (j / n)]);
  }
  out.push(way[way.length - 1]);
  return out;
}
const tuple = (p: [number, number, number], flags = 0): StateTuple => [p[0], p[1], p[2], 0, 0, 0, 1, 250, 0.9, flags];

describe("room lifecycle", () => {
  let mgr: RoomManager;
  beforeEach(() => { now = 1_000_000; mgr = makeManager(); });

  it("creates, joins, readies, races and finishes", async () => {
    const a = fakeConn("Ama"), b = fakeConn("Bikash");
    mgr.connect(a); mgr.connect(b);
    expect(last(a, "welcome")!.you.name).toBe("Ama");
    mgr.handle(a, { t: "create", mode: "race", course: "phewa", laps: 1, start: "pokhara-air", isPublic: true, difficulty: "pilot", teams: false, missiles: 4 });
    const code = roomOf(a).code;
    expect(code).toMatch(/^[A-HJ-NP-Z]{4}$/);
    mgr.handle(b, { t: "join", code });
    const info = roomOf(b);
    expect(info.players.map((p) => p.name)).toEqual(["Ama", "Bikash"]);
    expect(new Set(info.players.map((p) => p.color)).size).toBe(2); // distinct liveries
    expect(info.players[0].host).toBe(true);

    // host can't start until everyone is ready; guests can't start at all
    mgr.handle(a, { t: "start" });
    expect(last(a, "error")!.message).toMatch(/ready/i);
    mgr.handle(b, { t: "start" });
    expect(last(b, "error")!.message).toMatch(/host/i);
    mgr.handle(b, { t: "ready", ready: true });
    mgr.handle(a, { t: "start" });
    let r = roomOf(a);
    expect(r.phase).toBe("countdown");
    expect(r.startAt).toBe(now + COUNTDOWN_MS);

    now += COUNTDOWN_MS;
    mgr.tick();
    expect(roomOf(a).phase).toBe("racing");

    const course = serverCourse("phewa", 1);
    const pa = flightPath(course), pb = flightPath(course, 30);
    // A flies the whole course; B flies a little slower (every other tick) and stops halfway
    let gatesSeen = 0;
    for (let i = 0; i < pa.length; i++) {
      now += 50;
      mgr.handle(a, { t: "st", ts: now, d: tuple(pa[i]) });
      if (i < pb.length / 2) mgr.handle(b, { t: "st", ts: now, d: tuple(pb[i]) });
      if (i % 20 === 0) mgr.tick();
    }
    gatesSeen = b.inbox.filter((m) => m.t === "gate" && m.slot === 0).length;
    expect(gatesSeen).toBe(course.total);
    const fin = last(b, "fin")!;
    expect(fin.place).toBe(1);
    expect(fin.timeMs).toBeGreaterThan(0);
    // the race ends after the grace period with B unfinished
    now += 46_000;
    mgr.tick();
    await new Promise((res) => setTimeout(res, 0));
    const results = last(a, "results")!;
    expect(results.results.map((x) => x.name)).toEqual(["Ama", "Bikash"]);
    expect(results.results[0].timeMs).toBe(fin.timeMs);
    expect(results.results[1].timeMs).toBeNull();
    expect(results.results[1].gates).toBeGreaterThan(0);
    expect(roomOf(a).phase).toBe("results");
    expect(saved).toHaveLength(1);

    mgr.handle(a, { t: "rematch" });
    r = roomOf(b);
    expect(r.phase).toBe("lobby");
    expect(r.players.every((p) => !p.ready)).toBe(true);
  });

  it("gives no gate credit for teleports", () => {
    const a = fakeConn("Solo");
    mgr.connect(a);
    mgr.handle(a, { t: "create", mode: "race", course: "valley", laps: 1, start: "kathmandu", isPublic: false, difficulty: "pilot", teams: false, missiles: 4 });
    mgr.handle(a, { t: "start" });
    now += COUNTDOWN_MS;
    mgr.tick();
    const c = serverCourse("valley", 1);
    const g = c.gates[0];
    mgr.handle(a, { t: "st", ts: now, d: tuple([c.start.x, c.start.y, c.start.z]) });
    now += 50;
    // 1.6 km in 50 ms: impossible
    mgr.handle(a, { t: "st", ts: now, d: tuple([g.x + g.nx * 20, g.y, g.z + g.nz * 20]) });
    expect(a.inbox.some((m) => m.t === "gate")).toBe(false);
  });

  it("migrates the host and late joiners spectate", () => {
    const a = fakeConn("A1"), b = fakeConn("B2"), c = fakeConn("C3");
    for (const x of [a, b, c]) mgr.connect(x);
    mgr.handle(a, { t: "create", mode: "race", course: "phewa", laps: 1, start: "pokhara-air", isPublic: true, difficulty: "pilot", teams: false, missiles: 4 });
    const code = roomOf(a).code;
    mgr.handle(b, { t: "join", code });
    mgr.handle(b, { t: "ready", ready: true });
    mgr.handle(a, { t: "start" });
    mgr.handle(c, { t: "join", code });
    expect(roomOf(c).players.find((p) => p.name === "C3")!.spectating).toBe(true);
    mgr.disconnect(a);
    const info = roomOf(b);
    expect(info.players.find((p) => p.host)!.name).toBe("B2");
  });

  it("one connection per user: a second tab takes over", () => {
    const a = fakeConn("Twin"), a2 = { ...fakeConn("Twin"), user: { ...fakeConn("Twin").user } };
    mgr.connect(a);
    mgr.connect(a2);
    expect(a.closed).toBe("replaced");
    expect(last(a, "left")).toBeDefined();
  });

  it("rate-limits states and chat", () => {
    const a = fakeConn("Spam");
    mgr.connect(a);
    mgr.handle(a, { t: "create", mode: "free", course: "phewa", laps: 1, start: "pokhara-air", isPublic: false, difficulty: "pilot", teams: false, missiles: 4 });
    for (let i = 0; i < 10; i++) mgr.handle(a, { t: "chat", text: `hi ${i}` });
    expect(a.inbox.filter((m) => m.t === "chat")).toHaveLength(4);
    expect(last(a, "error")!.message).toMatch(/too fast/);
  });

  it("quick match fills existing public rooms first", () => {
    const a = fakeConn("Q1"), b = fakeConn("Q2");
    mgr.connect(a); mgr.connect(b);
    mgr.handle(a, { t: "quick", mode: "race" });
    mgr.handle(b, { t: "quick", mode: "race" });
    expect(roomOf(a).code).toBe(roomOf(b).code);
    expect(mgr.rooms.size).toBe(1);
    mgr.handle(a, { t: "join", code: "ZZZZ" });
    expect(last(a, "error")!.message).toMatch(/No room/);
  });

  it("broadcasts snapshots and closes empty rooms", () => {
    const a = fakeConn("S1"), b = fakeConn("S2");
    mgr.connect(a); mgr.connect(b);
    mgr.handle(a, { t: "create", mode: "free", course: "phewa", laps: 1, start: "pokhara-air", isPublic: true, difficulty: "pilot", teams: false, missiles: 4 });
    mgr.handle(b, { t: "join", code: roomOf(a).code });
    mgr.handle(a, { t: "st", ts: now, d: tuple([100, 2000, 100]) });
    now += 50;
    mgr.tick();
    const snap = last(b, "snap")!;
    expect(snap.p).toHaveLength(1);
    expect(snap.p[0][0]).toBe(0);
    expect(snap.p[0][2]).toBe(100);
    mgr.handle(a, { t: "leave" });
    mgr.handle(b, { t: "leave" });
    mgr.tick();
    expect(mgr.rooms.size).toBe(0);
  });
});

describe("broadcasts", () => {
  it("serialise once and send the same frame to every socket that takes raw frames", () => {
    const mgr = makeManager();
    const raw: string[][] = [[], [], []];
    const conns = raw.map((box, i) => Object.assign(fakeConn(`R${i}`), { sendRaw(s: string) { box.push(s); } }));
    const plain = fakeConn("Plain");
    for (const c of [...conns, plain]) mgr.connect(c);
    mgr.handle(conns[0], { t: "create", mode: "free", course: "phewa", laps: 1, start: "lukla", isPublic: false, difficulty: "pilot", teams: false, missiles: 4 });
    const code = roomOf(conns[0]).code;
    for (const c of [...conns.slice(1), plain]) mgr.handle(c, { t: "join", code });
    for (const b of raw) b.length = 0;
    mgr.handle(conns[1], { t: "chat", text: "hello" });
    // every raw socket got the identical string, and it decodes to what plain sockets receive
    expect(raw.map((b) => b.length)).toEqual([1, 1, 1]);
    expect(new Set(raw.map((b) => b[0])).size).toBe(1);
    expect(JSON.parse(raw[0][0])).toEqual(last(plain, "chat"));
    expect(last(plain, "chat")!.text).toBe("hello");
  });
});

describe("verified progress", () => {
  it("credits refereed race XP to signed-in racers and updates their shown level", async () => {
    now = 1_000_000;
    const credited: Array<{ rows: Array<{ userId: string }>; racers: number }> = [];
    const mgr = new RoomManager({
      now: () => now, course: serverCourse, saveRace: async () => {}, bests: async () => new Map(),
      creditRace: async (rows, racers) => { credited.push({ rows, racers }); return new Map(rows.map((r) => [r.userId, 5000])); },
    });
    const a = fakeConn("Ama"), anon = fakeConn("Anon", false);
    mgr.connect(a); mgr.connect(anon);
    mgr.handle(a, { t: "create", mode: "race", course: "phewa", laps: 1, start: "pokhara-air", isPublic: false, difficulty: "pilot", teams: false, missiles: 4 });
    mgr.handle(anon, { t: "join", code: roomOf(a).code });
    mgr.handle(anon, { t: "ready", ready: true });
    mgr.handle(a, { t: "start" });
    now += COUNTDOWN_MS;
    mgr.tick();
    const course = serverCourse("phewa", 1);
    for (const p of flightPath(course)) { now += 50; mgr.handle(a, { t: "st", ts: now, d: tuple(p) }); }
    now += 46_000;
    mgr.tick();
    await new Promise((res) => setTimeout(res, 0));
    await new Promise((res) => setTimeout(res, 0));
    expect(credited).toHaveLength(1);
    expect(credited[0].rows.map((r) => r.userId)).toEqual(["u-Ama"]); // only persistent pilots
    expect(credited[0].racers).toBe(2); // but everyone who raced counts for the place bonus
    expect(roomOf(a).players.find((p) => p.name === "Ama")!.level).toBeGreaterThan(1);
  });

  it("shows earned paints only when the verified level has earned them", () => {
    now = 1_000_000;
    const mgr = makeManager();
    const low = fakeConn("Low"), high = fakeConn("High");
    high.user.level = 30;
    high.user.title = "summit-hunter";
    low.user.title = "summit-hunter"; // not earned at level 0
    mgr.connect(low); mgr.connect(high);
    mgr.handle(low, { t: "create", mode: "free", course: "phewa", laps: 1, start: "kathmandu", isPublic: false, difficulty: "pilot", teams: false, missiles: 4 });
    mgr.handle(high, { t: "join", code: roomOf(low).code });
    mgr.handle(low, { t: "plane", aircraft: "fighter", skin: "summit" });
    mgr.handle(high, { t: "plane", aircraft: "fighter", skin: "summit" });
    expect(last(low, "error")!.message).toMatch(/earned paints/i);
    const info = roomOf(high);
    const byName = (n: string) => info.players.find((p) => p.name === n)!;
    expect(byName("Low").skin).toBe("himal");
    expect(byName("High").skin).toBe("summit");
    expect(byName("High").title).toBe("summit-hunter");
    expect(byName("Low").title).toBeUndefined();
  });
});

describe("rooms on the two maps", () => {
  let mgr: RoomManager;
  beforeEach(() => { now = 1_000_000; mgr = makeManager(); });
  const opts = { course: "phewa", laps: 1, start: "kathmandu", isPublic: true, difficulty: "pilot", teams: false, missiles: 4 } as const;
  const far: StateTuple = [410_000, 5000, 0, 0, 0, 0, 1, 250, 0.9, 0];

  it("keeps lists, quick match and joining apart", () => {
    const a = fakeConn("Ama"), b = fakeConn("Bikash"), c = fakeConn("Chandra"), old = fakeConn("Old");
    for (const x of [a, b, c, old]) mgr.connect(x);
    mgr.handle(a, { t: "create", mode: "free", world: "real", ...opts });
    const code = roomOf(a).code;
    expect(roomOf(a).world).toBe("real");
    mgr.handle(b, { t: "list", world: "real" });
    expect(last(b, "list")!.rooms.map((r) => r.code)).toEqual([code]);
    mgr.handle(old, { t: "list" });
    expect(last(old, "list")!.rooms).toEqual([]);
    // the classic page is sent to the other map; a page from before the two maps gets a message
    mgr.handle(c, { t: "join", code, world: "classic" });
    expect(last(c, "world")).toEqual({ t: "world", code, world: "real" });
    mgr.handle(old, { t: "join", code });
    expect(last(old, "error")!.message).toMatch(/other map/);
    expect(c.room ?? old.room).toBeNull();
    mgr.handle(c, { t: "quick", mode: "free", world: "classic" });
    expect(roomOf(c).world).toBe("classic");
    mgr.handle(b, { t: "quick", mode: "free", world: "real" });
    expect(roomOf(b).code).toBe(code);
  });

  it("lets the mountain plane fly in the real world only", () => {
    for (const [world, seen] of [["real", "stol"], ["classic", "fighter"]] as const) {
      const a = fakeConn(`Plane-${world}`);
      mgr.connect(a);
      mgr.handle(a, parseClientMsg(JSON.stringify({ t: "plane", aircraft: "stol", skin: "himal" }))!);
      mgr.handle(a, { t: "create", mode: "free", world, ...opts });
      expect(roomOf(a).players[0].aircraft).toBe(seen);
    }
    expect(parseClientMsg(JSON.stringify({ t: "plane", aircraft: "constructor", skin: "himal" }))).toBeNull();
  });

  it("only offers free flight in the real world", () => {
    const a = fakeConn("Ama");
    mgr.connect(a);
    for (const mode of ["race", "combat", "dogfight"] as const) {
      mgr.handle(a, { t: "create", mode, world: "real", ...opts });
      mgr.handle(a, { t: "quick", mode, world: "real" });
    }
    expect(a.room).toBeNull();
    expect(last(a, "error")!.message).toMatch(/classic world/);
  });

  it("starts at the real world's own airports there, and never on the classic map", () => {
    for (const [world, start] of [["real", "pokhara"], ["classic", "kathmandu"]] as const) {
      const a = fakeConn(`Start-${world}`);
      mgr.connect(a);
      mgr.handle(a, parseClientMsg(JSON.stringify({ t: "create", mode: "free", world, ...opts, start: "pokhara" }))!);
      expect(roomOf(a).start).toBe(start);
      mgr.handle(a, parseClientMsg(JSON.stringify({ t: "config", ...opts, start: "jomsom" }))!);
      expect(roomOf(a).start).toBe(world === "real" ? "jomsom" : "kathmandu");
    }
    expect(parseClientMsg(JSON.stringify({ t: "create", mode: "free", world: "real", ...opts, start: "delhi" }))).toBeNull();
  });

  it("accepts the real world's far corners, and not on the classic map", () => {
    for (const [world, seen] of [["real", 1], ["classic", 0]] as const) {
      const a = fakeConn(`Pilot-${world}`);
      mgr.connect(a);
      mgr.handle(a, { t: "create", mode: "free", world, ...opts });
      now += 50;
      mgr.handle(a, { t: "st", ts: now, d: far });
      mgr.tick();
      expect(last(a, "snap")?.p.length ?? 0).toBe(seen);
    }
  });
});
