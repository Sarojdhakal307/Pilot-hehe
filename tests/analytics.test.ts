import { afterEach, describe, expect, it } from "vitest";
import { LIMITS, cleanProps, parseBatch } from "../src/game/analytics/events";
import { browserName, deviceClass, privacySignal } from "../src/game/analytics/client";
import { rollupCutoff } from "../src/server/analytics";
import { isAdmin, isAdminPath } from "../src/server/admin";

const V = "a1b2c3d4e5f60718", S = "0f1e2d3c4b5a6978";

describe("analytics batches", () => {
  it("keeps known events and listed props only", () => {
    const b = parseBatch({ v: V, s: S, d: "phone", e: [
      ["mode", 1200, { mode: "race", extra: "x", x: 1 }],
      ["unknown_event", 0, {}],
      ["setting", 5, { key: "quality", value: "ultra" }],
      ["load", -50, { ms: "fast" }],
    ] });
    expect(b?.device).toBe("phone");
    expect(b?.events).toEqual([
      { name: "mode", ageMs: 1200, props: { mode: "race" } },
      { name: "setting", ageMs: 5, props: { key: "quality" } },
      { name: "load", ageMs: 0, props: {} },
    ]);
  });
  it("rejects malformed batches and bad ids", () => {
    expect(parseBatch(null)).toBeNull();
    expect(parseBatch({ v: "x", s: S, e: [] })).toBeNull();
    expect(parseBatch({ v: V, s: "<script>", e: [] })).toBeNull();
    expect(parseBatch({ v: V, s: S, e: "no" })).toBeNull();
  });
  it("caps event count, age and string length", () => {
    const many = Array.from({ length: 200 }, () => ["funnel", 1e12, { step: "menu" }]);
    const b = parseBatch({ v: V, s: S, d: "weird", e: many })!;
    expect(b.events).toHaveLength(LIMITS.maxEvents);
    expect(b.events[0].ageMs).toBe(LIMITS.maxAgeMs);
    expect(b.device).toBe("desktop");
    expect((cleanProps("feature", { f: "x".repeat(500) }).f as string).length).toBe(LIMITS.maxString);
    expect((cleanProps("error", { kind: "js", msg: "y".repeat(500) }).msg as string).length).toBe(LIMITS.maxErrorString);
  });
});

describe("analytics client helpers", () => {
  it("respects Do Not Track and Global Privacy Control", () => {
    expect(privacySignal({ doNotTrack: "1" })).toBe(true);
    expect(privacySignal({ globalPrivacyControl: true })).toBe(true);
    expect(privacySignal({ doNotTrack: "0" })).toBe(false);
    expect(privacySignal(undefined)).toBe(false);
  });
  it("classifies devices and browsers", () => {
    expect(deviceClass("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Mobile Safari", true, 390)).toBe("phone");
    expect(deviceClass("Mozilla/5.0 (iPad; CPU OS 17_0)", true, 820)).toBe("tablet");
    expect(deviceClass("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130", false, 1080)).toBe("desktop");
    expect(browserName("Mozilla/5.0 (Windows NT 10.0) AppleWebKit Chrome/130 Safari/537 Edg/130")).toBe("edge");
    expect(browserName("Mozilla/5.0 Firefox/131.0")).toBe("firefox");
  });
});

describe("rollup and admin", () => {
  afterEach(() => { delete process.env.ADMIN_EMAILS; });
  it("rolls up whole days older than 30 days", () => {
    expect(rollupCutoff(new Date("2026-12-26T15:30:00Z")).toISOString()).toBe("2026-11-26T00:00:00.000Z");
  });
  it("admins are registered accounts listed in ADMIN_EMAILS", () => {
    process.env.ADMIN_EMAILS = " Boss@Example.com , other@example.com";
    const u = { id: "1", name: "a", email: "boss@example.com", guest: false, color: 0 };
    expect(isAdmin(u)).toBe(true);
    expect(isAdmin({ ...u, guest: true })).toBe(false);
    expect(isAdmin({ ...u, email: "nobody@example.com" })).toBe(false);
    expect(isAdmin({ ...u, email: null })).toBe(false);
    expect(isAdmin(null)).toBe(false);
    delete process.env.ADMIN_EMAILS;
    expect(isAdmin(u)).toBe(false);
  });
  it("gates every admin path", () => {
    for (const p of ["/admin", "/admin/", "/admin/x", "/api/admin", "/api/admin/overview"]) expect(isAdminPath(p)).toBe(true);
    for (const p of ["/", "/administrator", "/api/adminx", "/play"]) expect(isAdminPath(p)).toBe(false);
  });
});
