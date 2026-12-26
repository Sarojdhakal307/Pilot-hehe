"use client";

// Phase 10 challenges: the hub (Landing Challenge and the rest), a challenge's briefing, and the
// results body.
import { useState } from "react";
import type { ChallengeRecord, Settings } from "@/game/types";
import { flag } from "@/game/flags";
import { MEDAL_AT, LANDING_DIFFICULTIES, APPROACH_IDS, landingKey, medalFor } from "@/game/landing/landing";
import {
  CHALLENGES, CHALLENGE_KINDS, CHALLENGE_DIFFICULTIES, challengeKey, challengeMedal,
  type ChallengeDifficulty, type ChallengeKind,
} from "@/game/challenge/defs";
import { t } from "../i18n";
import { ScreenFrame } from "./common";
import { Icon, type IconName } from "./icons";
import { Medal } from "./race";
import { LANDING_ACCENT, MODE_META } from "./meta";

const Cap = ({ children }: { children: React.ReactNode }) => <h3 className="ui-cap mb-2">{children}</h3>;

const HUB_ACCENT = MODE_META.challenges.color;

/** The challenge kinds switched on for this browser. */
export const enabledChallenges = (): ChallengeKind[] => CHALLENGE_KINDS.filter((k) => flag(CHALLENGES[k].flag));
/** Whether the Challenges hub has anything in it. */
export const anyChallenge = () => flag("landingChallenge") || enabledChallenges().length > 0;

type Medals = { gold: number; silver: number; bronze: number };
function countMedals(scores: number[]): Medals {
  const m = { gold: 0, silver: 0, bronze: 0 };
  for (const s of scores) { const k = medalFor(s); if (k) m[k]++; }
  return m;
}

function MedalCount({ m, of }: { m: Medals; of: number }) {
  const got = m.gold + m.silver + m.bronze;
  if (!got) return <span className="text-xs" style={{ color: "var(--muted)" }}>Not flown yet</span>;
  return (
    <span className="ui-num inline-flex items-center gap-1.5 text-xs" aria-label={`${m.gold} gold, ${m.silver} silver, ${m.bronze} bronze of ${of}`}>
      {(["gold", "silver", "bronze"] as const).map((k) => m[k] > 0 && <span key={k} className="inline-flex items-center gap-0.5"><Medal kind={k} size={14} />{m[k]}</span>)}
      <span style={{ color: "var(--muted)" }}>/ {of}</span>
    </span>
  );
}

export function ChallengeHub({ settings, landingBests, challengeBests, onBack, onLanding, onOpen }: {
  settings: Settings; landingBests: Record<string, number>; challengeBests: Record<string, number>;
  onBack: () => void; onLanding: () => void; onOpen: (k: ChallengeKind) => void;
}) {
  const L = settings.language;
  const rows: Array<{ id: string; icon: IconName; name: string; line: string; color: string; medals: Medals; of: number; open: () => void }> = [];
  if (flag("landingChallenge")) {
    const scores = APPROACH_IDS.flatMap((a) => LANDING_DIFFICULTIES.map((d) => landingBests[landingKey(a, d)] ?? 0));
    rows.push({ id: "landing", icon: "runway", name: "Landing Challenge", line: "Real approaches into Kathmandu and Lukla", color: LANDING_ACCENT, medals: countMedals(scores), of: scores.length, open: onLanding });
  }
  for (const k of enabledChallenges()) {
    const def = CHALLENGES[k];
    const scores = def.variants.flatMap((v) => CHALLENGE_DIFFICULTIES.map((d) => challengeBests[challengeKey(k, v.id, d)] ?? 0));
    rows.push({ id: k, icon: def.icon as IconName, name: def.name, line: def.line, color: def.color, medals: countMedals(scores), of: scores.length, open: () => onOpen(k) });
  }
  return (
    <ScreenFrame title="Challenges" icon="trophy" accent={HUB_ACCENT} kicker="Mode" onBack={onBack} backLabel={t("back", L)}>
      <p className="mb-4 text-sm" style={{ color: "var(--muted)" }}>
        Solo tests of flying skill, each scored out of 10,000 with medals at three difficulties.
      </p>
      <div className="grid gap-2">
        {rows.map((r) => (
          <button key={r.id} type="button" className="choice" onClick={r.open} style={{ ["--choice" as string]: r.color }}>
            <span className="flex items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg" style={{ color: r.color, background: `color-mix(in srgb, ${r.color} 15%, transparent)` }} aria-hidden>
              <Icon name={r.icon} size={20} />
            </span>
            <span className="min-w-0 flex-1 text-left">
              <span className="block font-bold">{r.name}</span>
              <span className="field-label block">{r.line}</span>
            </span>
            <span className="shrink-0 text-right"><MedalCount m={r.medals} of={r.of} /></span>
            </span>
          </button>
        ))}
      </div>
    </ScreenFrame>
  );
}

