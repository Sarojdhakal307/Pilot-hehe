"use client";

// The /admin dashboard. Reads /api/admin/* when a tab opens (no polling except the Live tab, which
// refreshes every 10 s while it is open). Lightweight charts in plain HTML: dark chart surface,
// one blue series by default, status colours with text labels for frame-rate bands.

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

const C = {
  page: "#0b0b0b", surface: "#191919", ink: "#efefef", ink2: "#9c9c9c", grid: "#303030", ring: "rgba(255,255,255,0.10)",
  s1: "#338ced", s2: "#e76624", good: "#0aac23", warn: "#fbb315", crit: "#dc3c3d",
};

const TABS = [
  ["overview", "Overview"], ["features", "Modes & features"], ["funnel", "Drop-off"], ["live", "Live"],
  ["performance", "Performance"], ["errors", "Errors"], ["players", "Players"], ["log", "Admin log"],
] as const;
type Tab = (typeof TABS)[number][0];

async function get<T>(path: string): Promise<T> {
  const r = await fetch(`/api/admin/${path}`, { credentials: "same-origin", cache: "no-store" });
  if (!r.ok) throw new Error(r.status === 403 ? "Forbidden" : `Error ${r.status}`);
  return (await r.json()) as T;
}

function useData<T>(path: string | null, refreshMs = 0): { data: T | null; error: string | null; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    const load = () => get<T>(path).then((d) => { if (live) { setData(d); setError(null); } }).catch((e: Error) => live && setError(e.message));
    load();
    const t = refreshMs ? setInterval(load, refreshMs) : null;
    return () => { live = false; if (t) clearInterval(t); };
  }, [path, refreshMs, n]);
  return { data, error, reload: () => setN((x) => x + 1) };
}

