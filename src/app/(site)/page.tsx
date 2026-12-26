import type { Metadata } from "next";
import { AIRCRAFT, AIRCRAFT_IDS, SKIN_IDS } from "@/game/aircraft/catalog";
import Link from "next/link";
import { Himalaya, JetGlyph } from "@/components/site/Himalaya";
import { Icon, type IconName } from "@/components/ui/icons";
import { MODE_META, type MenuMode } from "@/components/ui/meta";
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

const MODES: Array<{ id: MenuMode; tag: string; body: string; points: string[] }> = [
  {
    id: "explore", tag: "Solo or together",
    body: "Fly anywhere over Nepal and score for flying low and fast. Golden beams lead you to the great himals.",
    points: [`Find all ${HIMALS.filter((h) => h.kind === "himal").length} himals for a big bonus`, "Up to ×5 points close to the ground", "Share a jet, fly in formation, talk on the radio"],
  },
  {
    id: "race", tag: "Solo or live",
    body: `${COURSE_IDS.length} courses through valleys and gorges. Fly a time trial for the leaderboard, or race up to ${MAX_PLAYERS} pilots live.`,
    points: ["Gold, silver and bronze times per course", "The server checks every gate", "Crash and you respawn at the last gate"],
  },
  {
    id: "strike", tag: "Story · solo or squad",
    body: `The campaign: ${CHAPTERS.length} chapters against the Black Talon, each ending with their leader in the final wave.`,
    points: ["Recruit, Pilot and Ace difficulty", "A SHOOT cue tells you when the gun will hit", "Two to a jet: one flies, one runs weapons"],
  },
  {
    id: "dogfight", tag: "Pilots vs pilots",
    body: `${TEAMS[0].name} against ${TEAMS[1].name} to ${TEAM_KILLS} kills, or a free-for-all to ${DOGFIGHT_KILLS}. Shot down? You're back in 4 seconds.`,
    points: ["Friends blue, enemies red, on HUD and map", "Off-map enemies stay pinned to the rim", "Lag-compensated hits, checked by the server"],
  },
];

const FEATURES: Array<{ icon: IconName; title: string; body: string }> = [
  { icon: "terrain", title: "Real Nepal terrain", body: "Every ridge and valley comes from satellite elevation data and every summit is at its true height. Distances are compressed so a flight takes minutes, not hours." },
  { icon: "hangar", title: `Four jets, ${SKIN_IDS.length} liveries`, body: `${AIRCRAFT_IDS.map((id) => AIRCRAFT[id].name).join(", ")}: a nimble light fighter, an all-rounder, a twin-engine interceptor and a stealth jet that is hard to lock. Paint them in camouflage, chrome, carbon or a golden dragon, then tune the colours.` },
  { icon: "gauge", title: "Flight that feels real", body: "Lift, drag, stalls, G-load and afterburner, with performance per aircraft. Shock diamonds, vapour cones near Mach 1, wingtip vortices in hard turns, and clouds you can fly through." },
  { icon: "crew", title: "Two-seat crews", body: "Climb into a friend's back seat as weapons officer and swap pilot and gunner in mid-air with one key. Control hands over at full speed." },
  { icon: "formation", title: "Formation autopilot", body: "Lock onto a lead jet and the autopilot holds your slot on the wing through every turn. Move the stick to break away." },
  { icon: "radio", title: "Squad voice", body: "Crew intercom, an open channel for your formation, and a push-to-talk radio that crackles more with distance. A relay keeps voice working on strict networks." },
  { icon: "device", title: "Plays on anything", body: "Keyboard, mouse, gamepad or touch with tilt steering. Graphics quality adjusts to your device, and repeat visits load from cache." },
];