export function ChallengeSelect({ kind, settings, bests, onBack, onStart }: {
  kind: ChallengeKind; settings: Settings; bests: Record<string, number>; onBack: () => void;
  onStart: (k: ChallengeKind, variant: string, d: ChallengeDifficulty) => void;
}) {
  const L = settings.language;
  const def = CHALLENGES[kind];
  const [variant, setVariant] = useState<string>(() => def.variants.find((v) => !bests[challengeKey(kind, v.id, "cadet")])?.id ?? def.variants[0].id);
  const [diff, setDiff] = useState<ChallengeDifficulty>("cadet");
  const v = def.variants.find((x) => x.id === variant) ?? def.variants[0];
  const lv = def.levels[diff];
  const best = bests[challengeKey(kind, v.id, diff)];
  const bestMedal = best !== undefined ? challengeMedal(best) : null;
  const accent = def.color;
  return (
    <ScreenFrame title={def.name} icon={def.icon as IconName} accent={accent} kicker="Challenge" onBack={onBack} backLabel={t("back", L)} wide
      footer={<button type="button" className="btn btn-primary h-13 w-full text-base" onClick={() => onStart(kind, v.id, diff)}><Icon name="play" size={16} /> Fly the challenge</button>}>
      <p className="mb-4 text-sm" style={{ color: "var(--muted)" }}>{def.intro}</p>
      <div className="grid gap-5 md:grid-cols-[1fr_1fr]">
        <div>
          <Cap>Where</Cap>
          <div className="mb-5 grid gap-2">
            {def.variants.map((x) => {
              const top = Math.max(...CHALLENGE_DIFFICULTIES.map((d) => bests[challengeKey(kind, x.id, d)] ?? 0));
              const m = top > 0 ? challengeMedal(top) : null;
              return (
                <button key={x.id} type="button" className="choice" aria-pressed={variant === x.id} onClick={() => setVariant(x.id)} style={{ ["--choice" as string]: accent }}>
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-bold">{x.name}</span>
                    {m && <Medal kind={m} />}
                  </span>
                  <span className="field-label block">{x.blurb}</span>
                </button>
              );
            })}
          </div>
          <Cap>Difficulty</Cap>
          <div className="grid grid-cols-3 gap-2">
            {CHALLENGE_DIFFICULTIES.map((x) => (
              <button key={x} type="button" className="choice" aria-pressed={diff === x} onClick={() => setDiff(x)} style={{ ["--choice" as string]: accent }}>
                <span className="block font-bold">{def.levels[x].name}</span>
                <span className="ui-num block text-xs" style={{ color: "var(--muted)" }}>{bests[challengeKey(kind, v.id, x)] !== undefined ? `Best ${bests[challengeKey(kind, v.id, x)].toLocaleString()}` : "Not flown"}</span>
              </button>
            ))}
          </div>
          <p className="field-label mt-2">{lv.blurb} {Math.floor(lv.timeLimit / 60)} min.</p>
        </div>

        <div className="rounded-[var(--radius)] border p-4" style={{ background: "var(--panel-2)", borderColor: "var(--border)", boxShadow: `inset 3px 0 0 ${accent}` }}>
          <div className="mb-3 text-sm">
            <div className="ui-cap">Briefing</div>
            <div className="font-bold">{v.name} · {lv.name}</div>
            <div className="mt-1.5 flex items-center gap-1.5 text-xs">
              {bestMedal && <Medal kind={bestMedal} size={16} />}
              <span>{best !== undefined ? <>Your best <b className="ui-num">{best.toLocaleString()}</b></> : "No score yet on this difficulty"}</span>
            </div>
          </div>
          <Cap>Objectives</Cap>
          <ul className="mb-3 grid gap-1 text-sm">
            {def.objectives(diff).map((o) => <li key={o}>· {o}</li>)}
          </ul>
          <Cap>How to fly it</Cap>
          <ol className="mb-3 grid gap-1 text-sm">
            {def.how(diff).map((h, i) => <li key={h}><span className="ui-num font-bold" style={{ color: accent }}>{i + 1}.</span> {h}</li>)}
          </ol>
          <Cap>Tips</Cap>
          <ul className="mb-3 grid gap-1 text-sm" style={{ color: "var(--muted)" }}>
            {v.tips.map((tip) => <li key={tip}>· {tip}</li>)}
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

/** The results body for a challenge attempt: score, medal, headline numbers and the breakdown. */
export function ChallengeResults({ rec, newBest, prevBest }: { rec: ChallengeRecord; newBest: boolean; prevBest?: number }) {
  const def = CHALLENGES[rec.kind as ChallengeKind];
  const failed = rec.fail !== null;
  const nextMedal = !failed ? (["bronze", "silver", "gold"] as const).find((x) => rec.score < MEDAL_AT[x]) : undefined;
  const v = def?.variants.find((x) => x.id === rec.variant);
  return (
    <>
      <div className="rs-hero">
        <div className="min-w-0">
          <div className="ui-cap">{def ? `${def.name} score` : "Score"}</div>
          <div className="ui-num rs-big">{rec.score.toLocaleString()}<span className="text-base font-bold" style={{ color: "var(--muted)" }}> / 10,000</span></div>
          <div className="field-label mt-0.5">
            {failed ? <span style={{ color: "var(--warn)" }}>{def?.failText[rec.fail!] ?? rec.fail}</span>
              : prevBest !== undefined && !newBest ? <>Your best: <span className="ui-num">{prevBest.toLocaleString()}</span></>
              : prevBest !== undefined ? <span className="ui-num" style={{ color: "var(--good)" }}>+{(rec.score - prevBest).toLocaleString()} on your best</span>
              : `First score at ${v?.name ?? rec.variant} · ${def?.levels[rec.difficulty as ChallengeDifficulty]?.name ?? rec.difficulty}`}
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-1.5">
          {newBest && <span className="rs-chip rs-gold"><Icon name="trophy" size={14} /> Personal best</span>}
          {rec.medal && <span className="rs-chip rs-plain"><Medal kind={rec.medal} size={15} /> {rec.medal[0].toUpperCase() + rec.medal.slice(1)}</span>}
          {nextMedal && <span className="rs-chip rs-plain"><Medal kind={nextMedal} size={15} /> at {MEDAL_AT[nextMedal].toLocaleString()}</span>}
        </div>
      </div>
      {rec.stats.length > 0 && (
        <dl className="rs-stats">
          {rec.stats.map((s) => <div key={s.label}><dt className="ui-cap">{s.label}</dt><dd className="ui-num">{s.value}</dd></div>)}
        </dl>
      )}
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