const fmt = (n: number) => n.toLocaleString("en-US");
const mins = (s: number) => (s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`);

function Panel({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg p-4" style={{ background: C.surface, boxShadow: `inset 0 0 0 1px ${C.ring}` }}>
      <h2 className="text-sm font-semibold" style={{ color: C.ink }}>{title}</h2>
      {note && <p className="mt-0.5 text-xs" style={{ color: C.ink2 }}>{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg p-4" style={{ background: C.surface, boxShadow: `inset 0 0 0 1px ${C.ring}` }}>
      <div className="text-xs" style={{ color: C.ink2 }}>{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums" style={{ color: C.ink }}>{value}</div>
      {sub && <div className="mt-0.5 text-xs" style={{ color: C.ink2 }}>{sub}</div>}
    </div>
  );
}

/** Horizontal bars, one series: label, bar, value. Hover shows the exact count and share. */
function BarList({ rows, empty = "No data yet." }: { rows: { key: string; n: number }[]; empty?: string }) {
  if (!rows.length) return <p className="text-xs" style={{ color: C.ink2 }}>{empty}</p>;
  const max = Math.max(...rows.map((r) => r.n), 1), total = rows.reduce((a, r) => a + r.n, 0);
  return (
    <table className="w-full text-xs" style={{ color: C.ink }}>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} title={`${r.key || "(none)"}: ${fmt(r.n)} (${Math.round((r.n / total) * 100)}%)`} className="hover:bg-white/5">
            <td className="w-40 truncate py-1 pr-2">{r.key || "(none)"}</td>
            <td className="py-1">
              <div className="h-2.5 rounded-r" style={{ width: `${Math.max(1, (r.n / max) * 100)}%`, background: C.s1 }} />
            </td>
            <td className="w-16 py-1 pl-2 text-right tabular-nums" style={{ color: C.ink2 }}>{fmt(r.n)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Legend({ items }: { items: [string, string][] }) {
  return (
    <div className="mb-2 flex flex-wrap gap-4 text-xs" style={{ color: C.ink2 }}>
      {items.map(([label, color]) => (
        <span key={label} className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: color }} />{label}</span>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- tabs

interface Overview {
  dau: number; wau: number; mau: number; newPlayers7: number; returning7: number; sessions7: number; avgSessionSecs: number;
  sendingLast5Min: number; online: number; days: { day: string; active: number; new: number }[];
}

/** One entry per calendar day from the first day with data to today (empty days as zero). */
function fillDays(src: Overview["days"]): Overview["days"] {
  if (!src.length) return [];
  const by = new Map(src.map((d) => [d.day, d]));
  const out: Overview["days"] = [];
  const end = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
  for (let t = new Date(src[0].day + "T00:00:00Z"); t <= end && out.length < 120; t.setUTCDate(t.getUTCDate() + 1)) {
    const day = t.toISOString().slice(0, 10);
    out.push(by.get(day) ?? { day, active: 0, new: 0 });
  }
  return out;
}

function DailyChart({ days: raw }: { days: Overview["days"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const days = fillDays(raw);
  if (!days.length) return <p className="text-xs" style={{ color: C.ink2 }}>No data yet.</p>;
  const max = Math.max(...days.map((d) => d.active), 1);
  const h = hover !== null ? days[hover] : null;
  return (
    <div>
      <Legend items={[["Active players", C.s1], ["New players", C.s2]]} />
      <div className="relative">
        <div className="flex h-40 items-end gap-[2px] border-b" style={{ borderColor: "#474747" }} onMouseLeave={() => setHover(null)}>
          {days.map((d, i) => (
            <div key={d.day} className="flex h-full flex-1 items-end gap-[1px]" onMouseEnter={() => setHover(i)} style={{ opacity: hover === null || hover === i ? 1 : 0.55 }}>
              <div className="flex-1 rounded-t-[3px]" style={{ height: `${(d.active / max) * 100}%`, background: C.s1 }} />
              <div className="flex-1 rounded-t-[3px]" style={{ height: `${(d.new / max) * 100}%`, background: C.s2 }} />
            </div>
          ))}
        </div>
        {h && (
          <div className="pointer-events-none absolute -top-2 right-0 rounded px-2 py-1 text-xs" style={{ background: C.page, color: C.ink, boxShadow: `0 0 0 1px ${C.ring}` }}>
            {h.day}: {fmt(h.active)} active, {fmt(h.new)} new
          </div>
        )}
      </div>
      <div className="mt-1 flex justify-between text-[11px]" style={{ color: C.ink2 }}><span>{days[0].day}</span><span>{days[days.length - 1].day}</span></div>
      <details className="mt-2 text-xs" style={{ color: C.ink2 }}>
        <summary className="cursor-pointer">Table view</summary>
        <table className="mt-1 w-full"><thead><tr><th className="text-left">Day</th><th className="text-right">Active</th><th className="text-right">New</th></tr></thead>
          <tbody>{days.slice().reverse().map((d) => <tr key={d.day}><td>{d.day}</td><td className="text-right tabular-nums">{d.active}</td><td className="text-right tabular-nums">{d.new}</td></tr>)}</tbody></table>
      </details>
    </div>
  );
}

function OverviewTab() {
  const { data, error } = useData<Overview>("overview");
  if (error) return <Err msg={error} />;
  if (!data) return <Loading />;
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Players today" value={fmt(data.dau)} sub={`${fmt(data.wau)} this week · ${fmt(data.mau)} in 30 days`} />
        <Stat label="New this week" value={fmt(data.newPlayers7)} sub={`${fmt(data.returning7)} returning`} />
        <Stat label="Sessions this week" value={fmt(data.sessions7)} sub={`average ${mins(data.avgSessionSecs)}`} />
        <Stat label="Online now" value={fmt(data.online)} sub={`in rooms · ${fmt(data.sendingLast5Min)} active in the last 5 min`} />
      </div>
      <Panel title="Daily players" note="Up to 90 days. The last 30 come from raw events, older days from the daily summary.">
        <DailyChart days={data.days} />
      </Panel>
    </div>
  );
}

function FeaturesTab() {
  const { data, error } = useData<{ modes: Row[]; features: Row[]; settings: Row[]; aircraft: Row[]; paints: Row[] }>("features");
  if (error) return <Err msg={error} />;
  if (!data) return <Loading />;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Panel title="Runs per mode" note="Last 30 days"><BarList rows={data.modes} /></Panel>
      <Panel title="Features used" note="Sessions that used each feature at least once"><BarList rows={data.features} /></Panel>
      <Panel title="Aircraft flown"><BarList rows={data.aircraft} /></Panel>
      <Panel title="Paints flown" note="Top 15"><BarList rows={data.paints} /></Panel>
      <Panel title="Settings changed" note="Which settings players change (names only, never values)"><BarList rows={data.settings} /></Panel>
    </div>
  );
}
type Row = { key: string; n: number };

function FunnelTab() {
  const { data, error } = useData<{ step: string; n: number }[]>("funnel");
  if (error) return <Err msg={error} />;
  if (!data) return <Loading />;
  const top = Math.max(data[0]?.n ?? 0, 1);
  return (
    <Panel title="Onboarding drop-off" note="Sessions in the last 30 days that reached each step">
      <table className="w-full text-xs" style={{ color: C.ink }}>
        <tbody>
          {data.map((s, i) => {
            const prev = i ? data[i - 1].n : s.n;
            return (
              <tr key={s.step} title={`${s.step}: ${fmt(s.n)} sessions`} className="hover:bg-white/5">
                <td className="w-48 py-1.5 pr-2">{s.step}</td>
                <td className="py-1.5"><div className="h-4 rounded-r" style={{ width: `${Math.max(1, (s.n / top) * 100)}%`, background: C.s1 }} /></td>
                <td className="w-20 py-1.5 pl-2 text-right tabular-nums">{fmt(s.n)}</td>
                <td className="w-28 py-1.5 pl-2 text-right" style={{ color: C.ink2 }}>{i ? `${prev ? Math.round((s.n / prev) * 100) : 0}% of previous` : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Panel>
  );
}

function LiveTab() {
  const { data, error } = useData<{ code: string; mode: string; phase: string; players: number; ageMin: number; public: boolean }[]>("live", 10_000);
  if (error) return <Err msg={error} />;
  if (!data) return <Loading />;
  return (
    <Panel title={`Open rooms: ${data.length}`} note="Straight from the game server's memory, refreshed every 10 s">
      {!data.length ? <p className="text-xs" style={{ color: C.ink2 }}>No rooms open.</p> : (
        <table className="w-full text-xs" style={{ color: C.ink }}>
          <thead style={{ color: C.ink2 }}><tr><th className="text-left">Room</th><th className="text-left">Mode</th><th className="text-left">Phase</th><th className="text-right">Players</th><th className="text-right">Open for</th><th className="text-right">Listed</th></tr></thead>
          <tbody>{data.map((r) => (
            <tr key={r.code} className="border-t" style={{ borderColor: C.grid }}>
              <td className="py-1 font-mono">{r.code}</td><td>{r.mode}</td><td>{r.phase}</td>
              <td className="text-right tabular-nums">{r.players}</td><td className="text-right tabular-nums">{r.ageMin} min</td><td className="text-right">{r.public ? "public" : "private"}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </Panel>
  );
}

const TIER_NAMES = ["Low", "Medium", "High", "Ultra", "Cinematic"];

function PerformanceTab() {
  const { data, error } = useData<{ load: { device: string; n: number; p50: number; p90: number }[]; fps: { device: string; tier: number; s60: number; s30: number; s0: number }[]; autoSteps: number; autoSessions: number }>("performance");
  if (error) return <Err msg={error} />;
  if (!data) return <Loading />;
  return (
    <div className="grid gap-4">
      <Panel title="Load time to menu" note="Last 30 days">
        {!data.load.length ? <p className="text-xs" style={{ color: C.ink2 }}>No data yet.</p> : (
          <table className="w-full text-xs" style={{ color: C.ink }}>
            <thead style={{ color: C.ink2 }}><tr><th className="text-left">Device</th><th className="text-right">Loads</th><th className="text-right">Median</th><th className="text-right">Slowest 10%</th></tr></thead>
            <tbody>{data.load.map((l) => <tr key={l.device}><td>{l.device}</td><td className="text-right tabular-nums">{fmt(l.n)}</td><td className="text-right tabular-nums">{(l.p50 / 1000).toFixed(1)} s</td><td className="text-right tabular-nums">{(l.p90 / 1000).toFixed(1)} s</td></tr>)}</tbody>
          </table>
        )}
      </Panel>
      <Panel title="Frame rate while playing" note={`Share of play time in each band, by device and quality. The game lowered quality on its own ${fmt(data.autoSteps)} times in ${fmt(data.autoSessions)} sessions.`}>
        <Legend items={[["60 fps", C.good], ["30–60 fps", C.warn], ["Under 30 fps", C.crit]]} />
        {!data.fps.length ? <p className="text-xs" style={{ color: C.ink2 }}>No data yet.</p> : (
          <table className="w-full text-xs" style={{ color: C.ink }}>
            <tbody>{data.fps.map((f) => {
              const t = Math.max(1, f.s60 + f.s30 + f.s0), pc = (v: number) => Math.round((v / t) * 100);
              return (
                <tr key={`${f.device}-${f.tier}`} title={`${f.device}, ${TIER_NAMES[f.tier] ?? f.tier}: 60 fps ${pc(f.s60)}% · 30–60 ${pc(f.s30)}% · under 30 ${pc(f.s0)}% (${fmt(t)} s)`} className="hover:bg-white/5">
                  <td className="w-44 py-1 pr-2">{f.device} · {TIER_NAMES[f.tier] ?? f.tier}</td>
                  <td className="py-1"><div className="flex h-3 gap-[2px]">
                    {[[f.s60, C.good], [f.s30, C.warn], [f.s0, C.crit]].map(([v, c], i) => (v as number) > 0 && <div key={i} className="first:rounded-l last:rounded-r" style={{ width: `${((v as number) / t) * 100}%`, background: c as string }} />)}
                  </div></td>
                  <td className="w-24 py-1 pl-2 text-right tabular-nums" style={{ color: C.ink2 }}>{pc(f.s60)}% at 60</td>
                </tr>
              );
            })}</tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}

function ErrorsTab() {
  const { data, error } = useData<{ kind: string; msg: string; n: number; sessions: number; first: string; last: string }[]>("errors");
  if (error) return <Err msg={error} />;
  if (!data) return <Loading />;
  return (
    <Panel title="Most frequent errors" note="Last 30 days. Message only; no stack traces, URLs or player data.">
      {!data.length ? <p className="text-xs" style={{ color: C.ink2 }}>No errors reported.</p> : (
        <table className="w-full text-xs" style={{ color: C.ink }}>
          <thead style={{ color: C.ink2 }}><tr><th className="text-left">Error</th><th className="text-right">Count</th><th className="text-right">Sessions</th><th className="text-right">First seen</th><th className="text-right">Last seen</th></tr></thead>
          <tbody>{data.map((e) => (
            <tr key={e.kind + e.msg} className="border-t align-top" style={{ borderColor: C.grid }}>
              <td className="py-1 pr-2"><span style={{ color: C.ink2 }}>{e.kind}</span> {e.msg}</td>
              <td className="text-right tabular-nums">{fmt(e.n)}</td><td className="text-right tabular-nums">{fmt(e.sessions)}</td>
              <td className="text-right">{e.first.slice(0, 10)}</td><td className="text-right">{e.last.slice(0, 16).replace("T", " ")}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </Panel>
  );
}

interface PlayerDetail {
  user: { id: string; name: string; email: string; created: string; lastSeen: string };
  sessions: { started: string; mins: number; device: string; events: number }[];
  modes: Row[];
  scores: { id: string; mode: string; score: number; at: string }[];
  races: { id: string; course: string; laps: number; timeMs: number; online: boolean; at: string }[];
}

function PlayersTab() {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ id: string; name: string; email: string; lastSeen: string }[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const detail = useData<PlayerDetail>(sel ? `player?id=${encodeURIComponent(sel)}` : null);
  const search = useCallback(async () => {
    setMsg(null);
    try { setResults(await get(`players?q=${encodeURIComponent(q)}`)); } catch (e) { setMsg((e as Error).message); }
  }, [q]);
  const remove = async (kind: "score" | "race", id: string) => {
    const reason = window.prompt("Reason for removing this entry (kept in the admin log):");
    if (reason === null) return;
    const r = await fetch("/api/admin/moderate", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, id, reason }) });
    setMsg(r.ok ? "Entry removed and logged." : `Couldn't remove it (${r.status}).`);
    detail.reload();
  };
  return (
    <div className="grid gap-4 md:grid-cols-[1fr_2fr]">
      <Panel title="Find a registered player" note="Guests only appear in totals. Searches are logged.">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void search(); }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or email" className="min-w-0 flex-1 rounded px-2 py-1 text-sm text-white" style={{ background: C.page, boxShadow: `inset 0 0 0 1px ${C.ring}` }} />
          <button className="rounded px-3 py-1 text-sm text-white" style={{ background: C.s1 }}>Search</button>
        </form>
        {msg && <p className="mt-2 text-xs" style={{ color: C.ink2 }}>{msg}</p>}
        <ul className="mt-3 grid gap-1 text-xs">
          {results?.length === 0 && <li style={{ color: C.ink2 }}>No players found.</li>}
          {results?.map((p) => (
            <li key={p.id}><button onClick={() => setSel(p.id)} className="w-full rounded px-2 py-1 text-left hover:bg-white/5" style={{ color: C.ink, background: sel === p.id ? "rgba(255,255,255,0.06)" : undefined }}>
              {p.name} <span style={{ color: C.ink2 }}>· {p.email} · seen {p.lastSeen.slice(0, 10)}</span>
            </button></li>
          ))}
        </ul>
      </Panel>
      <Panel title="Player">
        {!sel ? <p className="text-xs" style={{ color: C.ink2 }}>Pick a player.</p> : detail.error ? <Err msg={detail.error} /> : !detail.data ? <Loading /> : (
          <div className="grid gap-3 text-xs" style={{ color: C.ink }}>
            <div><b className="text-sm">{detail.data.user.name}</b> <span style={{ color: C.ink2 }}>{detail.data.user.email} · joined {detail.data.user.created.slice(0, 10)} · last seen {detail.data.user.lastSeen.slice(0, 16).replace("T", " ")}</span></div>
            <div><div className="mb-1" style={{ color: C.ink2 }}>Modes played (last 30 days)</div><BarList rows={detail.data.modes} /></div>
            <div><div className="mb-1" style={{ color: C.ink2 }}>Recent sessions</div>
              {detail.data.sessions.map((s) => <div key={s.started}>{s.started.slice(0, 16).replace("T", " ")} · {s.mins} min · {s.device} · {s.events} events</div>)}
              {!detail.data.sessions.length && <span style={{ color: C.ink2 }}>None in the last 30 days.</span>}</div>
            <div><div className="mb-1" style={{ color: C.ink2 }}>Leaderboard entries</div>
              {detail.data.scores.map((s) => <div key={`s${s.id}`} className="flex justify-between gap-2"><span>{s.mode}: {fmt(s.score)} · {s.at.slice(0, 10)}</span><button onClick={() => void remove("score", s.id)} className="underline" style={{ color: C.crit }}>Remove</button></div>)}
              {detail.data.races.map((r) => <div key={`r${r.id}`} className="flex justify-between gap-2"><span>{r.course} ×{r.laps}: {(r.timeMs / 1000).toFixed(2)} s {r.online ? "online" : "solo"} · {r.at.slice(0, 10)}</span><button onClick={() => void remove("race", r.id)} className="underline" style={{ color: C.crit }}>Remove</button></div>)}
              {!detail.data.scores.length && !detail.data.races.length && <span style={{ color: C.ink2 }}>None.</span>}</div>
          </div>
        )}
      </Panel>
    </div>
  );
}

