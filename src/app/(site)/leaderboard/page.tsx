import type { Metadata } from "next";
import Link from "next/link";
import { COURSES, COURSE_IDS, clampLaps } from "@/game/race/courses";
import { dbConfigured, dbReady } from "@/server/db";
import { raceBoard, scoreBoard, validCourse, type BoardRow, type ScoreMode } from "@/server/results";

export const metadata: Metadata = {
  title: "Leaderboard · Himal Jet",
  description: "The fastest pilots on every Himal Jet race course, and the best score-attack and mission runs.",
};

type Search = Promise<{ [key: string]: string | string[] | undefined }>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const SCORE_TABS: Array<[ScoreMode, string, string]> = [
  ["score", "Score attack", "Highest single run. Fly low and fast for the multiplier."],
  ["mission", "Mission", "Best run that went looking for all the great himals."],
];

export default async function Leaderboard({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  const mode = one(q.mode);
  const scoreMode = SCORE_TABS.find(([m]) => m === mode)?.[0] ?? null;
  const course = scoreMode ? null : (validCourse(one(q.course)) ?? "phewa");
  const def = course ? COURSES[course] : null;
  const laps = def ? clampLaps(def, Number(one(q.laps) ?? def.defaultLaps)) : 0;

  let rows: BoardRow[] | null = null;
  let offline = false;
  if (!dbConfigured()) offline = true;
  else {
    try {
      if (!(await dbReady())) offline = true;
      else rows = scoreMode ? await scoreBoard(scoreMode) : await raceBoard(course!, laps);
    } catch {
      offline = true;
    }
  }

  return (
    <div className="site-page">
      <div className="site-wrap">
        <p className="site-eyebrow">Hall of fame</p>
        <h1 className="mt-3 text-4xl font-black tracking-tight sm:text-5xl">Leaderboard</h1>
        <p className="mt-3 max-w-2xl text-[var(--muted)]">Each pilot’s personal best. Race times count from solo time trials and online races. Updated live.</p>

        <div className="mt-10 grid gap-8 lg:grid-cols-[17rem_1fr]">
          <nav aria-label="Boards" className="grid content-start gap-6">
            <div>
              <div className="site-eyebrow mb-2">Race courses</div>
              <div className="grid gap-1">
                {COURSE_IDS.map((id) => (
                  <Link key={id} href={`/leaderboard?course=${id}`} className="site-tab" aria-current={course === id ? "page" : undefined}>
                    <span>{COURSES[id].name}</span>
                    <span className={`site-diff site-diff-${COURSES[id].difficulty}`}>{COURSES[id].difficulty}</span>
                  </Link>
                ))}
              </div>
            </div>
            <div>
              <div className="site-eyebrow mb-2">Scores</div>
              <div className="grid gap-1">
                {SCORE_TABS.map(([m, label]) => (
                  <Link key={m} href={`/leaderboard?mode=${m}`} className="site-tab" aria-current={scoreMode === m ? "page" : undefined}>{label}</Link>
                ))}
              </div>
            </div>
          </nav>

          <section className="site-card p-0" aria-live="polite">
            <header className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 px-6 py-5">
              <div>
                <h2 className="text-2xl font-black">{def ? def.name : SCORE_TABS.find(([m]) => m === scoreMode)![1]}</h2>
                <p className="mt-1 text-sm text-[var(--muted)]">{def ? def.blurb : SCORE_TABS.find(([m]) => m === scoreMode)![2]}</p>
              </div>
              {def && def.loop && (
                <div className="flex gap-1" role="group" aria-label="Laps">
                  {[1, 2, 3, 4, 5].filter((n) => clampLaps(def, n) === n).map((n) => (
                    <Link key={n} href={`/leaderboard?course=${course}&laps=${n}`} className="site-chip site-chip-link" aria-current={laps === n ? "page" : undefined}>
                      {n} lap{n > 1 ? "s" : ""}
                    </Link>
                  ))}
                </div>
              )}
            </header>

            {offline ? (
              <Empty title="Leaderboards are offline" body="This server isn't connected to its database right now. Flights still work, so try again in a moment." />
            ) : !rows?.length ? (
              <Empty title="No times yet" body={def ? `Be the first name on ${def.name}. Fly a time trial while signed in, or win an online race.` : "Fly a run while signed in to claim the top spot."} />
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs tracking-wider text-[var(--muted)] uppercase">
                    <th scope="col" className="w-16 px-6 py-3 font-semibold">#</th>
                    <th scope="col" className="py-3 font-semibold">Pilot</th>
                    <th scope="col" className="px-6 py-3 text-right font-semibold">{def ? "Time" : "Score"}</th>
                    <th scope="col" className="hidden px-6 py-3 text-right font-semibold sm:table-cell">When</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.userId} className={`site-lbrow ${r.rank <= 3 ? `is-top is-top-${r.rank}` : ""}`}>
                      <td className="px-6 py-3 font-black tabular-nums">{r.rank <= 3 ? ["🥇", "🥈", "🥉"][r.rank - 1] : r.rank}</td>
                      <td className="py-3">
                        <span className="inline-flex items-center gap-2">
                          <span className="h-2.5 w-2.5 rounded-full" style={{ background: `#${r.color.toString(16).padStart(6, "0")}` }} />
                          <span className="font-semibold">{r.name}</span>
                          {r.guest && <span className="site-chip">guest</span>}
                        </span>
                      </td>
                      <td className="px-6 py-3 text-right font-mono font-bold tabular-nums">{def ? fmtTime(r.value) : r.value.toLocaleString("en")}</td>
                      <td className="hidden px-6 py-3 text-right text-[var(--muted)] sm:table-cell">{ago(r.at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>

        <div className="mt-10 flex flex-wrap items-center gap-4">
          <a href="/play" className="site-btn site-btn-primary">Set a time <span aria-hidden>→</span></a>
          <span className="text-sm text-[var(--muted)]">Times are checked against the flight model: anything impossibly fast is thrown out.</span>
        </div>
      </div>
    </div>
  );
}

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="grid place-items-center px-6 py-20 text-center">
      <div className="site-icon" aria-hidden>◎</div>
      <h3 className="mt-4 text-lg font-bold">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-[var(--muted)]">{body}</p>
    </div>
  );
}

function fmtTime(ms: number): string {
  const m = Math.floor(ms / 60000), s = Math.floor((ms % 60000) / 1000), t = ms % 1000;
  return `${m}:${String(s).padStart(2, "0")}.${String(t).padStart(3, "0")}`;
}

function ago(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString("en", { year: "numeric", month: "short", day: "numeric" });
}
