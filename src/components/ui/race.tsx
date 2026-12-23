"use client";

import { useState } from "react";
import type { Engine } from "@/game/engine";
import type { Settings } from "@/game/types";
import { COURSES, COURSE_IDS, clampLaps, type CourseId } from "@/game/race/courses";
import { raceKey } from "@/game/storage/storage";
import { t } from "../i18n";
import { ScreenFrame } from "./common";
import { formatRaceTime } from "../hud/Hud";

const DIFF_COLOR = { easy: "#3ddc84", medium: "#ffc531", hard: "#ff5a5a" } as const;

export function medalFor(timeMs: number, medals: { gold: number; silver: number; bronze: number }): "gold" | "silver" | "bronze" | null {
  const s = timeMs / 1000;
  return s <= medals.gold ? "gold" : s <= medals.silver ? "silver" : s <= medals.bronze ? "bronze" : null;
}
export const MEDAL_ICON = { gold: "🥇", silver: "🥈", bronze: "🥉" } as const;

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
              className="rounded-xl border p-3 text-left transition-colors"
              style={{ borderColor: course === id ? "var(--accent)" : "var(--border)", background: course === id ? "color-mix(in srgb, var(--accent) 14%, transparent)" : "var(--panel-2)" }}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold">{L === "ne" ? c.nameNe : c.name}</span>
                <span className="text-xs font-bold uppercase" style={{ color: DIFF_COLOR[c.difficulty] }}>{c.difficulty}</span>
              </div>
              <div className="field-label">{c.blurb}</div>
              <div className="mt-1 flex gap-3 text-xs" style={{ color: "var(--muted)" }}>
                <span>{c.gates.length} gates · {c.loop ? `loop` : "point to point"}</span>
                {best !== undefined && <span style={{ color: "var(--gold)" }}>{t("bestTime", L)} {formatRaceTime(best)}</span>}
              </div>
            </button>
          );
        })}
      </div>
      {def.loop && (
        <div className="mb-2 flex items-center gap-3">
          <span className="field-label uppercase tracking-wider">{t("laps", L)}</span>
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" className="btn h-10 min-h-0 w-10 px-0" aria-pressed={laps === n}
              style={{ borderColor: laps === n ? "var(--accent)" : undefined }} onClick={() => onChange(course, n)}>{n}</button>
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
    <ScreenFrame title={t("modeRace", L)} onBack={onBack} backLabel={t("back", L)}
      footer={<button type="button" className="btn btn-primary h-14 w-full text-lg" onClick={() => onStart(course, laps)}>🏁 {t("startRace", L)}</button>}>
      <p className="field-label mb-3">{t("modeRaceDesc", L)}</p>
      <CoursePicker settings={settings} course={course} laps={laps} bests={bests} onChange={(c, l) => { setCourse(c); setLaps(l); }} />
      {built && (
        <div className="mt-3 grid grid-cols-4 gap-2 text-center text-sm">
          {(["gold", "silver", "bronze"] as const).map((m) => (
            <div key={m} className="rounded-xl p-2" style={{ background: "var(--panel-2)" }}>
              <div>{MEDAL_ICON[m]}</div>
              <div className="font-bold tabular-nums">{formatRaceTime(built.medals[m] * 1000)}</div>
            </div>
          ))}
          <div className="rounded-xl p-2" style={{ background: "var(--panel-2)" }}>
            <div className="field-label">{t("bestTime", L)}</div>
            <div className="font-bold tabular-nums">{best !== undefined ? formatRaceTime(best) : "—"}</div>
          </div>
        </div>
      )}
    </ScreenFrame>
  );
}
