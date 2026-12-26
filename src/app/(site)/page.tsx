import type { Metadata } from "next";
import { AIRCRAFT, AIRCRAFT_IDS, SKIN_IDS } from "@/game/aircraft/catalog";
import Link from "next/link";
import { Himalaya, JetGlyph } from "@/components/site/Himalaya";
import { COURSES, COURSE_IDS } from "@/game/race/courses";
import { HIMALS } from "@/game/himals/himals";
import { DOGFIGHT_KILLS, FLARES, GUN, MISSILE } from "@/game/combat/weapons";
import { CHAPTERS, STORY, TEAMS, TEAM_KILLS } from "@/game/combat/campaign";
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

const MODES: Array<{ icon: string; title: string; tag: string; color: string; body: string; points: string[] }> = [
  {
    icon: "🏔", title: "Explore", tag: "Solo or together", color: "#2bb673",
    body: "Fly anywhere over Nepal and score points for flying low and fast. Golden beams lead you to the great himals.",
    points: [`Find all ${HIMALS.filter((h) => h.kind === "himal").length} himals for a big bonus`, "Multiplier up to ×5 close to the ground", "With friends: share a jet, fly in formation, talk on the radio"],
  },
  {
    icon: "🏁", title: "Race", tag: "Solo or live", color: "#f5a623",
    body: `${COURSE_IDS.length} courses through valleys and gorges. Fly a time trial for the leaderboard, or race up to ${MAX_PLAYERS} pilots live.`,
    points: ["Gold, silver and bronze times on every course", "The server checks every gate, so no shortcuts", "Crash and you respawn at the last gate"],
  },
  {
    icon: "⚔", title: "Strike", tag: "Story · solo or squad", color: "#dc143c",
    body: `The story campaign: ${CHAPTERS.length} chapters against the Black Talon, each ending with their leader in the final wave.`,
    points: ["Recruit, Pilot and Ace difficulty", "Targets lock by themselves; a SHOOT cue tells you when the gun will hit", "Two to a jet: one flies, one runs the weapons"],
  },
  {
    icon: "✈", title: "Dogfight", tag: "Pilots vs pilots", color: "#2f6fe0",
    body: `${TEAMS[0].name} against ${TEAMS[1].name} to ${TEAM_KILLS} kills, or a free-for-all to ${DOGFIGHT_KILLS}. You're back in 4 seconds after being shot down.`,
    points: ["Friends blue, enemies red on the HUD and minimap", "Enemies off the minimap stay pinned to its rim", "Lag-compensated hits, checked by the server"],
  },
];

const FEATURES: Array<{ icon: string; title: string; body: string }> = [
  { icon: "⛰", title: "Real Nepal terrain", body: "Every ridge and valley comes from satellite elevation data. Summit heights are true to the metre. Distances are compressed so a flight takes minutes, not hours." },
  { icon: "✈", title: `Four jets, ${SKIN_IDS.length} liveries`, body: `${AIRCRAFT_IDS.map((id) => AIRCRAFT[id].name).join(", ")}: a nimble light fighter, an all-rounder, a twin-engine interceptor and a stealth jet that's hard to lock. Paint them in camouflage, chrome, carbon, iridescent Aurora or a golden dragon, then tweak the colours.` },
  { icon: "⟁", title: "Flight that feels real", body: "Lift, drag, stalls, G-load and afterburner, each aircraft with its own performance. Shock diamonds in the exhaust, vapour cones near Mach 1, wingtip vortices in hard turns, clouds you can fly through and sun shafts over the ridges." },
  { icon: "◎", title: "Races through the gorges", body: `${COURSE_IDS.length} courses, from a gentle loop over Phewa Lake to a run up the Khumbu and over Sagarmatha. Race the clock alone or up to ${MAX_PLAYERS} pilots live.` },
  { icon: "⚔", title: "A story campaign", body: `${CHAPTERS.length} Strike chapters against the fictional Black Talon air force, from Pokhara to Everest. Play alone or with a squad, as a Recruit, Pilot or Ace.` },
  { icon: "✦", title: "Team dogfights", body: `${TEAMS[0].name} against ${TEAMS[1].name}, first to ${TEAM_KILLS} kills, or a free-for-all. Teammates show blue, enemies red, on the HUD and the map.` },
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
              <article key={f.title} className={`site-card site-reveal${i === FEATURES.length - 1 && FEATURES.length % 3 === 1 ? " lg:col-span-3" : ""}`} style={{ animationDelay: `${(i % 3) * 0.08}s` }}>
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
          <SectionHead eyebrow="Four ways to fly" title="Explore, race, strike, dogfight" sub="Every mode works solo or with friends, on one continuous map of Nepal." />
          <div className="mt-12 grid gap-4 md:grid-cols-2">
            {MODES.map((m) => (
              <article key={m.title} className="site-card site-reveal site-mode" style={{ ["--mode" as string]: m.color }}>
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-2xl font-black">{m.icon} {m.title}</h3>
                  <span className="site-chip">{m.tag}</span>
                </div>
                <p className="mt-3 text-sm leading-relaxed text-[var(--muted)]">{m.body}</p>
                <ul className="mt-4 grid gap-1.5 text-sm">
                  {m.points.map((p) => <li key={p} className="site-tick text-[var(--text)]">{p}</li>)}
                </ul>
              </article>
            ))}
          </div>
          <p className="mt-6 text-sm text-[var(--muted)]">
            Share a four-letter room code or a link, or use a quick-match button to drop straight into a public room. You can play as a guest. An
            account keeps your times and stats.
          </p>
        </div>
      </section>

      {/* ---------- story ---------- */}
      <section className="site-section">
        <div className="site-wrap">
          <SectionHead eyebrow="The story" title={STORY.title} sub={STORY.intro} />
          <ol className="mt-12 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {CHAPTERS.map((c) => (
              <li key={c.n} className="site-card site-reveal">
                <div className="site-eyebrow">Chapter {c.n}</div>
                <h3 className="mt-2 text-lg font-black">{c.title}</h3>
                <div className="text-xs text-[var(--muted)]">{c.place} · {c.waves} waves</div>
                <p className="mt-3 text-sm leading-relaxed text-[var(--muted)]">{c.hook} The <b className="text-[var(--text)]">{c.leader}</b> waits in the final wave.</p>
              </li>
            ))}
          </ol>
          <p className="mx-auto mt-6 max-w-2xl text-center text-sm text-[var(--muted)]">{STORY.outro}</p>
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
