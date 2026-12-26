import { describe, expect, it } from "vitest";
import { FLAG_DEFAULTS, parseFlagList, resolveFlags } from "../src/game/flags";

describe("feature flags", () => {
  it("unfinished features are off by default", () => {
    for (const v of Object.values(FLAG_DEFAULTS)) expect(v).toBe(false);
  });
  it("parses on and off overrides and ignores unknown names", () => {
    expect(parseFlagList("photoMode, -progression,bogus,-")).toEqual({ photoMode: true, progression: false });
    expect(parseFlagList(null)).toEqual({});
  });
  it("query beats remembered beats default", () => {
    const f = resolveFlags({ photoMode: true, progression: true }, { progression: false });
    expect(f.photoMode).toBe(true);
    expect(f.progression).toBe(false);
    expect(f.landingChallenge).toBe(false);
  });
});
