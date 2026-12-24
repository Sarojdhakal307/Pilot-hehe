"use client";

// Mode screens for Explore, Strike (story campaign) and Dogfight. Race keeps its own screen (race.tsx).
import { useState } from "react";
import type { Settings, StartLocation, Stats } from "@/game/types";
import { HIMALS } from "@/game/himals/himals";
import { ARENAS } from "@/game/combat/arena";
import { CHAPTERS, DIFFICULTIES, DIFFICULTY, STORY, TEAMS, TEAM_KILLS, type Difficulty } from "@/game/combat/campaign";
import { DOGFIGHT_KILLS, HOSTILE_FORCE } from "@/game/combat/weapons";
import { t } from "../i18n";
import { ScreenFrame } from "./common";

const START_LABEL: Record<StartLocation, string> = {
  kathmandu: "🛫 Kathmandu runway", lukla: "🛫 Lukla runway", "pokhara-air": "☁ Over Pokhara", "everest-air": "☁ Near Everest",
};
const STARTS = Object.keys(START_LABEL) as StartLocation[];

/** Strike chapters won, per start location: the difficulties beaten. */
export type StrikeProgress = Partial<Record<StartLocation, Difficulty[]>>;
const PROGRESS_KEY = "himaljet:strike";
export function loadStrikeProgress(): StrikeProgress {
  try {
    return JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "{}") as StrikeProgress;
  } catch {
    return {};
  }
}
export function saveStrikeWin(start: StartLocation, d: Difficulty): StrikeProgress {
  const p = loadStrikeProgress();
  const list = new Set(p[start] ?? []);
  list.add(d);
  p[start] = [...list];
  try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(p)); } catch { /* private mode */ }
  return p;
}

function Choice({ on, onClick, children, accent = "var(--accent)" }: { on: boolean; onClick: () => void; children: React.ReactNode; accent?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} className="rounded-xl border p-3 text-left transition-colors"
      style={{ borderColor: on ? accent : "var(--border)", background: on ? `color-mix(in srgb, ${accent} 14%, transparent)` : "var(--panel-2)" }}>
      {children}
    </button>
  );
}

// ------------------------------------------------------------------ Explore

export function ExploreSelect({ settings, stats, onBack, onStartChange, onSolo, onTogether }: {
  settings: Settings; stats: Stats; onBack: () => void; onStartChange: (s: StartLocation) => void;
  onSolo: (start: StartLocation, tutorial: boolean) => void; onTogether: (start: StartLocation) => void;
}) {
  const L = settings.language;
  const [tutorial, setTutorial] = useState(!settings.tutorialDone);
  const start = settings.startLocation;
  return (
    <ScreenFrame title="🏔 Explore" onBack={onBack} backLabel={t("back", L)}
      footer={
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" className="btn btn-primary h-14 text-lg" onClick={() => onSolo(tutorial ? "kathmandu" : start, tutorial)}>✈ Fly solo</button>
          <button type="button" className="btn h-14 text-lg" onClick={() => onTogether(start)}>👥 Explore with friends</button>
        </div>
      }>
      <p className="mb-4 text-sm" style={{ color: "var(--muted)" }}>
        Fly anywhere over Nepal. Points flow while you fly: the lower you are above the ground, the bigger the multiplier. Golden beams mark the great himals.
        Find all {HIMALS.length} for a big bonus. With friends, you can share a jet, fly in formation and talk on the radio.
      </p>
      <div className="mb-4 rounded-xl p-3 text-sm font-semibold" style={{ background: "var(--panel-2)", color: "var(--gold)" }}>
        ▲ Himals discovered: {stats.himalsDiscovered.length}/{HIMALS.length} · Best score {stats.highScore.toLocaleString()}
      </div>
      <h3 className="field-label mb-2 uppercase tracking-wider">{t("start", L)}</h3>
      <div className="mb-5 grid grid-cols-2 gap-2">
        {STARTS.map((s) => (
          <Choice key={s} on={start === s} onClick={() => onStartChange(s)} accent="var(--accent-2)"><span className="text-sm font-semibold">{START_LABEL[s]}</span></Choice>
        ))}
      </div>
      <label className="flex cursor-pointer items-center gap-3 rounded-xl border p-3" style={{ borderColor: "var(--border)" }}>
        <input type="checkbox" className="h-5 w-5 accent-[var(--accent)]" checked={tutorial} onChange={(e) => setTutorial(e.target.checked)} />
        <span className="text-sm font-semibold">{t("tutorialOffer", L)}</span>
      </label>
    </ScreenFrame>
  );
}

// ------------------------------------------------------------------ Strike

