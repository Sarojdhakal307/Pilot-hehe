import { describe, expect, it } from "vitest";
import { FLAG_DEFAULTS, parseFlagList, resolveFlags } from "../src/game/flags";

describe("feature flags", () => {
  it("unfinished features are off by default", () => {
    for (const v of Object.values(FLAG_DEFAULTS)) expect(v).toBe(false);
  });
  it("parses on and off overrides and ignores unknown names", () => {
    expect(parseFlagList("photoMode, -analytics,bogus,-")).toEqual({ photoMode: true, analytics: false });
    expect(parseFlagList(null)).toEqual({});
  });
  it("query beats remembered beats default", () => {
    const f = resolveFlags({ photoMode: true, analytics: true }, { analytics: false });
    expect(f.photoMode).toBe(true);
    expect(f.analytics).toBe(false);
    expect(f.progression).toBe(false);
  });
});
