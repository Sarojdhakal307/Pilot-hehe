"use client";

// Pilot progression UI: rank insignia, XP bar, the Pilot screen (overview, achievements, passport,
// rewards) and the XP summary on the results screen.
import { useState } from "react";
import type { Settings } from "@/game/types";
import { PLACES } from "@/game/himals/himals";
import { SKINS, applyMod, type SkinId } from "@/game/aircraft/catalog";
import { levelFor, nextRank, rankFor } from "@/game/progression/levels";
import { ACHIEVEMENTS, GROUP_NAMES, achievementById, type Achievement, type AchievementContext, type AchievementGroup } from "@/game/progression/achievements";
import { BANNERS, MAX_BADGES, PAINT_LEVEL, TITLES, bannerById, bannerUnlocked, titleById } from "@/game/progression/cosmetics";
import type { Progress, ProgressResult } from "@/game/progression/progress";
import { ScreenFrame, Tabs } from "./common";
import { Icon, type IconName } from "./icons";
import { formatDuration } from "../device";
import { skinBackground } from "./hangar";

const fmt = (n: number) => Math.round(n).toLocaleString();
const date = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** Stripes on a shoulder board: 0 = thin, 1 = thick, 2 = broad band. Ranks 0..9. */
const STRIPES: number[][] = [[], [0], [1], [1, 1], [1, 0, 1], [1, 1, 1], [1, 1, 1, 1], [2], [2, 1], [2, 1, 1]];

/** Rank insignia, drawn: a shoulder board with gold stripes (a star from Air Commodore up). */
export function RankInsignia({ level, size = 28, title }: { level: number; size?: number; title?: string }) {
  const r = rankFor(level);
  // stack the stripes upwards from the bottom of the board, 1.6 apart
  const heights = (STRIPES[r.i] ?? []).map((s) => (s === 0 ? 1.4 : s === 1 ? 2.6 : 5));
  const tops = heights.map((h, k) => 21 - heights.slice(0, k + 1).reduce((a, b) => a + b, 0) - 1.6 * k);
  const bars = heights.map((h, k) => <rect key={k} x="6.5" y={tops[k]} width="11" height={h} rx="0.4" fill="var(--gold)" />);
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} role="img" aria-label={title ?? r.name} className="shrink-0">
      <path d="M5 22V6.5L12 2l7 4.5V22z" fill="color-mix(in srgb, var(--panel-2) 70%, #0b1222)" stroke="color-mix(in srgb, var(--gold) 70%, transparent)" strokeWidth="1" strokeLinejoin="round" />
      <circle cx="12" cy="6.4" r="1.1" fill="var(--gold)" />
      {bars}
      {r.i === 0 && <rect x="6.5" y="17.6" width="11" height="1.4" rx="0.4" fill="none" stroke="var(--gold)" strokeWidth="0.8" />}
      {r.i >= 7 && <path d="m12 8.6.9 1.9 2 .2-1.5 1.4.4 2-1.8-1-1.8 1 .4-2-1.5-1.4 2-.2z" fill="var(--gold)" />}
    </svg>
  );
}

export function XpBar({ xp, compact = false }: { xp: number; compact?: boolean }) {
  const l = levelFor(xp);
  const pct = Math.round(l.frac * 1000) / 10;
  return (
    <div className="w-full">
      <div className="pl-bar" role="progressbar" aria-valuemin={0} aria-valuemax={l.span || 1} aria-valuenow={l.into} aria-label={`Level ${l.level} progress`}>
        <i style={{ width: `${pct}%` }} />
      </div>
      {!compact && (
        <div className="mt-1 flex justify-between text-xs" style={{ color: "var(--muted)" }}>
          <span className="ui-num">{l.span ? `${fmt(l.into)} / ${fmt(l.span)} XP` : "Top level"}</span>
          {l.span > 0 && <span className="ui-num">{fmt(l.span - l.into)} to level {l.level + 1}</span>}
        </div>
      )}
    </div>
  );
}