export function StrikeSelect({ settings, progress, busy, onBack, onSolo, onSquad, onJoin }: {
  settings: Settings; progress: StrikeProgress; busy: boolean; onBack: () => void;
  onSolo: (start: StartLocation, d: Difficulty) => void; onSquad: (start: StartLocation, d: Difficulty) => void; onJoin: () => void;
}) {
  const L = settings.language;
  // pick up where the player left off: the first chapter not yet won
  const [chapter, setChapter] = useState(() => CHAPTERS.find((c) => !(progress[c.start]?.length))?.start ?? CHAPTERS[0].start);
  const [diff, setDiff] = useState<Difficulty>(() => (Object.values(progress).some((l) => l?.length) ? "pilot" : "recruit"));
  const ch = CHAPTERS.find((c) => c.start === chapter)!;
  return (
    <ScreenFrame title="⚔ Strike" onBack={onBack} backLabel={t("back", L)} wide
      footer={
        <div className="grid gap-2 sm:grid-cols-[1.3fr_1fr_1fr]">
          <button type="button" className="btn btn-primary h-14 text-lg" disabled={busy} onClick={() => onSolo(chapter, diff)}>✈ Fly solo</button>
          <button type="button" className="btn h-14" disabled={busy} onClick={() => onSquad(chapter, diff)}>👥 Lead a squad</button>
          <button type="button" className="btn h-14" disabled={busy} onClick={onJoin}>⇢ Join a squad</button>
        </div>
      }>
      <p className="mb-4 text-sm leading-relaxed" style={{ color: "var(--muted)" }}><b style={{ color: "var(--text)" }}>{STORY.title}.</b> {STORY.intro}</p>
      <div className="grid gap-4 md:grid-cols-[1fr_1.1fr]">
        <div className="grid content-start gap-2">
          <h3 className="field-label uppercase tracking-wider">Chapter</h3>
          {CHAPTERS.map((c) => {
            const won = progress[c.start] ?? [];
            return (
              <Choice key={c.start} on={chapter === c.start} onClick={() => setChapter(c.start)}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-bold">{c.n}. {c.title}</span>
                  <span className="flex gap-1 text-[10px] font-bold uppercase">
                    {DIFFICULTIES.map((d) => (
                      <span key={d} title={`${DIFFICULTY[d].label}${won.includes(d) ? ": won" : ""}`} style={{ color: won.includes(d) ? "var(--good)" : "var(--muted)", opacity: won.includes(d) ? 1 : 0.45 }}>
                        {won.includes(d) ? "★" : "☆"}
                      </span>
                    ))}
                  </span>
                </div>
                <div className="field-label">{c.place} · {c.waves} waves · {c.hook}</div>
              </Choice>
            );
          })}
        </div>
        <div className="grid content-start gap-3">
          <div className="rounded-xl p-4" style={{ background: "var(--panel-2)" }}>
            <div className="field-label uppercase tracking-wider">Briefing · Chapter {ch.n}</div>
            <div className="mt-1 text-xl font-black">{ch.title}</div>
            <p className="mt-2 text-sm leading-relaxed">{ch.briefing}</p>
            <p className="field-label mt-2">
              {ch.waves} waves of {HOSTILE_FORCE.name} fighters over the {ARENAS[ch.start].name}. The <b>{ch.leader}</b> joins the final wave.
            </p>
          </div>
          <div>
            <h3 className="field-label mb-2 uppercase tracking-wider">Difficulty</h3>
            <div className="grid grid-cols-3 gap-2">
              {DIFFICULTIES.map((d) => (
                <Choice key={d} on={diff === d} onClick={() => setDiff(d)} accent="var(--accent-2)">
                  <span className="font-bold">{DIFFICULTY[d].label}</span>
                </Choice>
              ))}
            </div>
            <p className="field-label mt-2">{DIFFICULTY[diff].blurb}</p>
          </div>
          <p className="field-label">
            Solo starts straight away. <b>Lead a squad</b> opens a room with a code to share. Up to 8 pilots, two to a jet, and the second seat runs the weapons.
          </p>
        </div>
      </div>
    </ScreenFrame>
  );
}

// ------------------------------------------------------------------ Dogfight

export function DogfightSelect({ settings, busy, onBack, onQuick, onCreate }: {
  settings: Settings; busy: boolean; onBack: () => void; onQuick: () => void; onCreate: (start: StartLocation, teams: boolean) => void;
}) {
  const L = settings.language;
  const [teams, setTeams] = useState(true);
  const [start, setStart] = useState<StartLocation>("pokhara-air");
  return (
    <ScreenFrame title="✈ Dogfight" onBack={onBack} backLabel={t("back", L)}
      footer={
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" className="btn btn-primary h-14 text-lg" disabled={busy} onClick={onQuick}>⚡ Quick match</button>
          <button type="button" className="btn h-14" disabled={busy} onClick={() => onCreate(start, teams)}>＋ Create a room</button>
        </div>
      }>
      <p className="mb-4 text-sm" style={{ color: "var(--muted)" }}>
        Pilots against pilots over a Himalayan arena. Shot down? You&apos;re back in 4 seconds. Quick match drops you into an open team game, or starts one for others to join.
      </p>
      <h3 className="field-label mb-2 uppercase tracking-wider">Format</h3>
      <div className="mb-5 grid gap-2 sm:grid-cols-2">
        <Choice on={teams} onClick={() => setTeams(true)}>
          <div className="font-bold"><span style={{ color: TEAMS[0].css }}>{TEAMS[0].name}</span> vs <span style={{ color: TEAMS[1].css }}>{TEAMS[1].name}</span></div>
          <div className="field-label">Two teams, first to {TEAM_KILLS} kills. Teammates show blue on the map and can&apos;t be hit.</div>
        </Choice>
        <Choice on={!teams} onClick={() => setTeams(false)}>
          <div className="font-bold">Free-for-all</div>
          <div className="field-label">Every jet for itself. First pilot (or crew) to {DOGFIGHT_KILLS} kills wins.</div>
        </Choice>
      </div>
      <h3 className="field-label mb-2 uppercase tracking-wider">Arena (for a new room)</h3>
      <div className="grid grid-cols-2 gap-2">
        {STARTS.map((s) => (
          <Choice key={s} on={start === s} onClick={() => setStart(s)} accent="var(--accent-2)"><span className="text-sm font-semibold">{ARENAS[s].name}</span></Choice>
        ))}
      </div>
    </ScreenFrame>
  );
}
