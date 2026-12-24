import type { Metadata } from "next";
import Link from "next/link";
import { Himalaya, JetGlyph } from "@/components/site/Himalaya";
import { COURSES, COURSE_IDS } from "@/game/race/courses";
import { HIMALS } from "@/game/himals/himals";
import { COMBAT_WAVES, DOGFIGHT_KILLS, FLARES, GUN, MISSILE } from "@/game/combat/weapons";
import { MAX_PLAYERS } from "@/game/net/protocol";

export const metadata: Metadata = {
  title: "Himal Jet: fly a fighter jet over Nepal",
  description:
    "A free browser flight game over a real-elevation map of Nepal. Race through the Kali Gandaki gorge, fly two-seat crews with voice chat, and defend the valleys against a hostile air force with friends.",
  openGraph: {
    title: "Himal Jet: fly a fighter jet over Nepal",
    description: "Races, co-op air combat, dogfights, two-seat crews and squad voice, over real Himalayan terrain. Plays in the browser.",
    type: "website",
  },
};

const EVEREST = HIMALS.find((h) => h.id === "everest")?.height ?? 8849;
const PEAKS = HIMALS.filter((h) => h.kind === "himal").sort((a, b) => b.height - a.height);
const MIN_PEAK = 7000;

const FEATURES: Array<{ icon: string; title: string; body: string }> = [
  { icon: "⛰", title: "Real Nepal terrain", body: "Every ridge and valley comes from satellite elevation data. Summit heights are true to the metre. Distances are compressed so a flight takes minutes, not hours." },
  { icon: "✈", title: "A jet that feels heavy", body: "Lift, drag, stalls, G-load and afterburner, with a HUD, cockpit, chase and cinematic views. Keep your speed up and watch the G meter." },
  { icon: "◎", title: "Races through the gorges", body: `${COURSE_IDS.length} courses, from a gentle loop over Phewa Lake to a run up the Khumbu and over Sagarmatha. Race the clock alone or up to ${MAX_PLAYERS} pilots live.` },
  { icon: "⚔", title: "Co-op strike", body: `Fly with friends against the fictional Black Talon air force. Survive ${COMBAT_WAVES} waves of bandits that get faster, turn harder and start firing missiles.` },
  { icon: "✦", title: "Dogfight", body: `Free-for-all over a Himalayan arena. The first pilot to ${DOGFIGHT_KILLS} kills wins. Gun hits are checked on the server with lag compensation, so fair hits count.` },
  { icon: "⇄", title: "Two-seat crews", body: "Climb into a friend's back seat as weapons officer. Swap pilot and gunner roles in mid-air with one key. Control hands over smoothly, at full speed." },
  { icon: "≡", title: "Formation autopilot", body: "Lock onto a lead jet and the autopilot holds your slot on the wing, right or left, near or far. Move the stick to break away at any time." },
  { icon: "◉", title: "Squad voice", body: "A crew intercom, an open channel for your formation, and a push-to-talk radio that crackles more with distance. A relay server keeps voice working on strict networks." },
  { icon: "▣", title: "Plays on anything", body: "Keyboard, mouse, gamepad or touch with tilt steering. Graphics quality adjusts to your device. Install it like an app and fly offline after the first visit." },
];

