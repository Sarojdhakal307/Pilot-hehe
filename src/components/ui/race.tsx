"use client";

import { useState } from "react";
import type { Engine } from "@/game/engine";
import type { Settings } from "@/game/types";
import { COURSES, COURSE_IDS, clampLaps, type CourseId } from "@/game/race/courses";
import { raceKey } from "@/game/storage/storage";
import { t } from "../i18n";
import { ScreenFrame } from "./common";
import { formatRaceTime } from "../hud/Hud";
import { Icon } from "./icons";
import { MODE_META } from "./meta";

const DIFF_COLOR = { easy: "var(--good)", medium: "var(--gold)", hard: "var(--warn)" } as const;

export function medalFor(timeMs: number, medals: { gold: number; silver: number; bronze: number }): "gold" | "silver" | "bronze" | null {
  const s = timeMs / 1000;
  return s <= medals.gold ? "gold" : s <= medals.silver ? "silver" : s <= medals.bronze ? "bronze" : null;
}
const MEDAL_COLOR = { gold: "#f5c242", silver: "#c9d2e0", bronze: "#cd8a4f" } as const;
const MEDAL_NAME = { gold: "Gold", silver: "Silver", bronze: "Bronze" } as const;

/** A drawn medal (ribbon and disc) in the medal's colour. */
export function Medal({ kind, size = 18 }: { kind: "gold" | "silver" | "bronze"; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} role="img" aria-label={MEDAL_NAME[kind]} style={{ flex: "none", display: "inline-block", verticalAlign: "-0.2em" }}>
      <path d="M7 2.5h4l2 6H9zM13 2.5h4l-2 6h-4z" fill={MEDAL_COLOR[kind]} opacity=".55" />
      <circle cx="12" cy="15" r="6.5" fill={MEDAL_COLOR[kind]} />
      <circle cx="12" cy="15" r="4" fill="none" stroke="rgba(0,0,0,0.25)" strokeWidth="1.3" />
    </svg>
  );
}

/** Course picker shared by the solo time trial and the room host. */
export function CoursePicker({ settings, course, laps, onChange, bests }: {
  settings: Settings; course: CourseId; laps: number; onChange: (course: CourseId, laps: number) => void; bests?: Record<string, number>;
}) {
  const L = settings.language;
  const def = COURSES[course];
  return (
    <>
      <div className="mb-4 grid gap-2">
        {COURSE_IDS.map((id) => {
          const c = COURSES[id];
          const best = bests?.[raceKey(id, clampLaps(c, id === course ? laps : c.defaultLaps))];
          return (
            <button key={id} type="button" aria-pressed={course === id} onClick={() => onChange(id, c.defaultLaps)}
              className="choice" style={{ ["--choice" as string]: MODE_META.race.color }}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold">{L === "ne" ? c.nameNe : c.name}</span>
                <span className="ui-cap" style={{ color: DIFF_COLOR[c.difficulty] }}>{c.difficulty}</span>
              </div>
              <div className="field-label">{c.blurb}</div>
              <div className="mt-1 flex gap-3 text-xs" style={{ color: "var(--muted)" }}>
                <span>{c.gates.length} gates · {c.loop ? `loop` : "point to point"}</span>
                {best !== undefined && <span style={{ color: "var(--gold)" }}>{t("bestTime", L)} <span className="ui-num">{formatRaceTime(best)}</span></span>}
              </div>
            </button>
          );
        })}
      </div>
      {def.loop && (
        <div className="mb-2 flex items-center gap-3">
          <span className="ui-cap">{t("laps", L)}</span>
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" className="btn ui-num h-11 min-h-0 w-11 px-0" aria-pressed={laps === n} onClick={() => onChange(course, n)}>{n}</button>
          ))}
        </div>
      )}
    </>
  );
}

export function RaceSelect({ settings, engine, bests, onBack, onStart }: {
  settings: Settings; engine: Engine; bests: Record<string, number>; onBack: () => void; onStart: (course: CourseId, laps: number) => void;
}) {
  const L = settings.language;
  const [course, setCourse] = useState<CourseId>("phewa");
  const [laps, setLaps] = useState(COURSES.phewa.defaultLaps);
  const built = engine.course(course, laps);
  const best = bests[raceKey(course, clampLaps(COURSES[course], laps))];
  return (
    <ScreenFrame title={t("modeRace", L)} icon="race" accent={MODE_META.race.color} kicker="Mode" onBack={onBack} backLabel={t("back", L)}
      footer={<button type="button" className="btn btn-primary h-13 w-full text-base" onClick={() => onStart(course, laps)}><Icon name="play" size={16} /> {t("startRace", L)}</button>}>
      <p className="field-label mb-3">{t("modeRaceDesc", L)}</p>
      <CoursePicker settings={settings} course={course} laps={laps} bests={bests} onChange={(c, l) => { setCourse(c); setLaps(l); }} />
      {built && (
        <div className="mt-3 grid grid-cols-4 gap-2 text-center text-sm">
          {(["gold", "silver", "bronze"] as const).map((m) => (
            <div key={m} className="rounded-[var(--radius)] border p-2" style={{ background: "var(--panel-2)", borderColor: "var(--border)" }}>
              <div><Medal kind={m} /></div>
              <div className="ui-num mt-0.5 font-bold">{formatRaceTime(built.medals[m] * 1000)}</div>
            </div>
          ))}
          <div className="rounded-[var(--radius)] border p-2" style={{ background: "var(--panel-2)", borderColor: "var(--border)" }}>
            <div className="ui-cap">{t("bestTime", L)}</div>
            <div className="ui-num mt-0.5 font-bold">{best !== undefined ? formatRaceTime(best) : "—"}</div>
          </div>
        </div>
      )}
    </ScreenFrame>
  );
}
