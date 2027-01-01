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
import { Icon } from "./icons";
import { MODE_META, PREVIEW_STARTS, START_NAME, startName } from "./meta";

const START_NOTE: Record<StartLocation, string> = {
  kathmandu: "Take off · 1,338 m", lukla: "Short strip · 2,845 m", "pokhara-air": "Airborne · lakes", "everest-air": "Airborne · Khumbu",
};
const STARTS = Object.keys(START_NAME) as StartLocation[];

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

function Choice({ on, onClick, children, accent }: { on: boolean; onClick: () => void; children: React.ReactNode; accent?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} className="choice" style={accent ? { ["--choice" as string]: accent } : undefined}>
      {children}
    </button>
  );
}

function StartChoice({ s, on, onClick, label }: { s: StartLocation; on: boolean; onClick: () => void; label?: string }) {
  const ground = s === "kathmandu" || s === "lukla";
  return (
    <Choice on={on} onClick={onClick}>
      <span className="flex items-center gap-2.5">
        <Icon name={ground ? "runway" : "cloud"} size={18} style={{ color: on ? "var(--accent-2)" : "var(--muted)" }} />
        <span className="min-w-0">
          <span className="block text-sm font-semibold leading-tight">{label ?? START_NAME[s]}</span>
          {!label && <span className="block text-xs" style={{ color: "var(--muted)" }}>{START_NOTE[s]}</span>}
        </span>
      </span>
    </Choice>
  );
}

const Cap = ({ children }: { children: React.ReactNode }) => <h3 className="ui-cap mb-2">{children}</h3>;

// ------------------------------------------------------------------ Explore