export default function Home() {
  return (
    <>
      {/* ---------- hero ---------- */}
      <section className="site-hero">
        <Himalaya className="site-hero-art" marks />
        <div className="site-hero-jet" aria-hidden>
          <span className="site-contrail" />
          <JetGlyph className="site-jet" />
        </div>
        <div className="site-hero-shade" aria-hidden />
        <div className="site-wrap relative z-10 flex min-h-[100svh] flex-col justify-center pt-24 pb-28">
          <p className="site-kicker site-rise" style={{ animationDelay: "0.05s" }}>
            <span className="site-kicker-dot" aria-hidden /> Free browser flight game<span className="hidden sm:inline">&nbsp;· नेपाली / English</span>
          </p>
          <h1 className="site-rise mt-5 max-w-3xl text-[clamp(2.9rem,7.5vw,5.75rem)] leading-[0.95] font-black tracking-[-0.04em]" style={{ animationDelay: "0.15s" }}>
            Fly the Himalaya.
          </h1>
          <p className="site-rise mt-6 max-w-xl text-lg leading-relaxed text-[#c4cbe0] sm:text-xl" style={{ animationDelay: "0.3s" }}>
            A fighter jet over a real-elevation map of Nepal. Skim the Kali Gandaki gorge, race friends round the Kathmandu valley and
            defend the valleys over Everest. No download.
          </p>
          <div className="site-rise mt-9 flex flex-wrap items-center gap-3" style={{ animationDelay: "0.45s" }}>
            <a href="/play" className="site-btn site-btn-primary site-btn-lg"><Icon name="play" size={16} /> Take off</a>
            <Link href="/guide" className="site-btn site-btn-lg">How to fly</Link>
          </div>
          <dl className="site-tape site-rise mt-16" style={{ animationDelay: "0.6s" }}>
            {([
              ["Summit", `${EVEREST.toLocaleString("en")} m`, "Sagarmatha, to scale"],
              ["Himals", String(PEAKS.length), "to discover"],
              ["Courses", String(COURSE_IDS.length), "through the gorges"],
              ["Room", `${MAX_PLAYERS}`, "pilots, live"],
            ] as const).map(([k, v, l]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd><b>{v}</b> <span>{l}</span></dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* ---------- modes ---------- */}
      <section id="modes" className="site-section">
        <div className="site-wrap">
          <SectionHead n="01" label="Modes" title="Four ways to fly" sub="Every mode works solo or with friends, on one continuous map of Nepal." />
          <div className="site-modes mt-12">
            {MODES.map((m) => {
              const meta = MODE_META[m.id];
              return (
                <article key={m.id} className="site-modecol site-reveal" style={{ ["--mode" as string]: meta.color }}>
                  <div className="flex items-center justify-between gap-3">
                    <span className="site-modeicon" aria-hidden><Icon name={meta.icon} size={22} /></span>
                    <span className="site-tag">{m.tag}</span>
                  </div>
                  <h3 className="mt-5 text-2xl font-black tracking-tight">{meta.label}</h3>
                  <p className="mt-2 text-[0.94rem] leading-relaxed text-[var(--muted)]">{m.body}</p>
                  <ul className="site-points mt-5">
                    {m.points.map((p) => <li key={p}>{p}</li>)}
                  </ul>
                </article>
              );
            })}
          </div>
          <p className="mt-8 max-w-2xl text-sm text-[var(--muted)]">
            Share a four-letter room code or a link, or quick-match into a public room. Guests can play; an account keeps your times and stats.
          </p>
        </div>
      </section>

      {/* ---------- features: a spec sheet ---------- */}
      <section id="features" className="site-section site-band">
        <div className="site-wrap grid gap-12 lg:grid-cols-[0.8fr_1.2fr]">
          <div className="lg:sticky lg:top-24 lg:self-start">
            <SectionHead n="02" label="The aircraft and the world" title="Built on the real thing" sub="Free flight, racing, air combat and flying with friends, all over one continuous map of Nepal." />
          </div>
          <dl className="site-spec">
            {FEATURES.map((f) => (
              <div key={f.title} className="site-reveal">
                <dt><Icon name={f.icon} size={20} className="text-[var(--gold)]" /> {f.title}</dt>
                <dd>{f.body}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* ---------- story: the route of the campaign ---------- */}
      <section className="site-section">
        <div className="site-wrap">
          <SectionHead n="03" label="The story" title={STORY.title} sub={STORY.intro} />
          <ol className="site-route mt-14">
            {CHAPTERS.map((c) => (
              <li key={c.n} className="site-reveal">
                <span className="site-route-pin" aria-hidden />
                <div className="site-route-n">Chapter {c.n} · {c.place}</div>
                <h3 className="mt-2 text-lg font-black">{c.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">{c.hook} {c.waves} waves; the <b className="text-[var(--text)]">{c.leader}</b> flies in the last.</p>
              </li>
            ))}
          </ol>
          <p className="mt-10 max-w-2xl text-sm text-[var(--muted)]">{STORY.outro}</p>
        </div>
      </section>

      {/* ---------- crews & voice ---------- */}
      <section className="site-section site-band">
        <div className="site-wrap grid items-center gap-12 lg:grid-cols-[1fr_1.05fr]">
          <div>
            <SectionHead n="04" label="Fly together" title="Pilot, gunner, wingman" />
            <ol className="site-steps2 mt-8">
              {[
                ["Share one jet", "Up to two people per aircraft. One flies; the other runs weapons, targets and flares. Press Y to offer or take the controls; position, speed and attitude carry over exactly."],
                ["Lock onto a leader", "Press L near a friend's jet to join their formation. The autopilot flies you into slot 1 to 4 and holds it through turns. Pull on the stick to break off."],
                ["Talk like a squadron", "Crew intercom stays open in the cockpit, formation chat on the wing, and the radio is push-to-talk with static that grows with range."],
              ].map(([t, b]) => (
                <li key={t}>
                  <h3 className="font-bold">{t}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-[var(--muted)]">{b}</p>
                </li>
              ))}
            </ol>
          </div>
          <CommsMock />
        </div>
      </section>

      {/* ---------- combat kit ---------- */}
      <section className="site-section">
        <div className="site-wrap">
          <SectionHead n="05" label="Combat" title="Lock, fire, break, flare" sub="Every hit is decided on the game server, so fights stay fair even with lag." />
          <div className="site-kit mt-12">
            <Stat big={`${GUN.ammo}`} unit="rounds" title="Nose cannon" body={`Lead the pipper and fire short bursts. Effective out to about ${(GUN.range / 1000).toFixed(1)} km.`} />
            <Stat big={`${MISSILE.count}`} unit="missiles" title="Radar missiles" body={`Hold the target in the cone for ${MISSILE.lockTime.toFixed(1)} s to lock, then fire. A hard break can still beat them.`} />
            <Stat big={`${FLARES.count}`} unit="flares" title="Countermeasures" body="A warning arrow shows where the missile is coming from. Pop flares and turn hard." />
          </div>
        </div>
      </section>

      {/* ---------- courses & peaks ---------- */}
      <section className="site-section site-band">
        <div className="site-wrap grid gap-14 lg:grid-cols-2">
          <div>
            <SectionHead n="06" label="Race courses" title="Through the deepest gorges on Earth" />
            <ol className="site-table mt-8">
              {COURSE_IDS.map((id, i) => {
                const c = COURSES[id];
                return (
                  <li key={id}>
                    <span className="site-table-n">{String(i + 1).padStart(2, "0")}</span>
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
            <SectionHead n="07" label="Mission" title={`${PEAKS.length} giants to find`} />
            <ul className="mt-8 grid gap-3" aria-label="Himals by height">
              {PEAKS.map((p) => (
                <li key={p.id} className="grid grid-cols-[9.5rem_1fr_4.5rem] items-center gap-3 text-sm">
                  <span className="truncate font-semibold" title={p.name}>{p.name}</span>
                  <span className="site-bar" aria-hidden><span style={{ width: `${((p.height - MIN_PEAK) / (EVEREST - MIN_PEAK)) * 100}%` }} /></span>
                  <span className="site-mono text-right text-[var(--muted)]">{p.height.toLocaleString("en")} m</span>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-xs text-[var(--muted)]">Bars start at 7,000 m. Every peak is at its real height.</p>
          </div>
        </div>
      </section>

      {/* ---------- CTA ---------- */}
      <section className="site-section">
        <div className="site-wrap">
          <div className="site-cta">
            <Himalaya className="site-cta-art" />
            <div className="relative z-10 flex flex-col items-start gap-6 p-8 sm:p-14 md:flex-row md:items-center md:justify-between">
              <div>
                <h2 className="text-3xl font-black tracking-tight sm:text-4xl">Cleared for take-off.</h2>
                <p className="mt-2 text-[#c4cbe0]">Loads in seconds. Open Rooms in the game to invite friends with a code.</p>
              </div>
              <a href="/play" className="site-btn site-btn-primary site-btn-lg shrink-0"><Icon name="play" size={16} /> Play Himal Jet</a>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

function SectionHead({ n, label, title, sub }: { n: string; label: string; title: string; sub?: string }) {
  return (
    <div className="max-w-2xl">
      <p className="site-index"><span>{n}</span>{label}</p>
      <h2 className="mt-4 text-3xl font-black tracking-[-0.03em] sm:text-[2.6rem] sm:leading-[1.05]">{title}</h2>
      {sub && <p className="mt-4 leading-relaxed text-[var(--muted)]">{sub}</p>}
    </div>
  );
}

function Stat({ big, unit, title, body }: { big: string; unit: string; title: string; body: string }) {
  return (
    <div className="site-reveal">
      <div className="flex items-baseline gap-2">
        <span className="site-hudnum">{big}</span>
        <span className="site-mono text-xs uppercase tracking-[0.14em] text-[var(--muted)]">{unit}</span>
      </div>
      <h3 className="mt-4 font-bold">{title}</h3>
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
        <span>PILOT · Ama</span><span>WSO · Bikash</span><span className="text-[var(--gold)]">SWAP? Y</span>
      </div>
    </div>
  );
}
