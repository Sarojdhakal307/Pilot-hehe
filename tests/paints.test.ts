import { describe, expect, it } from "vitest";
import {
  SKIN_IDS, SKINS, COLLECTIONS, ENEMY_PAINTS, skinDef, sanitizeMod, applyMod, paintKey, randomMod, MOD_LIMITS,
} from "../src/game/aircraft/paints";

describe("paint registry", () => {
  it("has 27 unique paints, the original nine first and in order", () => {
    expect(SKIN_IDS.length).toBe(27);
    expect(new Set(SKIN_IDS).size).toBe(27);
    expect(SKIN_IDS.slice(0, 9)).toEqual(["himal", "nepal", "woodland", "snow", "desert", "midnight", "tiger", "pixel", "gold"]);
  });
  it("describes every paint fully and files it in exactly one collection", () => {
    const counts: Record<string, number> = {};
    for (const id of SKIN_IDS) counts[SKINS[id].collection ?? "?"] = (counts[SKINS[id].collection ?? "?"] ?? 0) + 1;
    expect(counts).toEqual(Object.fromEntries(COLLECTIONS.map(([c]) => [c, { classic: 9, military: 6, premium: 6, signature: 3, reward: 3 }[c]])));
    for (const id of SKIN_IDS) {
      const d = SKINS[id];
      expect(d.id).toBe(id);
      expect(d.name.length).toBeGreaterThan(0);
      expect(d.description?.length).toBeGreaterThan(0);
      expect(d.finish).toBeTruthy();
      expect(d.colors).toHaveLength(3);
      for (const c of d.colors) expect(c >= 0 && c <= 0xffffff).toBe(true);
      expect(d.metalness >= 0 && d.metalness <= 1).toBe(true);
      expect(d.roughness > 0 && d.roughness <= 1).toBe(true);
    }
  });
  it("keeps enemy paints out of the player list", () => {
    const names = SKIN_IDS.map((id) => SKINS[id].name);
    for (const p of Object.values(ENEMY_PAINTS)) {
      expect(names).not.toContain(p.name);
      expect(Object.values(SKINS)).not.toContain(p);
    }
  });
  it("falls back to the default paint for unknown ids", () => {
    expect(skinDef("rainbow").id).toBe("himal");
    expect(skinDef(undefined).id).toBe("himal");
    expect(skinDef("dragon").id).toBe("dragon");
  });
});

describe("paint overrides", () => {
  it("clamps numbers, keeps valid colours and drops junk", () => {
    const m = sanitizeMod({ c1: 0xff0000, c2: -1, c3: 1.5, scale: 9, metal: -3, rough: 0, glow: "x", wear: NaN, evil: 1 });
    expect(m).toEqual({ c1: 0xff0000, scale: MOD_LIMITS.scale[1], metal: 0, rough: MOD_LIMITS.rough[0] });
  });
  it("returns nothing for empty or non-object input", () => {
    expect(sanitizeMod({})).toBeUndefined();
    expect(sanitizeMod(null)).toBeUndefined();
    expect(sanitizeMod("gold")).toBeUndefined();
    expect(sanitizeMod({ c1: "#ff0000" })).toBeUndefined();
  });
  it("applies on top of the curated paint without touching the registry", () => {
    const before = JSON.stringify(SKINS.chrome);
    const s = applyMod(SKINS.chrome, { c1: 0x112233, metal: 0.2 });
    expect(s.colors[0]).toBe(0x112233);
    expect(s.colors[1]).toBe(SKINS.chrome.colors[1]);
    expect(s.metalness).toBe(0.2);
    expect(JSON.stringify(SKINS.chrome)).toBe(before);
    expect(applyMod(SKINS.chrome, undefined)).toBe(SKINS.chrome);
  });
  it("only changes glow on paints that glow", () => {
    expect(applyMod(SKINS.himal, { glow: 2 }).glow).toBeUndefined();
    expect(applyMod(SKINS.neon, { glow: 0.5 }).glow).toEqual([SKINS.neon.glow![0], 0.5]);
  });
  it("gives a stable key regardless of field order", () => {
    expect(paintKey("gold", undefined)).toBe("gold");
    expect(paintKey("gold", { metal: 0.5, c1: 1 })).toBe(paintKey("gold", { c1: 1, metal: 0.5 }));
    expect(paintKey("gold", { metal: 0.5 })).not.toBe(paintKey("gold", { metal: 0.6 }));
  });
  it("randomises to overrides that survive validation unchanged", () => {
    let x = 0.1;
    const rnd = () => (x = (x * 9301 + 0.4927) % 1);
    for (let i = 0; i < 20; i++) {
      const m = randomMod(SKINS.himal, rnd);
      expect(sanitizeMod(m)).toEqual(m);
    }
  });
});
