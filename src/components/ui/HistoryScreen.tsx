"use client";

import { useState } from "react";
import type { FlightRecord, Settings, Stats } from "@/game/types";
import { HIMALS } from "@/game/himals/himals";
import { t } from "../i18n";
import { ScreenFrame, ConfirmDialog } from "./common";
import { formatDuration } from "../device";
import { Icon, type IconName } from "./icons";
import { REPLAY_BUDGET, type ReplayMeta } from "@/game/replay/tape";

const MODE_NAME: Record<string, string> = { mission: "Mission", score: "Score", free: "Free flight", race: "Race", strike: "Strike", dogfight: "Dogfight" };

/** Replays kept in this browser: play or delete. */
function SavedReplays({ replays, onPlay, onDelete }: { replays: ReplayMeta[]; onPlay: (m: ReplayMeta) => void; onDelete: (m: ReplayMeta) => void }) {
  const used = replays.reduce((s, m) => s + m.size, 0);
  return (
    <section className="mb-5" aria-labelledby="saved-replays">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h3 id="saved-replays" className="ui-cap">Saved replays</h3>
        <span className="field-label tabular-nums">{Math.round((used / REPLAY_BUDGET) * 100)}% of replay space used</span>
      </div>
      {replays.length === 0 ? (
        <p className="text-sm" style={{ color: "var(--muted)" }}>None yet. Watch a replay after a flight and choose Save. Replays stay in this browser.</p>
      ) : (
        <ul className="grid gap-1.5">
          {replays.map((m) => (
            <li key={m.id} className="flex items-center gap-3 rounded-xl px-3 py-2" style={{ background: "var(--panel-2)" }}>
              <Icon name="film" size={18} style={{ color: "var(--muted)" }} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{MODE_NAME[m.mode] ?? m.mode} · {m.label}</span>
                <span className="field-label tabular-nums">{new Date(m.at).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })} · {formatDuration(m.duration)}</span>
              </span>
              <button type="button" className="btn btn-primary min-h-[44px] px-3" onClick={() => onPlay(m)} aria-label={`Play replay: ${m.label}`}><Icon name="play" size={15} /> Play</button>
              <button type="button" className="btn min-h-[44px] px-3" onClick={() => onDelete(m)} aria-label={`Delete replay: ${m.label}`}><Icon name="trash" size={17} /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ScoreChart({ flights, best }: { flights: FlightRecord[]; best: number }) {
  const data = flights.slice(-30);
  if (data.length < 2) return null;
  const W = 600, H = 140, pad = 8;
  const max = Math.max(best, ...data.map((f) => f.score), 1);
  const x = (i: number) => pad + (i / (data.length - 1)) * (W - pad * 2);
  const y = (v: number) => H - pad - (v / max) * (H - pad * 2);
  const path = data.map((f, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(f.score).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-36 w-full" role="img" aria-label={`Scores of the last ${data.length} flights`}>
      <line x1={pad} x2={W - pad} y1={y(best)} y2={y(best)} stroke="var(--gold)" strokeDasharray="5 4" strokeWidth="1.5" />
      <text x={W - pad} y={y(best) - 4} textAnchor="end" fontSize="11" fill="var(--gold)">best {best.toLocaleString()}</text>
      <path d={`${path} L${x(data.length - 1)},${H - pad} L${x(0)},${H - pad} Z`} fill="color-mix(in srgb, var(--accent) 18%, transparent)" />
      <path d={path} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinejoin="round" />
      {data.map((f, i) => (
        <circle key={f.id} cx={x(i)} cy={y(f.score)} r={f.score === best ? 5 : 3} fill={f.score === best ? "var(--gold)" : f.outcome === "crashed" ? "var(--warn)" : "var(--good)"} />
      ))}
    </svg>
  );
}

export function HistoryScreen({ settings, stats, history, onBack, onClear, replays, onPlayReplay, onDeleteReplay }: {
  settings: Settings; stats: Stats; history: FlightRecord[]; onBack: () => void; onClear: () => void;
  replays?: ReplayMeta[]; onPlayReplay?: (m: ReplayMeta) => void; onDeleteReplay?: (m: ReplayMeta) => void;
}) {
  const L = settings.language;
  const [confirm, setConfirm] = useState(false);
  const ft = settings.units.alt === "ft", mph = settings.units.speed === "mph";
  const sorted = [...history].reverse();
  const outcomeIcon: Record<FlightRecord["outcome"], IconName> = { crashed: "close", landed: "runway", completed: "peak", ended: "stop", timeup: "history" };
  return (
    <ScreenFrame title={t("history", L)} icon="history" onBack={onBack} backLabel={t("back", L)} wide>
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          [t("best", L), stats.highScore.toLocaleString()],
          [t("flights", L), String(stats.flights)],
          [t("totalTime", L), formatDuration(stats.totalFlightTime)],
          [t("discovered", L), `${stats.himalsDiscovered.length}/${HIMALS.length}`],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl p-3" style={{ background: "var(--panel-2)" }}>
            <div className="field-label">{k}</div>
            <div className="text-xl font-black tabular-nums">{v}</div>
          </div>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap gap-1.5">
        {HIMALS.map((h) => {
          const got = stats.himalsDiscovered.includes(h.id);
          return (
            <span key={h.id} className="rounded-full px-2.5 py-1 text-xs font-semibold"
              style={{ background: got ? "color-mix(in srgb, var(--good) 22%, transparent)" : "var(--panel-2)", color: got ? "var(--text)" : "var(--muted)" }}>
              {got ? "▲" : "△"} {h.name}
            </span>
          );
        })}
      </div>
      {replays && onPlayReplay && onDeleteReplay && <SavedReplays replays={replays} onPlay={onPlayReplay} onDelete={onDeleteReplay} />}
      <ScoreChart flights={history} best={stats.highScore} />
      {sorted.length === 0 ? (
        <p className="py-8 text-center" style={{ color: "var(--muted)" }}>{t("noFlights", L)}</p>
      ) : (
        <div className="mt-2 overflow-x-auto" style={{ touchAction: "pan-x pan-y" }}>
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="text-left" style={{ color: "var(--muted)" }}>
                <th className="py-2 font-semibold">Date</th><th className="font-semibold">Mode</th><th className="text-right font-semibold">{t("score", L)}</th>
                <th className="text-right font-semibold">{t("duration", L)}</th><th className="text-right font-semibold">Max</th>
                <th className="text-right font-semibold">AGL low/high</th><th className="text-right font-semibold">{t("himals", L)}</th><th />
              </tr>
            </thead>
            <tbody>
              {sorted.map((f) => (
                <tr key={f.id} className="border-t" style={{ borderColor: "var(--border)" }}>
                  <td className="py-2">{new Date(f.date).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}</td>
                  <td>{f.mode === "mission" ? "Mission" : f.mode === "score" ? "Score" : "Free"}</td>
                  <td className="text-right font-bold tabular-nums">
                    {f.score.toLocaleString()} {f.score === stats.highScore && f.mode !== "free" && f.score > 0 && <Icon name="trophy" size={14} label="Personal best" className="inline-block align-[-2px]" style={{ color: "var(--gold)" }} />}
                  </td>
                  <td className="text-right tabular-nums">{formatDuration(f.duration)}</td>
                  <td className="text-right tabular-nums">{mph ? `${Math.round(f.maxSpeed * 0.621)} mph` : `${f.maxSpeed} km/h`}</td>
                  <td className="text-right tabular-nums">{ft ? `${Math.round(f.minAgl * 3.281)}/${Math.round(f.maxAgl * 3.281)} ft` : `${f.minAgl}/${f.maxAgl} m`}</td>
                  <td className="text-right tabular-nums">{f.himals.length}</td>
                  <td className="pl-2 text-right" title={f.outcome}><Icon name={outcomeIcon[f.outcome]} size={16} label={f.outcome} className="ml-auto" style={{ color: f.outcome === "crashed" ? "var(--warn)" : "var(--muted)" }} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {history.length > 0 && <button type="button" className="btn mt-4" onClick={() => setConfirm(true)}><Icon name="trash" size={17} /> {t("clearHistory", L)}</button>}
      {confirm && (
        <ConfirmDialog text={t("confirmClear", L)} confirmLabel={t("confirm", L)} cancelLabel={t("cancel", L)}
          onCancel={() => setConfirm(false)} onConfirm={() => { setConfirm(false); onClear(); }} />
      )}
    </ScreenFrame>
  );
}