/** The rank button in the main menu's footer. */
export function RankChip({ progress, onClick }: { progress: Progress; onClick: () => void }) {
  const l = levelFor(progress.xp), r = rankFor(l.level);
  return (
    <button type="button" className="mm-rank" onClick={onClick} aria-label={`Pilot profile: level ${l.level}, ${r.name}`}>
      <RankInsignia level={l.level} size={28} />
      <span className="min-w-0 text-left">
        <span className="flex items-baseline gap-1.5 leading-tight">
          <b className="ui-num text-[0.9rem] text-white">Lv {l.level}</b>
          <span className="mm-rankname truncate text-[0.72rem] text-white/80">{r.name}</span>
        </span>
        <span className="mt-1 block w-24"><XpBar xp={progress.xp} compact /></span>
      </span>
    </button>
  );
}

// ---------------------------------------------------------------- results

/** What a flight earned: XP lines, a level-up and new achievements. */
export function XpSummary({ result }: { result: ProgressResult }) {
  const { gain, levelBefore, levelAfter, earned, progress } = result;
  const up = levelAfter > levelBefore;
  const rankUp = rankFor(levelAfter).i > rankFor(levelBefore).i;
  if (gain.total <= 0 && !earned.length) return null;
  return (
    <section className="pl-xp mt-4" aria-label="Experience earned">
      <div className="flex items-center gap-3">
        <RankInsignia level={levelAfter} size={34} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="ui-cap">{up ? (rankUp ? "Promoted" : "Level up") : `Level ${levelAfter}`}</span>
            <span className="ui-num text-lg font-black" style={{ color: "var(--gold)" }}>+{fmt(gain.total)} XP</span>
          </div>
          {up && <div className="text-sm font-bold">Level {levelAfter} · {rankFor(levelAfter).name}</div>}
          <div className="mt-1.5"><XpBar xp={progress.xp} /></div>
        </div>
      </div>
      {gain.items.length > 0 && (
        <dl className="pl-lines mt-2">
          {gain.items.map((i) => (
            <div key={i.label}><dt>{i.label}</dt><dd className="ui-num">+{fmt(i.xp)}</dd></div>
          ))}
        </dl>
      )}
      {earned.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {earned.map((a) => (
            <span key={a.id} className="pl-earned"><Icon name={a.icon as IconName} size={14} /> {a.name}</span>
          ))}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- the Pilot screen

type PilotTab = "overview" | "achievements" | "passport" | "rewards";

export function PilotScreen({ settings, progress, ctx, account, verified, onEquip, onBack }: {
  settings: Settings; progress: Progress; ctx: AchievementContext;
  account: { name: string; guest: boolean } | null;
  /** The server's summary when signed in (null when signed out or offline). */
  verified: { level: number; xp: number; title: string } | null;
  onEquip: (change: Partial<Progress["equipped"]>) => void; onBack: () => void;
}) {
  const [tab, setTab] = useState<PilotTab>("overview");
  const earned = ACHIEVEMENTS.filter((a) => progress.achievements[a.id] !== undefined).length;
  const stamped = PLACES.filter((p) => progress.passport[p.id] !== undefined).length;
  return (
    <ScreenFrame title="Pilot" icon="user" kicker="Logbook and rewards" onBack={onBack} backLabel="Back" wide>
      <ProfileCard progress={progress} account={account} />
      <div className="mt-4">
        <Tabs<PilotTab> value={tab} onChange={setTab} tabs={[
          ["overview", "Overview"], ["achievements", `Achievements ${earned}/${ACHIEVEMENTS.length}`],
          ["passport", `Passport ${stamped}/${PLACES.length}`], ["rewards", "Rewards"],
        ]} />
      </div>
      {tab === "overview" && <Overview progress={progress} settings={settings} account={account} verified={verified} />}
      {tab === "achievements" && <Achievements progress={progress} ctx={ctx} />}
      {tab === "passport" && <Passport progress={progress} settings={settings} />}
      {tab === "rewards" && <Rewards progress={progress} settings={settings} verified={verified} signedIn={!!account} onEquip={onEquip} />}
    </ScreenFrame>
  );
}

function ProfileCard({ progress, account }: { progress: Progress; account: { name: string; guest: boolean } | null }) {
  const l = levelFor(progress.xp), r = rankFor(l.level), nr = nextRank(l.level);
  const banner = bannerById.get(progress.equipped.banner) ?? BANNERS[0];
  const title = titleById.get(progress.equipped.title)?.name ?? "Rookie";
  const badges = progress.equipped.badges.map((id) => achievementById.get(id)).filter((a): a is Achievement => !!a);
  return (
    <div className="pl-card" style={{ background: banner.css }}>
      <div className="pl-card-in">
        <RankInsignia level={l.level} size={52} />
        <div className="min-w-0 flex-1">
          <div className="pl-cap">{title}</div>
          <div className="truncate text-xl font-black leading-tight text-white">{account?.name ?? "Pilot"}</div>
          <div className="text-sm text-white/85">Level {l.level} · {r.name}</div>
        </div>
        {badges.length > 0 && (
          <div className="flex gap-1.5" aria-label="Badges">
            {badges.map((a) => <span key={a.id} className="pl-badge" title={a.name}><Icon name={a.icon as IconName} size={17} label={a.name} /></span>)}
          </div>
        )}
      </div>
      <div className="pl-card-foot">
        <XpBar xp={progress.xp} />
        <div className="mt-1 text-xs text-white/75">{nr ? `${nr.name} at level ${nr.from}` : "Highest rank"} · {fmt(progress.xp)} XP total</div>
      </div>
    </div>
  );
}

function Overview({ progress, settings, account, verified }: {
  progress: Progress; settings: Settings; account: { name: string; guest: boolean } | null; verified: { level: number; xp: number; title: string } | null;
}) {
  const r = progress.records, ft = settings.units.alt === "ft", mph = settings.units.speed === "mph";
  const alt = (m: number) => (m ? (ft ? `${fmt(m * 3.281)} ft` : `${fmt(m)} m`) : "—");
  const hours = r.airtime / 3600;
  const rows: Array<[string, string]> = [
    ["Flights", fmt(progress.flights)],
    ["Longest flight", r.longestFlight ? formatDuration(r.longestFlight) : "—"],
    ["Top speed", r.topSpeed ? (mph ? `${fmt(r.topSpeed * 0.621)} mph` : `${fmt(r.topSpeed)} km/h`) : "—"],
    ["Lowest pass, no crash", alt(r.lowestPass)],
    ["Highest above ground", alt(r.highestAgl)],
    ["Softest touchdown", r.softestLanding ? `${r.softestLanding.toFixed(2)} m/s` : "—"],
    ["Landings · smooth", `${fmt(progress.landings.total)} · ${fmt(progress.landings.smooth)}`],
    ["Missions completed", fmt(progress.missions)],
    ["Races finished · podiums · wins", `${fmt(progress.races.finished)} · ${fmt(progress.races.podiums)} · ${fmt(progress.races.wins)}`],
    ["Battles · kills · best", `${fmt(progress.battles.played)} · ${fmt(progress.battles.kills)} · ${fmt(r.mostKills)}`],
  ];
  return (
    <div className="grid gap-4 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]">
      <div>
        <div className="ui-cap">Flight hours</div>
        <div className="ui-num text-4xl font-black leading-none">{hours < 10 ? hours.toFixed(1) : fmt(hours)}<span className="ml-1 text-base font-bold" style={{ color: "var(--muted)" }}>h</span></div>
        <div className="field-label mt-1">{formatDuration(r.airtime)} in the air</div>
        <div className="callout mt-4 items-start text-[0.8rem]">
          <Icon name="shield" size={18} style={{ color: "var(--accent-2)", flexShrink: 0 }} />
          <span>
            {verified
              ? <>Online, refereed by the server: <b>level {verified.level}</b>, {fmt(verified.xp)} XP. Other pilots see this level.</>
              : account ? "Online progress loads when the server is reachable."
              : "Progress is saved in this browser. Sign in to carry online progress to other devices."}
          </span>
        </div>
      </div>
      <dl className="pl-spec">
        {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="ui-num">{v}</dd></div>)}
      </dl>
    </div>
  );
}

function Achievements({ progress, ctx }: { progress: Progress; ctx: AchievementContext }) {
  const groups = Object.keys(GROUP_NAMES) as AchievementGroup[];
  return (
    <div className="grid gap-5">
      {groups.map((g) => (
        <section key={g}>
          <h3 className="ui-cap mb-1.5">{GROUP_NAMES[g]}</h3>
          <ul className="pl-list">
            {ACHIEVEMENTS.filter((a) => a.group === g).map((a) => {
              const at = progress.achievements[a.id];
              const m = at === undefined ? a.meter?.(progress, ctx) : undefined;
              return (
                <li key={a.id} className={at !== undefined ? "on" : ""}>
                  <span className="pl-ach-icon" aria-hidden><Icon name={a.icon as IconName} size={18} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold leading-tight">{a.name}</span>
                    <span className="block text-[0.8rem]" style={{ color: "var(--muted)" }}>{a.how}</span>
                    {m && m[0] > 0 && <span className="pl-meter mt-1.5" aria-label={`${m[0]} of ${m[1]}`}><i style={{ width: `${Math.min(100, (m[0] / m[1]) * 100)}%` }} /></span>}
                  </span>
                  <span className="ui-num shrink-0 text-right text-xs" style={{ color: "var(--muted)" }}>
                    {at !== undefined ? <><Icon name="check" size={14} className="inline-block align-[-2px]" style={{ color: "var(--good)" }} /> {date(at)}</> : m ? `${m[0]}/${m[1]}` : "Locked"}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Passport({ progress, settings }: { progress: Progress; settings: Settings }) {
  const ft = settings.units.alt === "ft";
  const ne = settings.language === "ne";
  return (
    <div>
      <p className="field-label mb-3">A stamp for every himal and landmark you fly past. Starting on a runway counts once you are airborne.</p>
      <ul className="pl-stamps">
        {PLACES.map((p) => {
          const at = progress.passport[p.id];
          return (
            <li key={p.id} className={at !== undefined ? "on" : ""}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="ui-cap">{p.kind === "himal" ? "Himal" : "Landmark"}</div>
                  <div className="truncate font-bold leading-tight">{ne ? p.nameNe : p.name}</div>
                  <div className="ui-num text-xs" style={{ color: "var(--muted)" }}>{ft ? `${fmt(p.height * 3.281)} ft` : `${fmt(p.height)} m`}</div>
                </div>
                <span className="pl-stamp" aria-hidden><Icon name={p.kind === "himal" ? "peak" : "map"} size={18} /></span>
              </div>
              <div className="ui-num mt-2 text-[0.72rem]" style={{ color: at !== undefined ? "var(--text)" : "var(--muted)" }}>{at !== undefined ? `Stamped ${date(at)}` : "Not yet visited"}</div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Rewards({ progress, settings, verified, signedIn, onEquip }: {
  progress: Progress; settings: Settings; verified: { level: number; xp: number; title: string } | null; signedIn: boolean;
  onEquip: (change: Partial<Progress["equipped"]>) => void;
}) {
  const level = levelFor(progress.xp).level;
  const badges = progress.equipped.badges;
  const earned = ACHIEVEMENTS.filter((a) => progress.achievements[a.id] !== undefined);
  const toggleBadge = (id: string) => onEquip({ badges: badges.includes(id) ? badges.filter((b) => b !== id) : [...badges, id].slice(-MAX_BADGES) });
  const paints = Object.entries(PAINT_LEVEL) as Array<[SkinId, number]>;
  return (
    <div className="grid gap-6">
      <section>
        <h3 className="ui-cap mb-1">Callsign title</h3>
        <p className="field-label mb-2">
          {signedIn ? `Shown next to your name in rooms once your online level has earned it${verified ? ` (online level ${verified.level})` : ""}.` : "Shown on your profile. Sign in to show it to other pilots."}
        </p>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {TITLES.map((t) => {
            const open = level >= t.level, on = progress.equipped.title === t.id;
            return (
              <button key={t.id} type="button" className="choice" aria-pressed={on} disabled={!open} onClick={() => onEquip({ title: t.id })}
                style={!open ? { opacity: 0.55, cursor: "not-allowed" } : undefined}>
                <span className="block text-sm font-bold leading-tight">{t.name}</span>
                <span className="ui-num block text-[0.72rem]" style={{ color: "var(--muted)" }}>{open ? (on ? "Shown" : `Level ${t.level}`) : `Unlocks at level ${t.level}`}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section>
        <h3 className="ui-cap mb-2">Profile banner</h3>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {BANNERS.map((b) => {
            const open = bannerUnlocked(b, progress), on = progress.equipped.banner === b.id;
            const req = "level" in b.req ? `Level ${b.req.level}` : achievementById.get(b.req.achievement)?.name ?? "";
            return (
              <button key={b.id} type="button" className="choice p-1.5" aria-pressed={on} disabled={!open} onClick={() => onEquip({ banner: b.id })}
                style={!open ? { opacity: 0.55, cursor: "not-allowed" } : undefined}>
                <span className="block h-10 rounded-md" style={{ background: b.css }} aria-hidden />
                <span className="mt-1 block px-1 text-sm font-bold leading-tight">{b.name}</span>
                <span className="block px-1 text-[0.72rem]" style={{ color: "var(--muted)" }}>{open ? (on ? "In use" : "Unlocked") : req}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section>
        <h3 className="ui-cap mb-1">Badges</h3>
        <p className="field-label mb-2">Pick up to {MAX_BADGES} achievements to wear on your profile card.</p>
        {earned.length === 0 ? <p className="field-label">Earn an achievement first.</p> : (
          <div className="flex flex-wrap gap-1.5">
            {earned.map((a) => (
              <button key={a.id} type="button" className="btn min-h-[44px] px-3 text-sm" aria-pressed={badges.includes(a.id)} onClick={() => toggleBadge(a.id)}>
                <Icon name={a.icon as IconName} size={16} /> {a.name}
              </button>
            ))}
          </div>
        )}
      </section>

      <section>
        <h3 className="ui-cap mb-1">Earned paints</h3>
        <p className="field-label mb-2">Pick them in the hangar. In online rooms other pilots see them once your online level has earned them.</p>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
          {paints.map(([id, need]) => {
            const open = level >= need;
            return (
              <div key={id} className="callout" style={!open ? { opacity: 0.6 } : undefined}>
                <span className="h-9 w-9 shrink-0 rounded-md border" style={{ background: skinBackground(applyMod(SKINS[id], settings.paintMods[id])), borderColor: "var(--border)" }} aria-hidden />
                <span className="min-w-0">
                  <span className="block font-bold leading-tight">{SKINS[id].name}</span>
                  <span className="ui-num block text-[0.72rem]" style={{ color: "var(--muted)" }}>{open ? "Unlocked" : `Level ${need}`}</span>
                </span>
              </div>
            );
          })}
        </div>
      </section>
      <p className="field-label">Rewards are cosmetic. Nothing here changes how a jet flies or fights.</p>
    </div>
  );
}
