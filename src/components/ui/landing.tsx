"use client";

// Landing Challenge: pick an approach and a difficulty, read the briefing, fly it.
import { useState } from "react";
import type { LandingRecord, Settings } from "@/game/types";
import { RUNWAYS } from "@/game/himals/himals";
import { AIRCRAFT } from "@/game/aircraft/catalog";
import {
  APPROACHES, APPROACH_IDS, DIFFICULTY, LANDING_DIFFICULTIES, MEDAL_AT, approachSpeed, fullPath, withFlaps, landingKey, medalFor,
  type ApproachDef, type ApproachId, type LandingDifficulty,
} from "@/game/landing/landing";
import { t } from "../i18n";
import { ScreenFrame } from "./common";
import { Icon } from "./icons";
import { MODE_META } from "./meta";
import { Medal } from "./race";

const Cap = ({ children }: { children: React.ReactNode }) => <h3 className="ui-cap mb-2">{children}</h3>;

/** Top-down sketch of the approach, runway pointing up. */
function ApproachSketch({ a }: { a: ApproachDef }) {
  const r = RUNWAYS[a.runway];
  const pts = fullPath(a);
  // runway frame: side → x, along → up the page
  const xs = [...pts.map((p) => p[1]), -r.width, r.width];
  const ys = [...pts.map((p) => -p[0]), -r.length, 0];
  const pad = 300;
  const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad;
  const w = x1 - x0, h = y1 - y0;
  const rw = Math.max(r.width, w / 45);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${p[1].toFixed(0)} ${(-p[0]).toFixed(0)}`).join(" ");
  const [sx, sy] = [pts[0][1], -pts[0][0]];
  const u = w / 100;
  return (
    <svg viewBox={`${x0} ${y0} ${w} ${h}`} className="h-full w-full" role="img" aria-label={`Approach path for ${a.name}`} preserveAspectRatio="xMidYMid meet">
      <rect x={-rw / 2} y={-r.length} width={rw} height={r.length} rx={rw / 3} fill="var(--text)" opacity="0.85" />
      <path d={line} fill="none" stroke={MODE_META.landing.color} strokeWidth={u * 1.1} strokeDasharray={`${u * 3} ${u * 2}`} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={sx} cy={sy} r={u * 2.4} fill={MODE_META.landing.color} />
      <circle cx={0} cy={-a.aim} r={u * 1.8} fill="var(--gold)" />
    </svg>
  );
}

export function LandingSelect({ settings, bests, onBack, onStart }: {
  settings: Settings; bests: Record<string, number>; onBack: () => void;
  onStart: (a: ApproachId, d: LandingDifficulty) => void;
}) {
  const L = settings.language;
  const [approach, setApproach] = useState<ApproachId>(() => APPROACH_IDS.find((id) => !bests[landingKey(id, "cadet")]) ?? APPROACH_IDS[0]);
  const [diff, setDiff] = useState<LandingDifficulty>("cadet");
  const a = APPROACHES[approach];
  const d = DIFFICULTY[diff];
  const best = bests[landingKey(approach, diff)];
  const bestMedal = best !== undefined ? medalFor(best) : null;
  const accent = MODE_META.landing.color;
  return (
    <ScreenFrame title="Landing Challenge" icon="runway" accent={accent} kicker="Mode" onBack={onBack} backLabel={t("back", L)} wide
      footer={<button type="button" className="btn btn-primary h-13 w-full text-base" onClick={() => onStart(approach, diff)}><Icon name="play" size={16} /> Fly the approach</button>}>
      <p className="mb-4 text-sm" style={{ color: "var(--muted)" }}>
        Fly a real approach into Kathmandu or Lukla and put the jet down on the runway. You start in the air on the approach path:
        follow it down, touch down gently on the markers, and stop before the runway ends.
      </p>
      <div className="grid gap-5 md:grid-cols-[1fr_1fr]">
        <div>
          <Cap>Approach</Cap>
          <div className="mb-5 grid gap-2">
            {APPROACH_IDS.map((id) => {
              const ap = APPROACHES[id];
              const top = Math.max(...LANDING_DIFFICULTIES.map((x) => bests[landingKey(id, x)] ?? 0));
              const m = top > 0 ? medalFor(top) : null;
              return (
                <button key={id} type="button" className="choice" aria-pressed={approach === id} onClick={() => setApproach(id)} style={{ ["--choice" as string]: accent }}>
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-bold">{ap.name}</span>
                    {m && <Medal kind={m} />}
                  </span>
                  <span className="field-label block">{ap.blurb}</span>
                </button>
              );
            })}
          </div>
          <Cap>Difficulty</Cap>
          <div className="grid grid-cols-3 gap-2">
            {LANDING_DIFFICULTIES.map((x) => (
              <button key={x} type="button" className="choice" aria-pressed={diff === x} onClick={() => setDiff(x)} style={{ ["--choice" as string]: accent }}>
                <span className="block font-bold">{DIFFICULTY[x].name}</span>
                <span className="ui-num block text-xs" style={{ color: "var(--muted)" }}>{bests[landingKey(approach, x)] !== undefined ? `Best ${bests[landingKey(approach, x)].toLocaleString()}` : "Not flown"}</span>
              </button>
            ))}
          </div>
          <p className="field-label mt-2">{d.blurb} {Math.floor(d.timeLimit / 60)} min to land.</p>
        </div>

        <div className="rounded-[var(--radius)] border p-4" style={{ background: "var(--panel-2)", borderColor: "var(--border)", boxShadow: `inset 3px 0 0 ${accent}` }}>
          <div className="mb-3 flex items-start gap-3">
            <div className="h-28 w-24 shrink-0 rounded-md p-1" style={{ background: "rgba(0,0,0,0.25)" }}><ApproachSketch a={a} /></div>
            <div className="min-w-0 text-sm">
              <div className="ui-cap">Briefing</div>
              <div className="font-bold">{a.name}</div>
              <div className="ui-num text-xs" style={{ color: "var(--muted)" }}>
                Runway {RUNWAYS[a.runway].length.toLocaleString()} m · {RUNWAYS[a.runway].level.toLocaleString()} m up · {Math.round(approachSpeed(withFlaps(AIRCRAFT[settings.aircraft].spec), RUNWAYS[a.runway].level) * 3.6)} km/h on final
              </div>
              <div className="mt-1.5 flex items-center gap-1.5 text-xs">
                {bestMedal && <Medal kind={bestMedal} size={16} />}
                <span>{best !== undefined ? <>Your best <b className="ui-num">{best.toLocaleString()}</b></> : "No score yet on this difficulty"}</span>
              </div>
            </div>
          </div>
          <Cap>Objectives</Cap>
          <ul className="mb-3 grid gap-1 text-sm">
            {d.guidance && <li>· Fly through the hoops down the approach</li>}
            <li>· Touch down gently, near the aim point ({a.aim} m in)</li>
            <li>· Stay on the centreline and stop on the runway</li>
          </ul>
          <Cap>Tips</Cap>
          <ul className="mb-3 grid gap-1 text-sm" style={{ color: "var(--muted)" }}>
            {a.tips.map((tip) => <li key={tip}>· {tip}</li>)}
          </ul>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" style={{ color: "var(--muted)" }}>
            <span className="ui-cap">Medals</span>
            {(["gold", "silver", "bronze"] as const).map((m) => <span key={m} className="ui-num inline-flex items-center gap-1"><Medal kind={m} size={14} />{MEDAL_AT[m].toLocaleString()}</span>)}
            <span>of 10,000</span>
          </div>
        </div>
      </div>
    </ScreenFrame>
  );
}

const FAIL: Record<string, string> = {
  crash: "Crashed", short: "Landed short of the runway", offside: "Ran off the side of the runway",
  overrun: "Ran off the end of the runway", timeup: "Out of time", quit: "Flight ended before landing",
};

/** The results body for a Landing Challenge attempt: score, medal, breakdown and touchdown numbers. */
export function LandingResults({ rec, newBest, prevBest, ft }: { rec: LandingRecord; newBest: boolean; prevBest?: number; ft: boolean }) {
  const ap = APPROACHES[rec.approach as ApproachId];
  const failed = rec.fail !== null;
  const m = (v: number) => (ft ? `${Math.round(v * 3.281).toLocaleString()} ft` : `${v.toLocaleString()} m`);
  const nextMedal = !failed ? (["bronze", "silver", "gold"] as const).find((x) => rec.score < MEDAL_AT[x]) : undefined;
  const stats: Array<[string, string]> = [
    ["Sink rate", rec.sink !== null ? (ft ? `${Math.round(rec.sink * 196.85)} fpm` : `${rec.sink.toFixed(1)} m/s`) : "—"],
    ["From aim point", rec.zone !== null ? `${m(Math.abs(rec.zone))} ${rec.zone < 0 ? "short" : "long"}` : "—"],
    ["Off centreline", rec.centre !== null ? `${m(Math.abs(rec.centre))} ${rec.centre < 0 ? "left" : rec.centre > 0 ? "right" : ""}`.trim() : "—"],
    ["Alignment", rec.align !== null ? `${Math.abs(rec.align).toFixed(1)}°` : "—"],
    ["Rollout", rec.rollout !== null ? m(rec.rollout) : "—"],
    [rec.hoopsTotal > 0 ? "Hoops" : "Bounces", rec.hoopsTotal > 0 ? `${rec.hoops}/${rec.hoopsTotal}` : String(rec.bounces)],
  ];
  return (
    <>
      <div className="rs-hero">
        <div className="min-w-0">
          <div className="ui-cap">Landing score</div>
          <div className="ui-num rs-big">{rec.score.toLocaleString()}<span className="text-base font-bold" style={{ color: "var(--muted)" }}> / 10,000</span></div>
          <div className="field-label mt-0.5">
            {failed ? <span style={{ color: "var(--warn)" }}>{FAIL[rec.fail!] ?? rec.fail}</span>
              : prevBest !== undefined && !newBest ? <>Your best: <span className="ui-num">{prevBest.toLocaleString()}</span></>
              : prevBest !== undefined ? <span className="ui-num" style={{ color: "var(--good)" }}>+{(rec.score - prevBest).toLocaleString()} on your best</span>
              : `First landing on ${ap?.name ?? rec.approach} · ${DIFFICULTY[rec.difficulty as LandingDifficulty]?.name ?? rec.difficulty}`}
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-1.5">
          {newBest && <span className="rs-chip rs-gold"><Icon name="trophy" size={14} /> Personal best</span>}
          {rec.medal && <span className="rs-chip rs-plain"><Medal kind={rec.medal} size={15} /> {rec.medal[0].toUpperCase() + rec.medal.slice(1)}</span>}
          {nextMedal && <span className="rs-chip rs-plain"><Medal kind={nextMedal} size={15} /> at {MEDAL_AT[nextMedal].toLocaleString()}</span>}
          {!failed && rec.bounces === 0 && rec.sink !== null && rec.sink < 1.5 && <span className="rs-chip rs-good"><Icon name="check" size={14} /> Greaser</span>}
        </div>
      </div>
      <dl className="rs-stats">
        {stats.map(([k, v]) => <div key={k}><dt className="ui-cap">{k}</dt><dd className="ui-num">{v}</dd></div>)}
      </dl>
      {rec.parts.length > 0 && (
        <section className="mt-4" aria-label="Score breakdown">
          <h3 className="ui-cap mb-1">Score breakdown</h3>
          <ul className="pl-spec">
            {rec.parts.map((p) => (
              <li key={p.label}>
                <span className="min-w-0">{p.label} <span className="text-xs" style={{ color: "var(--muted)" }}>· {p.detail}</span></span>
                <span className="ui-num font-bold" style={{ color: p.points < 0 ? "var(--warn)" : undefined }}>
                  {p.points < 0 ? "−" : ""}{Math.abs(p.points).toLocaleString()}{p.max > 0 && <span className="font-normal" style={{ color: "var(--muted)" }}> / {p.max.toLocaleString()}</span>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