function LogTab() {
  const { data, error } = useData<{ at: string; action: string; target: string | null; detail: unknown; admin: string | null }[]>("log");
  if (error) return <Err msg={error} />;
  if (!data) return <Loading />;
  return (
    <Panel title="Admin actions" note="Every search, player view and removal, newest first">
      {!data.length ? <p className="text-xs" style={{ color: C.ink2 }}>Nothing yet.</p> : (
        <table className="w-full text-xs" style={{ color: C.ink }}>
          <tbody>{data.map((l, i) => (
            <tr key={i} className="border-t" style={{ borderColor: C.grid }}>
              <td className="py-1 pr-2 tabular-nums" style={{ color: C.ink2 }}>{l.at.slice(0, 19).replace("T", " ")}</td><td>{l.admin ?? "?"}</td><td>{l.action}</td><td className="font-mono">{l.target}</td>
              <td style={{ color: C.ink2 }}>{l.detail && Object.keys(l.detail as object).length ? JSON.stringify(l.detail) : ""}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </Panel>
  );
}

const Loading = () => <p className="text-xs" style={{ color: C.ink2 }}>Loading…</p>;
const Err = ({ msg }: { msg: string }) => <p className="text-xs" style={{ color: C.crit }}>Couldn&apos;t load: {msg}</p>;

export function AdminDashboard() {
  const [tab, setTab] = useState<Tab>("overview");
  return (
    <div className="fixed inset-0 overflow-y-auto" style={{ background: C.page, color: C.ink }}>
      <div className="mx-auto max-w-6xl p-4 md:p-6">
        <header className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-lg font-semibold">Himal Jet · Admin</h1>
          <Link href="/" className="text-xs underline" style={{ color: C.ink2 }}>Back to the site</Link>
        </header>
        <nav className="mb-4 flex flex-wrap gap-1" aria-label="Dashboard sections">
          {TABS.map(([id, label]) => (
            <button key={id} onClick={() => setTab(id)} aria-current={tab === id ? "page" : undefined}
              className="rounded px-3 py-1.5 text-sm" style={{ background: tab === id ? C.surface : "transparent", color: tab === id ? C.ink : C.ink2, boxShadow: tab === id ? `inset 0 0 0 1px ${C.ring}` : undefined }}>
              {label}
            </button>
          ))}
        </nav>
        {tab === "overview" && <OverviewTab />}
        {tab === "features" && <FeaturesTab />}
        {tab === "funnel" && <FunnelTab />}
        {tab === "live" && <LiveTab />}
        {tab === "performance" && <PerformanceTab />}
        {tab === "errors" && <ErrorsTab />}
        {tab === "players" && <PlayersTab />}
        {tab === "log" && <LogTab />}
      </div>
    </div>
  );
}