export function ExploreSelect({ settings, stats, onBack, onStartChange, onSolo, onTogether }: {
  settings: Settings; stats: Stats; onBack: () => void; onStartChange: (s: StartLocation) => void;
  /** Left out in the Real Nepal preview, which has no rooms and no runway for the tutorial. */
  onSolo: (start: StartLocation, tutorial: boolean) => void; onTogether?: (start: StartLocation) => void;
}) {
  const L = settings.language;
  const [tutorial, setTutorial] = useState(!settings.tutorialDone && !!onTogether);
  const start = settings.startLocation;
  return (
    <ScreenFrame title="Explore" icon="explore" accent={MODE_META.explore.color} kicker="Mode" onBack={onBack} backLabel={t("back", L)}
      footer={
        <div className="grid gap-2 sm:grid-cols-[1.2fr_1fr]">
          <button type="button" className="btn btn-primary h-13 text-base" onClick={() => onSolo(tutorial ? "kathmandu" : start, tutorial)}><Icon name="play" size={16} /> Fly solo</button>
          {onTogether && <button type="button" className="btn h-13" onClick={() => onTogether(start)}><Icon name="rooms" size={18} /> Explore with friends</button>}
        </div>
      }>
      <p className="mb-4 text-sm" style={{ color: "var(--muted)" }}>
        Fly anywhere over Nepal. Points flow while you fly: the lower you are above the ground, the bigger the multiplier. Golden beams mark the great himals.
        {onTogether ? <>Find all {HIMALS.length} for a big bonus. With friends, you can share a jet, fly in formation and talk on the radio.</>
          : "This preview covers Kathmandu to Everest, with seven of the ten. Flights here aren't saved."}
      </p>
      <div className="callout mb-5">
        <Icon name="peak" size={18} style={{ color: "var(--gold)" }} />
        <span><b className="ui-num">{stats.himalsDiscovered.length}/{HIMALS.length}</b> himals found</span>
        <span className="ml-auto" style={{ color: "var(--muted)" }}>Best <b className="ui-num" style={{ color: "var(--text)" }}>{stats.highScore.toLocaleString()}</b></span>
      </div>
      <Cap>{t("start", L)}</Cap>
      <div className="mb-5 grid grid-cols-2 gap-2">
        {onTogether ? STARTS.map((s) => <StartChoice key={s} s={s} on={start === s} onClick={() => onStartChange(s)} />)
          : PREVIEW_STARTS.map((s) => <StartChoice key={s} s={s} on={startName(start, true) === startName(s, true)} onClick={() => onStartChange(s)} label={startName(s, true)}/>)}
      </div>
      {onTogether && <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-[var(--radius)] border p-3" style={{ borderColor: "var(--border)" }}>
        <input type="checkbox" className="h-5 w-5 accent-[var(--accent)]" checked={tutorial} onChange={(e) => setTutorial(e.target.checked)} />
        <span className="text-sm font-semibold">{t("tutorialOffer", L)}</span>
      </label>}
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
    <ScreenFrame title="Strike" icon="strike" accent={MODE_META.strike.color} kicker="Story campaign" onBack={onBack} backLabel={t("back", L)} wide
      footer={
        <div className="grid gap-2 sm:grid-cols-[1.3fr_1fr_1fr]">
          <button type="button" className="btn btn-primary h-13 text-base" disabled={busy} onClick={() => onSolo(chapter, diff)}><Icon name="play" size={16} /> Fly solo</button>
          <button type="button" className="btn h-13" disabled={busy} onClick={() => onSquad(chapter, diff)}><Icon name="rooms" size={18} /> Lead a squad</button>
          <button type="button" className="btn h-13" disabled={busy} onClick={onJoin}><Icon name="join" size={18} /> Join a squad</button>
        </div>
      }>
      <p className="mb-4 text-sm leading-relaxed" style={{ color: "var(--muted)" }}><b style={{ color: "var(--text)" }}>{STORY.title}.</b> {STORY.intro}</p>
      <div className="grid gap-4 md:grid-cols-[1fr_1.1fr]">
        <div className="grid content-start gap-2">
          <Cap>Chapter</Cap>
          {CHAPTERS.map((c) => {
            const won = progress[c.start] ?? [];
            return (
              <Choice key={c.start} on={chapter === c.start} onClick={() => setChapter(c.start)}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-bold">{c.n}. {c.title}</span>
                  <span className="flex gap-0.5" aria-label={`Won on: ${won.map((d) => DIFFICULTY[d].label).join(", ") || "none yet"}`}>
                    {DIFFICULTIES.map((d) => (
                      <Icon key={d} name={won.includes(d) ? "starFill" : "star"} size={13} label={undefined}
                        style={{ color: won.includes(d) ? "var(--gold)" : "var(--muted)", opacity: won.includes(d) ? 1 : 0.45 }} />
                    ))}
                  </span>
                </div>
                <div className="field-label">{c.place} · {c.waves} waves · {c.hook}</div>
              </Choice>
            );
          })}
        </div>
        <div className="grid content-start gap-3">
          <div className="rounded-[var(--radius)] border p-4" style={{ background: "var(--panel-2)", borderColor: "var(--border)", boxShadow: `inset 3px 0 0 ${MODE_META.strike.color}` }}>
            <div className="ui-cap">Briefing · Chapter {ch.n}</div>
            <div className="mt-1 text-xl font-black">{ch.title}</div>
            <p className="mt-2 text-sm leading-relaxed">{ch.briefing}</p>
            <p className="field-label mt-2">
              {ch.waves} waves of {HOSTILE_FORCE.name} fighters over the {ARENAS[ch.start].name}. The <b>{ch.leader}</b> joins the final wave.
            </p>
          </div>
          <div>
            <Cap>Difficulty</Cap>
            <div className="grid grid-cols-3 gap-2">
              {DIFFICULTIES.map((d) => (
                <Choice key={d} on={diff === d} onClick={() => setDiff(d)}>
                  <span className="block text-center font-bold">{DIFFICULTY[d].label}</span>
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
    <ScreenFrame title="Dogfight" icon="dogfight" accent={MODE_META.dogfight.color} kicker="Online" onBack={onBack} backLabel={t("back", L)}
      footer={
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" className="btn btn-primary h-13 text-base" disabled={busy} onClick={onQuick}><Icon name="bolt" size={18} /> Quick match</button>
          <button type="button" className="btn h-13" disabled={busy} onClick={() => onCreate(start, teams)}><Icon name="plus" size={18} /> Create a room</button>
        </div>
      }>
      <p className="mb-4 text-sm" style={{ color: "var(--muted)" }}>
        Pilots against pilots over a Himalayan arena. Shot down? You&apos;re back in 4 seconds. Quick match drops you into an open team game, or starts one for others to join.
      </p>
      <Cap>Format</Cap>
      <div className="mb-5 grid gap-2 sm:grid-cols-2">
        <Choice on={teams} onClick={() => setTeams(true)}>
          <div className="font-bold"><span className="team-name" style={{ ["--team" as string]: TEAMS[0].css }}>{TEAMS[0].name}</span> vs <span className="team-name" style={{ ["--team" as string]: TEAMS[1].css }}>{TEAMS[1].name}</span></div>
          <div className="field-label">Two teams, first to {TEAM_KILLS} kills. Teammates show blue on the map and can&apos;t be hit.</div>
        </Choice>
        <Choice on={!teams} onClick={() => setTeams(false)}>
          <div className="font-bold">Free-for-all</div>
          <div className="field-label">Every jet for itself. First pilot (or crew) to {DOGFIGHT_KILLS} kills wins.</div>
        </Choice>
      </div>
      <Cap>Arena (for a new room)</Cap>
      <div className="grid grid-cols-2 gap-2">
        {STARTS.map((s) => <StartChoice key={s} s={s} on={start === s} onClick={() => setStart(s)} label={ARENAS[s].name} />)}
      </div>
    </ScreenFrame>
  );
}