export default function Home() {
  return (
    <>
      {/* ---------- hero ---------- */}
      <section className="site-hero">
        <Himalaya className="site-hero-art" />
        <div className="site-hero-jet" aria-hidden>
          <span className="site-contrail" />
          <JetGlyph className="site-jet" />
        </div>
        <div className="site-hero-shade" aria-hidden />
        <div className="site-wrap relative z-10 flex min-h-[100svh] flex-col justify-center pt-24 pb-36">
          <p className="site-eyebrow site-rise" style={{ animationDelay: "0.05s" }}>Free · runs in your browser · नेपाली / English</p>
          <h1 className="site-rise mt-4 max-w-4xl text-5xl leading-[1.02] font-black tracking-tight sm:text-7xl" style={{ animationDelay: "0.15s" }}>
            Fly a fighter jet <span className="site-grad">through the Himalaya.</span>
          </h1>
          <p className="site-rise mt-6 max-w-2xl text-lg text-[var(--muted)] sm:text-xl" style={{ animationDelay: "0.3s" }}>
            Skim the Kali Gandaki gorge, race friends round the Kathmandu valley, crew a two-seater with voice chat, and fight a hostile air
            force over Everest. Real terrain, real heights, no download.
          </p>
          <div className="site-rise mt-9 flex flex-wrap gap-3" style={{ animationDelay: "0.45s" }}>
            <a href="/play" className="site-btn site-btn-primary site-btn-lg">Take off now <span aria-hidden>→</span></a>
            <Link href="/guide" className="site-btn site-btn-lg">Learn to fly</Link>
          </div>
          <dl className="site-rise mt-14 grid max-w-3xl grid-cols-2 gap-6 sm:grid-cols-4" style={{ animationDelay: "0.6s" }}>
            {([
              [`${EVEREST.toLocaleString("en")} m`, "Everest, to scale"],
              [String(PEAKS.length), "great himals to find"],
              [String(COURSE_IDS.length), "race courses"],
              [`${MAX_PLAYERS}`, "pilots per room"],
            ] as const).map(([v, l]) => (
              <div key={l}>
                <dt className="sr-only">{l}</dt>
                <dd className="text-3xl font-black tabular-nums">{v}</dd>
                <dd className="text-sm text-[var(--muted)]">{l}</dd>
              </div>
            ))}
          </dl>
        </div>
        <a href="#features" className="site-scrollcue" aria-label="Scroll to features"><span /></a>
      </section>

      {/* ---------- features ---------- */}
      <section id="features" className="site-section">
        <div className="site-wrap">
          <SectionHead eyebrow="What you can do" title="A whole air force in a browser tab" sub="Free flight, racing, air combat and flying together with friends, all over one continuous map of Nepal." />
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f, i) => (
              <article key={f.title} className="site-card site-reveal" style={{ animationDelay: `${(i % 3) * 0.08}s` }}>
                <div className="site-icon" aria-hidden>{f.icon}</div>
                <h3 className="mt-4 text-lg font-bold">{f.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">{f.body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- modes ---------- */}
      <section id="modes" className="site-section site-band">
        <div className="site-wrap">
          <SectionHead eyebrow="Game modes" title="Fly alone, or bring your squadron" />
          <div className="mt-12 grid gap-6 lg:grid-cols-2">
            <ModeList
              title="Solo"
              tag="Offline-ready"
              items={[
                ["Free flight", "No score, no pressure. Pick a start (Pokhara, Kathmandu, Lukla or high over Everest) and explore."],
                ["Score attack", "Points every second you fly. The lower you are above the ground, the higher the multiplier, up to ×5, with combos for staying low."],
                ["Mission", `Find all ${PEAKS.length} great himals. Golden beams and a minimap arrow guide you, and each discovery stays in your logbook.`],
                ["Time trial", "Fly a race course against the clock. With an account, your best lap goes on the public leaderboard."],
              ]}
            />
            <ModeList
              title="Online"
              tag={`Up to ${MAX_PLAYERS} pilots`}
              items={[
                ["Race", "Live races with a countdown, gate-by-gate positions and a podium. The server checks every gate, so no shortcuts."],
                ["Free flight together", "An open sky for your group. Fly formation, take crew seats and talk on the radio."],
                ["Co-op strike", `Everyone against the Black Talon: ${COMBAT_WAVES} waves of AI bandits that dodge, climb and shoot back.`],
                ["Dogfight", `Every pilot for themselves. First to ${DOGFIGHT_KILLS} kills, with a 4-second respawn so you're back in the fight fast.`],
              ]}
            />
          </div>
          <p className="mt-6 text-sm text-[var(--muted)]">
            Share a four-letter room code or a link, or use a quick-match button to drop straight into a public room. You can play as a guest. An
            account keeps your times and stats.
          </p>
        </div>
      </section>

      {/* ---------- crews & voice ---------- */}
      <section className="site-section">
        <div className="site-wrap grid items-center gap-12 lg:grid-cols-[1fr_1.05fr]">
          <div>
            <SectionHead eyebrow="Fly together" title="Pilot, gunner, wingman" align="left" />
            <ul className="mt-8 grid gap-5">
              {[
                ["Share one jet", "Up to two people per aircraft. One flies; the other runs weapons, targets and flares. Press Y to offer or take the controls. The handover keeps position, speed and attitude exactly."],
                ["Lock onto a leader", "Press L near a friend's jet to join their formation. The autopilot flies you into slot 1 to 4 and holds it through turns. Pull on the stick to break off."],
                ["Talk like a real squadron", "Crew intercom stays open in the cockpit, formation chat stays open on the wing, and the radio is push-to-talk with squelch and static that grows with range."],
              ].map(([t, b]) => (
                <li key={t} className="site-tick">
                  <h3 className="font-bold">{t}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-[var(--muted)]">{b}</p>
                </li>
              ))}
            </ul>
          </div>
          <CommsMock />
        </div>
      </section>

      {/* ---------- combat kit ---------- */}
      <section className="site-section site-band">
        <div className="site-wrap">
          <SectionHead eyebrow="Combat" title="Lock, fire, break, flare" sub="Every hit is decided on the game server, so fights stay fair even with lag." />
          <div className="mt-12 grid gap-4 md:grid-cols-3">
            <Stat big={`${GUN.ammo}`} unit="rounds" title="Nose cannon" body={`Lead the pipper and fire short bursts. Effective out to about ${(GUN.range / 1000).toFixed(1)} km.`} />
            <Stat big={`${MISSILE.count}`} unit="missiles" title="Radar missiles" body={`Hold the target in the cone for ${MISSILE.lockTime.toFixed(1)} s to lock, then fire. Fast, but a hard break can beat them.`} />
            <Stat big={`${FLARES.count}`} unit="flares" title="Countermeasures" body="A missile warning arrow shows where the threat is coming from. Pop flares and turn hard." />
          </div>
        </div>
      </section>

      {/* ---------- courses & peaks ---------- */}
      <section className="site-section">
        <div className="site-wrap grid gap-14 lg:grid-cols-2">
          <div>
            <SectionHead eyebrow="Race courses" title="Through the deepest gorges on Earth" align="left" />
            <ol className="mt-8 grid gap-3">
              {COURSE_IDS.map((id, i) => {
                const c = COURSES[id];
                return (
                  <li key={id} className="site-row">
                    <span className="site-rownum">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <Link href={`/leaderboard?course=${id}`} className="font-bold hover:underline">{c.name}</Link>
                        <span className="text-sm text-[var(--muted)]">{c.nameNe}</span>
                      </div>
                      <p className="mt-1 text-sm text-[var(--muted)]">{c.blurb}</p>
                    </div>
                    <span className={`site-diff site-diff-${c.difficulty}`}>{c.difficulty}</span>
                  </li>
                );
              })}
            </ol>
          </div>
          <div>
            <SectionHead eyebrow="Mission" title={`${PEAKS.length} giants to find`} align="left" />
            <ul className="mt-8 grid gap-2.5" aria-label="Himals by height">
              {PEAKS.map((p) => (
                <li key={p.id} className="grid grid-cols-[9.5rem_1fr_4.5rem] items-center gap-3 text-sm">
                  <span className="truncate font-semibold" title={p.name}>{p.name}</span>
                  <span className="site-bar" aria-hidden><span style={{ width: `${((p.height - MIN_PEAK) / (EVEREST - MIN_PEAK)) * 100}%` }} /></span>
                  <span className="text-right tabular-nums text-[var(--muted)]">{p.height.toLocaleString("en")} m</span>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-xs text-[var(--muted)]">Bars start at 7,000 m. Every peak is at its real height.</p>
          </div>
        </div>
      </section>

      {/* ---------- CTA ---------- */}
      <section className="site-section pt-0">
        <div className="site-wrap">
          <div className="site-cta">
            <Himalaya className="site-cta-art" />
            <div className="relative z-10 flex flex-col items-start gap-6 p-8 sm:p-14 md:flex-row md:items-center md:justify-between">
              <div>
                <h2 className="text-3xl font-black sm:text-4xl">Cleared for take-off.</h2>
                <p className="mt-2 text-[var(--muted)]">Loads in seconds. Press Multiplayer to invite friends with a room code.</p>
              </div>
              <a href="/play" className="site-btn site-btn-primary site-btn-lg shrink-0">Play Himal Jet <span aria-hidden>→</span></a>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

function SectionHead({ eyebrow, title, sub, align = "center" }: { eyebrow: string; title: string; sub?: string; align?: "center" | "left" }) {
  return (
    <div className={align === "center" ? "mx-auto max-w-2xl text-center" : "max-w-xl"}>
      <p className="site-eyebrow">{eyebrow}</p>
      <h2 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">{title}</h2>
      {sub && <p className="mt-4 text-[var(--muted)]">{sub}</p>}
    </div>
  );
}

function ModeList({ title, tag, items }: { title: string; tag: string; items: Array<[string, string]> }) {
  return (
    <div className="site-card site-reveal p-0">
      <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
        <h3 className="text-xl font-black">{title}</h3>
        <span className="site-chip">{tag}</span>
      </div>
      <ul className="divide-y divide-white/5">
        {items.map(([t, b]) => (
          <li key={t} className="px-6 py-4">
            <div className="font-semibold">{t}</div>
            <p className="mt-1 text-sm leading-relaxed text-[var(--muted)]">{b}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Stat({ big, unit, title, body }: { big: string; unit: string; title: string; body: string }) {
  return (
    <div className="site-card site-reveal">
      <div className="flex items-baseline gap-2">
        <span className="site-hudnum">{big}</span>
        <span className="text-sm text-[var(--muted)] uppercase">{unit}</span>
      </div>
      <h3 className="mt-3 font-bold">{title}</h3>
      <p className="mt-1 text-sm leading-relaxed text-[var(--muted)]">{body}</p>
    </div>
  );
}

/** A static rendering of the in-game comms panel, so the section shows what voice looks like. */
function CommsMock() {
  const rows: Array<{ name: string; color: string; chan: string; level: number; keyed?: boolean }> = [
    { name: "Ama", color: "#c8102e", chan: "INTERCOM", level: 0.75, keyed: true },
    { name: "Bikash", color: "#2f6fe0", chan: "FORMATION", level: 0.3 },
    { name: "Chhiring", color: "#ffc531", chan: "RADIO · 6 km", level: 0 },
  ];
  return (
    <div className="site-mock site-reveal" aria-label="Example of the in-game comms panel" role="img">
      <div className="site-mock-sky" aria-hidden />
      <div className="site-mock-hud" aria-hidden>
        <span className="site-mock-pipper" />
        <span className="site-mock-box" style={{ left: "62%", top: "30%" }}><i>BANDIT · 2.4 km</i></span>
        <span className="site-mock-box is-lock" style={{ left: "40%", top: "62%" }}><i>LOCK</i></span>
      </div>
      <div className="site-comms">
        <div className="mb-2 flex items-center justify-between text-[10px] font-bold tracking-[0.2em] text-[var(--hud)]">
          <span>COMMS</span><span>● MIC</span>
        </div>
        {rows.map((r) => (
          <div key={r.name} className="flex items-center gap-2 py-1 text-xs">
            <span className="h-2 w-2 rounded-full" style={{ background: r.color }} />
            <span className="w-16 truncate font-semibold">{r.name}</span>
            <span className="flex-1 text-[10px] tracking-wider text-[var(--muted)]">{r.chan}</span>
            <span className="site-meter"><span style={{ width: `${r.level * 100}%` }} /></span>
            {r.keyed && <span className="text-[10px] text-[var(--hud)]">TX</span>}
          </div>
        ))}
      </div>
      <div className="site-crew">
        <span>✈ PILOT · Ama</span><span>⌖ WSO · Bikash</span><span className="text-[var(--gold)]">SWAP? Y</span>
      </div>
    </div>
  );
}
