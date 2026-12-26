import type { Metadata } from "next";
import { DEFAULT_BINDINGS, keyName } from "@/game/settings";
import type { Action } from "@/game/types";
import { DOGFIGHT_KILLS, HOSTILE_FORCE, MISSILE } from "@/game/combat/weapons";
import { CHAPTERS, DIFFICULTIES, DIFFICULTY, STORY, TEAMS, TEAM_KILLS } from "@/game/combat/campaign";
import { COURSES, COURSE_IDS } from "@/game/race/courses";
import { AIRCRAFT, AIRCRAFT_IDS, COLLECTIONS, SKIN_IDS, SKINS } from "@/game/aircraft/catalog";
import { MISSILE_CHOICES } from "@/game/net/protocol";

export const metadata: Metadata = {
  title: "Help & flight guide · Himal Jet",
  description: "The story, the four game modes, aircraft and paint, controls, a first flight walkthrough, scoring, air combat, crews, formation flying and voice chat in Himal Jet.",
};

const keys = (a: Action) => DEFAULT_BINDINGS[a].map(keyName);

const GROUPS: Array<{ title: string; rows: Array<[string, Action[]]> }> = [
  {
    title: "Flying",
    rows: [
      ["Nose up / nose down", ["pitchUp", "pitchDown"]],
      ["Roll left / right", ["rollLeft", "rollRight"]],
      ["Rudder left / right", ["yawLeft", "yawRight"]],
      ["Throttle up / down", ["throttleUp", "throttleDown"]],
      ["Afterburner (hold)", ["afterburner"]],
      ["Landing gear", ["gear"]],
    ],
  },
  {
    title: "Combat",
    rows: [
      ["Gun (hold)", ["fire"]],
      ["Fire missile", ["missile"]],
      ["Next target", ["target"]],
      ["Flares", ["flares"]],
    ],
  },
  {
    title: "Crew & squad",
    rows: [
      ["Join or break formation", ["formation"]],
      ["Swap seats / accept a swap", ["controls"]],
      ["Radio, all jets (hold)", ["radio"]],
      ["Intercom, your crew (hold)", ["intercom"]],
    ],
  },
  {
    title: "View & game",
    rows: [
      ["Change camera", ["view"]],
      ["Map", ["map"]],
      ["Pause", ["pause"]],
      ["In-game guide", ["guide"]],
      ["Fullscreen", ["fullscreen"]],
      ["Time of day", ["theme"]],
      ["Mute", ["mute"]],
    ],
  },
];

const TOC: Array<[string, string]> = [
  ["story", "The story"],
  ["modes", "Game modes"],
  ["hangar", "Aircraft & paint"],
  ["controls", "Controls"],
  ["first-flight", "Your first flight"],
  ["scoring", "Scoring"],
  ["combat", "Air combat"],
  ["crew", "Crews & formation"],
  ["voice", "Voice chat"],
  ["faq", "Questions"],
];

export default function Guide() {
  return (
    <div className="site-page">
      <div className="site-wrap">
        <p className="site-eyebrow">Help & flight guide</p>
        <h1 className="mt-3 text-4xl font-black tracking-tight sm:text-5xl">From the runway to the dogfight</h1>
        <p className="mt-3 max-w-2xl text-[var(--muted)]">
          The story, what each mode is for, and everything you need to fly, race and fight. Every key can be changed in Settings → Controls. The keys shown here are the defaults.
        </p>

        <div className="mt-12 grid gap-12 lg:grid-cols-[13rem_1fr]">
          <nav aria-label="On this page" className="hidden lg:block">
            <div className="sticky top-24 grid gap-1">
              {TOC.map(([id, label]) => <a key={id} href={`#${id}`} className="site-tab">{label}</a>)}
            </div>
          </nav>

          <div className="site-prose min-w-0">
            <section id="story">
              <h2>{STORY.title}</h2>
              <p>{STORY.intro}</p>
              <ol className="mt-5 grid gap-3 sm:grid-cols-2">
                {CHAPTERS.map((c) => (
                  <li key={c.n} className="site-card">
                    <div className="site-eyebrow">Chapter {c.n} · {c.place}</div>
                    <h3 className="mt-1.5">{c.title}</h3>
                    <p>{c.briefing}</p>
                    <p className="mt-2 text-xs">{c.waves} waves · final wave led by the <b>{c.leader}</b></p>
                  </li>
                ))}
              </ol>
              <p>{STORY.outro} The {HOSTILE_FORCE.name} and the squadron are fictional.</p>
            </section>

            <section id="modes">
              <h2>Game modes</h2>
              <p>There are four modes. Each one works solo or with friends; pick one from the main menu.</p>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="site-card">
                  <h3 className="mt-0">🏔 Explore</h3>
                  <p>Free flight over all of Nepal. You score every second you fly, and the lower you are above the ground the higher the multiplier. Golden beams lead to the great himals; find all ten for a +20,000 bonus. <b>Explore with friends</b> opens a room where you can share a jet, fly in formation and use voice.</p>
                </div>
                <div className="site-card">
                  <h3 className="mt-0">🏁 Race</h3>
                  <p>{COURSE_IDS.length} courses, from {COURSES.phewa.name} to the {COURSES.khumbu.name}. Fly a solo time trial for medals and the leaderboard, or race live: the host picks the course and everyone launches together.</p>
                </div>
                <div className="site-card">
                  <h3 className="mt-0">⚔ Strike</h3>
                  <p>The story campaign. Pick a chapter and a difficulty, then <b>Fly solo</b> to start at once, <b>Lead a squad</b> to open a room with a code, or <b>Join a squad</b> to drop into someone else&apos;s.</p>
                  <ul>
                    {DIFFICULTIES.map((d) => <li key={d}><b>{DIFFICULTY[d].label}:</b> {DIFFICULTY[d].blurb}</li>)}
                  </ul>
                </div>
                <div className="site-card">
                  <h3 className="mt-0">✈ Dogfight</h3>
                  <p>Pilots against pilots. <b style={{ color: TEAMS[0].css }}>{TEAMS[0].name}</b> against <b style={{ color: TEAMS[1].css }}>{TEAMS[1].name}</b> to {TEAM_KILLS} kills (quick match plays teams), or a free-for-all to {DOGFIGHT_KILLS}. In a team room, press <b>Join</b> on the other team to switch sides before the start.</p>
                </div>
              </div>
            </section>

            <section id="hangar">
              <h2>Aircraft & paint</h2>
              <p>Open the <b>Hangar</b> from the main menu or a room lobby. Everyone in your room sees the aircraft and paint you pick, with your player colour on the wingtips and fin.</p>
              <ul>
                {AIRCRAFT_IDS.map((id) => (
                  <li key={id}><b>{AIRCRAFT[id].name}</b> ({AIRCRAFT[id].role.toLowerCase()}): {AIRCRAFT[id].blurb}</li>
                ))}
              </ul>
              {COLLECTIONS.map(([c, label]) => (
                <p key={c}><b>{label} paints:</b> {SKIN_IDS.filter((id) => SKINS[id].collection === c).map((id) => SKINS[id].name).join(", ")}.</p>
              ))}
              <p>
                Star the paints you like to find them under Favourites. <b>Customise this paint</b> changes its three colours, pattern size, metallic, roughness, clearcoat,
                weathering and glow; it saves automatically, Reset puts the original back, and your room sees your version. Light buttons show the jet in daylight,
                golden hour, overcast or at night. Drag the background to orbit and scroll to zoom.
              </p>
            </section>

            <section id="controls">
              <h2>Controls</h2>
              <div className="grid gap-4 md:grid-cols-2">
                {GROUPS.map((g) => (
                  <div key={g.title} className="site-card">
                    <h3 className="mt-0">{g.title}</h3>
                    <table className="w-full text-sm">
                      <tbody>
                        {g.rows.map(([label, acts]) => (
                          <tr key={label} className="border-b border-white/5 last:border-0">
                            <td className="py-2 pr-3">{label}</td>
                            <td className="py-2 text-right whitespace-nowrap">
                              {acts.map((a, i) => (
                                <span key={a}>
                                  {i > 0 && <span className="mx-1 text-[var(--muted)]">·</span>}
                                  {keys(a).slice(0, 1).map((k) => <kbd key={k} className="site-kbd">{k}</kbd>)}
                                </span>
                              ))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <div className="site-card">
                  <h3 className="mt-0">Touch</h3>
                  <p>The right thumb steers with the joystick. You can also drag anywhere on the right half, or tilt the phone. The left thumb slides the throttle, and you hold <b>AB</b> for afterburner. In combat, GUN, MSL, TGT and FLR sit above the stick. Online, hold 📻 to talk. Every control can be moved or hidden.</p>
                </div>
                <div className="site-card">
                  <h3 className="mt-0">Gamepad</h3>
                  <p>Left stick flies, right stick yaws, RT/LT set the throttle, A is afterburner. Y changes view, B lowers the gear, Start pauses. In combat, RB fires the gun and LB a missile. D-pad: ↑ target, ↓ flares, ← formation, → radio.</p>
                </div>
              </div>
            </section>

            <section id="first-flight">
              <h2>Your first flight</h2>
              <ol className="site-steps">
                <li><b>Throttle up.</b> Hold {keys("throttleUp")[0]} until the throttle reads full. On the runway, add {keys("afterburner")[0]} for a short take-off roll.</li>
                <li><b>Rotate at about 260 km/h.</b> Ease the nose up with {keys("pitchUp")[0]}. The gear tucks away by itself once you climb.</li>
                <li><b>Turn by banking.</b> Roll toward the turn, then pull back to tighten it. Over 9 G your vision greys out, so ease off.</li>
                <li><b>Mind your speed.</b> Too slow and the wing stalls. Lower the nose and add power to recover.</li>
                <li><b>&quot;PULL UP&quot;</b> means terrain is about 4 seconds ahead on your current path. Climb or turn away now.</li>
                <li><b>Land.</b> Lower the gear ({keys("gear")[0]}), slow below 400 km/h, line up a runway and touch down gently.</li>
              </ol>
              <p>Lost? Press {keys("map")[0]} for the full map. Rivers like the Kali Gandaki, Trishuli and Dudh Koshi make good highways between the giants.</p>
            </section>

            <section id="scoring">
              <h2>Scoring</h2>
              <p>In Explore, points flow every second you fly. Height above the <b>ground</b> drives the multiplier, not height above sea level.</p>
              <div className="site-card overflow-x-auto p-0">
                <table className="w-full text-sm">
                  <tbody>
                    {[["Below 300 m above ground", "×5"], ["300 m to 1,000 m", "×5 → ×1"], ["1,000 m to 3,000 m", "×1 → ×0.2"], ["Above 3,000 m", "almost nothing"]].map(([a, m]) => (
                      <tr key={a} className="border-b border-white/5 last:border-0"><td className="px-5 py-2.5">{a}</td><td className="px-5 py-2.5 text-right font-bold">{m}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul>
                <li><b>Combo:</b> every 6 s below 300 m adds +0.25×, up to 3×.</li>
                <li><b>Valley run:</b> +250 every 4 s with terrain rising on both sides.</li>
                <li><b>Himal visit:</b> +5,000 the first time, +2,500 more for a low pass. Visit all ten for +20,000.</li>
              </ul>
            </section>

            <section id="combat">
              <h2>Air combat</h2>
              <p>Combat happens in Strike (against the {HOSTILE_FORCE.name}) and Dogfight (against other pilots). Here&apos;s how to find a target and hit it.</p>
              <h3>Finding enemies</h3>
              <ul>
                <li><b>Colours:</b> enemies are <b style={{ color: "#ff4a3d" }}>red</b>, friends <b style={{ color: "#5fb8ff" }}>blue</b>, and the enemy leader is <b style={{ color: "#ff2bd6" }}>magenta</b>. Missiles show as orange dots.</li>
                <li><b>Minimap:</b> it zooms out in combat. Enemies beyond its edge stay pinned to the rim as arrows, so turn toward the arrows.</li>
                <li><b>Nearest enemy:</b> the line under the minimap shows which way to turn (▲ ◀ ▶ ▼) and how far it is.</li>
                <li><b>HUD boxes:</b> every enemy has a red box on screen, or at the screen edge if it&apos;s behind you. The top of the screen shows the wave and how many are left, or the team score.</li>
                <li><b>Full map:</b> press {keys("map")[0]} to see every jet by name.</li>
              </ul>
              <h3>Hitting them</h3>
              <ul>
                <li><b>Missiles:</b> the enemy closest to your nose is picked automatically. Keep it near the nose: a yellow bar fills under &quot;LOCKING&quot;, and after {MISSILE.lockTime.toFixed(1)} s the box turns into a diamond with <b style={{ color: "#ff4a3d" }}>LOCKED · PRESS {keys("missile")[0]} TO FIRE</b>. Use {keys("target")[0]} to switch targets.</li>
                <li><b>Following your missile:</b> each missile you fire gets a yellow diamond on screen with the seconds until it reaches the target, and a line under the lock text with the distance left. When it ends you&apos;re told how: <b>MISSILE HIT</b>, or <b>MISSED</b> because the target flared, out-turned it, it hit the ground or it ran out of energy. Fire closer and from behind for the best chance.</li>
                <li><b>Gun:</b> the small circle (the pipper) shows where to aim. When your nose lines up with it inside gun range, the HUD shows <b style={{ color: "#5dff9b" }}>▸ SHOOT ◂</b>. Hold {keys("fire")[0]} then.</li>
                <li><b>Missile warning:</b> an orange arrow points to an incoming missile. Turn hard across its path and drop flares ({keys("flares")[0]}).</li>
                <li><b>Missile load:</b> rooms carry {MISSILE.count} missiles per jet unless the host picks another load ({MISSILE_CHOICES.join(", ")}). Zero means guns only.</li>
                <li><b>Shot down?</b> You&apos;re back in 4 seconds with full ammunition. A kill counts for whoever hit you last, even if you hit the ground.</li>
              </ul>
            </section>

            <section id="crew">
              <h2>Crews & formation</h2>
              <h3>Two people, one jet</h3>
              <p>
                In a room lobby, press <b>Take back seat</b> on a friend’s jet. One of you is the pilot and the other the weapons officer, who runs the gun,
                missiles and flares. In mid-air, press {keys("controls")[0]} to offer the stick, and the other person presses {keys("controls")[0]} to accept. The jet
                carries on at exactly the same speed and attitude. In Race, Strike and Dogfight rooms, seats are fixed once the countdown starts.
              </p>
              <h3>Formation</h3>
              <p>
                Fly within a few kilometres of another jet and press {keys("formation")[0]}. The autopilot flies you to your slot (1 right, 2 left, 3 far right,
                4 far left) and holds it through every turn. Push the stick firmly or drop too close to the ground and it hands back control.
                Press {keys("formation")[0]} again to leave.
              </p>
            </section>

            <section id="voice">
              <h2>Voice chat</h2>
              <p>Turn on voice in the room lobby or in Settings → Audio. Your browser will ask to use the microphone. There are three channels:</p>
              <ul>
                <li><b>Intercom</b> joins the two people in one jet. It’s an open mic by default, or set it to push-to-talk on {keys("intercom")[0]}.</li>
                <li><b>Formation</b> is open between jets flying together.</li>
                <li><b>Radio</b> reaches every jet in the room. Hold {keys("radio")[0]} to talk. It squelches like a real radio and gets noisier with distance.</li>
              </ul>
            </section>

            <section id="faq">
              <h2>Questions</h2>
              <details className="site-faq">
                <summary>Do I need an account?</summary>
                <p>No. Pick a callsign and play as a guest. Make an account to keep race times, stats and a place on the leaderboard.</p>
              </details>
              <details className="site-faq">
                <summary>The jet is hard to fly.</summary>
                <p>Open Settings → Controls and set Flight assist to Arcade. The wings level themselves when you let go of the stick, the nose stays up in turns, and the jet won&apos;t let itself stall. Simulation is the opposite: less filtered, with harsher stalls. Every level has the same top speed and turn limits, so racing and dogfighting stay fair.</p>
              </details>
              <details className="site-faq">
                <summary>Can I make the HUD bigger or calmer?</summary>
                <p>Settings → Display has HUD text size, from 85% to 140%, and Reduce motion. Reduce motion takes away most camera shake, keeps the view from widening with speed and turns off screen flashes. Colour-blind friendly swaps green and red for blue and orange.</p>
              </details>
              <details className="site-faq">
                <summary>It runs slowly on my device.</summary>
                <p>Quality is set to Auto and lowers itself when the frame rate drops. Settings → Graphics lets you force Low and turn off bloom.</p>
              </details>
              <details className="site-faq">
                <summary>How do I get the best-looking picture?</summary>
                <p>On a strong computer, pick Ultra or Cinematic in Settings → Graphics. Cinematic renders above your screen&apos;s resolution and draws the farthest terrain. From High upward you also get heat shimmer behind the engines, sun shafts and a choice of colour grade: Photorealistic, Cinematic military, Golden hour, Cold high altitude, Stormy or Night operations. Auto never switches to Cinematic by itself.</p>
              </details>
              <details className="site-faq">
                <summary>My friends can&apos;t hear me.</summary>
                <p>Check that the browser has microphone permission and that voice is on for both of you. The comms panel shows each person&apos;s link. A relay server handles strict office or mobile networks, so give it a few seconds to connect.</p>
              </details>
              <details className="site-faq">
                <summary>Do I need to stay online?</summary>
                <p>You need a connection to open the game. Once it has loaded, solo flights run entirely in your browser, and repeat visits load from your browser&apos;s cache. Use your browser&apos;s &quot;Install app&quot; option for a full-screen icon.</p>
              </details>
              <details className="site-faq">
                <summary>Is the map accurate?</summary>
                <p>Heights come from real elevation data, and every summit is at its true height. Distances are compressed three times so missions take minutes. The border outline is approximate and only for orientation.</p>
              </details>
            </section>

            <div className="mt-12">
              <a href="/play" className="site-btn site-btn-primary site-btn-lg">Start flying <span aria-hidden>→</span></a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
