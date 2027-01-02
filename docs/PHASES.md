# Himal Jet development phases

This file is the roadmap for upgrading Himal Jet. Work goes one phase at a time, and each phase is approved before it starts.

## Priorities

All phases follow this order of importance (set on 2026-12-26):

1. Smooth, responsive gameplay and steady frame pacing.
2. Fast loading.
3. Low server CPU, bandwidth and storage.
4. Maintainable code.
5. Visual quality.
6. New features.

Rules that apply to every phase:

- **Client first.** Rendering, procedural aircraft and paints, effects, synthesised audio, solo modes and replays run in the browser.
- **Lean server.** The server only handles accounts, rooms, sync, anti-cheat validation, results and leaderboards. Anti-cheat checks are never weakened to save CPU.
- **Small storage.** Store ids, small settings, records and progress. Never store generated textures, meshes, replays or screenshots on the server.
- **The classic world stays.** Its elevation data, summit heights, 3× distance compression, landmarks, courses and campaign locations are not changed. True-scale Nepal is a separate world (see "Real Nepal world").
- **Offline play is not required.** The game needs a connection to load. After that, solo play runs entirely in the browser.
- **Hide unfinished work.** Unfinished features stay behind a feature flag and are not shown to players.

## Checklist after every phase

- Run the unit tests (`pnpm test`), lint and typecheck. Run the production build (`pnpm build`).
- Run the production build in a browser on desktop and on an emulated phone, with no console errors.
- Run a multiplayer room with 8 simulated players and record bandwidth and server CPU.
- Check that old saves and settings still load.
- Measure load time, the longest main-thread block, and in-flight fps for each quality tier. Measure before and after, with the GPU idle: close other 3D tabs first, because they skew the numbers.
- Report measured numbers separately from targets.
- Write down what was not tested, such as real phones, gamepads or voice chat.

Status key: ✅ done · 🔜 next · ⏳ planned · 💤 deferred

---

## Phase 1: performance baseline and quick wins ✅

Commit `d2f714c`.

Baseline measurements (Windows laptop with an MX350 GPU, 720p, GPU idle):

| Measure | Result |
|---|---|
| In flight (Low to Ultra) | Steady 60 fps, no frames over 33 ms |
| In flight (Cinematic) | 51.6 fps on average |
| JavaScript per frame | About 2 ms; the game is limited by the GPU, not the CPU |
| First download | 2.3 MB: 1.9 MB terrain, 418 KB code |
| Bandwidth, 8-player room, per player | 9.4–10.4 KB/s down and 2.3 KB/s up; about 17 KB/s down in Strike |
| Server CPU, 8-player room | 1.3–2.7% of one core |

Changes:

- **Shader warm-up.** Shaders now compile in the background during loading. The longest freeze while loading went from about 1.95 s to about 0.37 s. Total load time is unchanged at 3.0–4.7 s.
- **Service worker.** It is now a small file that only deletes old caches; the offline copy is gone.
  - First visit: the terrain downloads once instead of twice, and 27 requests are made instead of 44.
  - Returning players: their old 3.5 MB offline cache is cleared.
- **Broadcasts.** Room messages are converted to JSON once per room instead of once per player.

Found during this phase, left for later:

- On phone screens, waypoint labels overlap the minimap. Fix in Phase 2.
- One test machine can't load several rooms at once, because the per-IP connection limit blocks it. Fix in Phase 12.

---

## Phase 2: flight feel and HUD readability ✅

**Goal:** the first minute of flying feels good on every device.

Changes:

- **Flight assist** (Settings → Controls). Every level shares the same angle-of-attack and G limits; tests check that top speed and turn rate are equal, so no level is faster or turns tighter.
  - **Arcade:** wings level themselves when the stick is centred; banked turns hold the nose up; out of a stall sooner without diving steeply.
  - **Assisted:** the original handling, unchanged and still the default.
  - **Simulation:** less filtering (more inertia and overshoot), stronger wing rock and a wing drop in deep stalls.
- **Chase camera** eases its aim a little into the turn, based on yaw and pitch rate.
- **Reduce motion** (Settings → Display). Most camera shake is removed, the view barely widens with speed, and screen flashes are off. It starts switched on when the device asks for reduced motion.
- **HUD text size** from 85% to 140%. On screens 520 px tall or less it is capped at 115%, because there is no room.
- **Labels avoid HUD panels.** Landmark labels now step around the minimap, the score, speed and altitude boxes, and the touch controls, and no longer stack above the touch quick-buttons. The nearest-landmark line hides itself when it would run into the altitude box.
- **Colour-blind fix.** The combat HUD's "SHOOT" and "LOCKED" text used fixed green and red. It now follows the colour-blind colours.

Measured:

- **Overlaps:** none in automated checks at 844×390, 640×360 and 1280×720, at 100% and 140% text size. Checked: labels over panels, and panels over each other.
- **Frame pacing:** the same as the Phase 1 build, measured back to back on the same machine. High ran at 59.0–59.3 fps and Cinematic at 32.5–32.7 fps; the laptop was running warmer than during Phase 1.
- **Tests:** 112 unit tests pass. 7 are new: 5 for assist levels, 2 for the new settings.

Not changed: the touch stick already had a dead zone, an expo curve and a sensitivity setting, so it needed no rework. Not tested on real phones or with a real gamepad.

---

## Phase 3: audio ✅

**Goal:** sound that follows throttle and flight, all synthesised in the browser with no audio files.

Scope:

- Layered engine sound that follows RPM and throttle.
- An afterburner layer.
- Wind that rises with speed.
- Buffeting at high angles of attack.
- Gear, runway-contact and touchdown sounds.
- Thunder and rain where the weather has them.
- Separate volume sliders, building on the existing master, engine, effects and music sliders.
- Important cues (missile warning, stall, pull-up) always stay audible.
- Audio starts only after the first click or tap, as browsers require.

Server impact: none.

Done when:

- Every sound reacts to its input.
- Audio adds no stutter.
- Every slider works.

What was built:

- **Engine:** the turbine now spools up in about two seconds and down a little faster. Three layers follow the spooled RPM: a low rumble, a new mid-band core roar, and the turbine whine. The afterburner layer is unchanged.
- **Buffet:** a low rattle starts as the wing nears its stall angle and grows past it. It needs airflow, so it is silent on the ground.
- **Ground:** tyre rumble rises with speed on the runway. Touchdowns play a tyre chirp and a thump, louder for a harder landing. Gear travel plays a motor whine, then a clunk that is heavier going down. The automatic gear retract after take-off is now heard too.
- **Weather:** no weather in the game has rain, so there is no rain sound. Snowy weather gets a gusting wind bed. Flying inside cloud adds a soft hiss. In snow cloud, distant thunder rolls about every 20–50 seconds (thundersnow).
- **Warnings:** missile, stall and pull-up warnings now have their own channel. Everything else drops to 45% while one sounds. Warnings stay at 60% or more even with the effects slider at zero; only Mute silences them.
- **Sliders:** the master, engine, effects and music sliders already existed. Every new sound sits on the engine or effects slider.

Measured:

- **Sound reacts to input:** live audio values read in the browser. Engine RPM went from 0.24 to 0.28 in the first 0.4 s of throttle and reached 1.0 about 2.5 s later. Tyre rumble went from 0 at rest to 0.18 at 150 km/h, and back to 0 once airborne. Buffet went from 0 to 0.08 at 15° angle of attack. The snow gust bed played only in snowy weather. Other sounds dropped to 0.45 during a warning.
- **Frame pacing:** Low 60.1 fps, High 59.6 fps. No long tasks in 20 s of flight, the same as the Phase 2 figures. All synthesis runs on the browser's audio thread.
- **Errors:** none on desktop or in the 844×390 mobile check.
- **Tests:** 119 unit tests pass. 7 are new, for the pure flight-to-sound mapping.

Not tested: hearing it on real phones and speakers (the checks read values, they don't listen). Not tested: the in-cloud hiss and thunder, which only run at cloud height.

---

## Phase 4: code foundations ✅

**Goal:** new modes can be added without making `engine.ts` (about 2,100 lines) harder to maintain.

Scope:

- A mode-module interface: setup, update, HUD data, results and teardown. Move Explore, Race, Strike and Dogfight onto it with no change in behaviour.
- Feature flags for unfinished features.
- Save format version 2, with a migration from version 1 that has a test.
- Compile shaders again when the quality tier changes, so switching tiers doesn't stutter.

Server impact: none.

Done when:

- All existing tests pass unchanged.
- All four modes play the same as before.
- Old saves migrate correctly.

What was built:

- **Mode modules** (`src/game/modes/`). Each mode has one module with the same parts: `invulnerable`, `update` (countdowns and gates, every frame), `step` (scoring, goals and what ends the run), `hud`, `results` and `teardown`. The modules are Explore (free flight, mission and score attack), Race, Strike and Dogfight. The race gate logic, race HUD, battle countdown, landmark visits, mission and score-attack rules, and safe-landing finish all moved out of `engine.ts`. The engine now calls the current module instead of checking the mode in a dozen places. A new mode means a new module. `engine.ts` went from 2,182 lines to 2,126, even after adding the shader-switch code (about 60 lines).
- **Feature flags** (`src/game/flags.ts`). Flags exist for analytics, progression, photo mode and the Landing Challenge, all off by default. A tester turns one on with `?flags=photoMode` (or off with `?flags=-photoMode`), and the browser remembers it. The flags only affect the browser; the server never trusts them.
- **Save format 2.** Saves gain best scores per mode and a profile with the date of the first flight. Both are rebuilt from the existing flight history when a version 1 save loads. Version 1 didn't record whether a flight was ranked, so every scored flight outside races counts. Clearing history also clears the per-mode bests. An older build reading a version 2 save simply ignores the new fields, so rolling back is safe.
- **Quality-tier switch without a freeze.** Switching tiers mid-flight used to compile the other render pipeline's shaders on the spot. Now they compile in the background while the current pipeline keeps drawing, and the new pipeline swaps in once its shaders are ready (about 2 s later). This also fixed a gap in the shader warm-up: three.js's `compileAsync` reported shaders ready while the off-screen versions were still compiling. The game now waits for every new shader program.

Measured:

- **Tier switch during flight, worst frame:** Low → High went from 3.7 s to 133 ms. High → Low went from 1.8 s to 117 ms. Switches between tiers that use the same pipeline stay under 70 ms.
- **Modes, checked in the browser:**
  - Free flight survives terrain contact.
  - The mission scores Himal visits, and a crash ends it with the Himals in the record.
  - Score attack shows the 5-minute clock.
  - A solo time trial counts down, passes all 7 gates and finishes. After the line the jet can't crash, and the record has the race time and no score.
  - Solo Strike runs its waves, and a two-player team dogfight starts.
  - No errors anywhere.
- **Frame pacing:** Low 60.0 fps, High 59.8 fps, the same as Phase 3. Time to menu was about 4.0 s, also unchanged.
- **Tests:** 136 unit tests pass. All 119 earlier tests pass unchanged; 17 are new, for the save migration, flags and mode modules.

Not done: the crash and respawn timing for races and battles still lives in the engine, because it is tied to the network respawn flag. It can move into the modules when a new mode needs it.

---

## Phase 5: admin dashboard and analytics ✅

**Goal:** see how people actually play: who is active, which modes and features they use, where they drop off, and how the game performs on their devices. The numbers then decide what to build next.

What gets recorded (events, not video or screen capture):

- **Sessions:** start and end, length, device type (desktop, phone or tablet), browser, language, and guest or registered.
- **Feature use:** which modes are played; hangar opened; aircraft and paint chosen; paint customiser used; settings changed; tutorial finished or skipped; multiplayer room created, joined or left; voice switched on; crew and formation used.
- **Drop-off points:** loading finished → menu → first flight → takeoff → first landmark or gate. This shows where new players give up.
- **Performance:** load time, the quality tier chosen, frame-rate bands (60+, 30–60, under 30), and whether the game stepped quality down on its own.
- **Errors:** JavaScript errors and lost WebGL contexts, with counts and the message only.

Keeping it lean, per the priorities:

- The browser keeps events in memory and sends them in one small batch about once a minute, or when the tab closes (`navigator.sendBeacon`). Nothing is sent while flying.
- The server has one endpoint. It only accepts known event names, enforces a size and rate limit, and never trusts the payload for anything competitive.
- Storage:
  - Detailed events are kept for 30 days.
  - They are then summarised into daily totals, which are tiny and kept long-term.
  - No new database polling: the dashboard reads the totals when an admin opens it.
- Live view: current rooms and players come straight from the game server's memory, so no database is needed.

The dashboard (`/admin`):

- **Overview:**
  - daily, weekly and monthly active players
  - new versus returning players
  - sessions and average session length
  - players online now
- **Modes and features:**
  - plays per mode
  - most-used aircraft and paints
  - how often each feature is used
  - which settings players change
- **Drop-off chart:** the onboarding steps above, as a funnel.
- **Live:** open rooms, the mode in each, player counts, and room age.
- **Performance:** load times and fps bands, by device and quality tier.
- **Errors:** the most frequent errors, with counts and when each was first and last seen.
- **Player lookup** (registered players only):
  - profile, recent sessions, modes played and records
  - guests appear only in totals
- **Moderation:** basic tools only, such as reviewing a player and removing a leaderboard entry. Full reporting stays deferred.

Privacy and security:

- Only admin accounts can open `/admin`. This is checked on the server for every request, not just in the menu.
- The page isn't indexed by search engines.
- Every admin action is logged.
- No IP addresses or precise locations are stored. At most, a country derived from the request.
- The privacy page says what is collected.
- A setting lets players turn analytics off. "Do Not Track" is respected.

Server impact: small. One batched request per player per minute, plus one small table with daily summaries.

Done when:

- The dashboard shows real data from a test session.
- Non-admins get "403 Forbidden" on every admin route.
- Turning analytics off stops all sending.
- Old events are summarised and deleted after 30 days.

What was built:

- **Browser** (`src/game/analytics/`):
  - One shared list of allowed events and fields. The server applies the same list.
  - Events wait in memory and go in one batch about once a minute, never while flying, plus a final `sendBeacon` when the tab closes.
  - Each browser gets a random visitor ID. It is not linked to the IP address.
  - A new Settings → Display toggle, "Share usage statistics", turns it off. Do Not Track and Global Privacy Control turn it off automatically.
- **Events tracked:**
  - session start and end, and load time
  - the funnel: menu, first flight, take-off, first landmark or gate
  - mode, aircraft and paint at each run start
  - features: hangar, customiser, tutorial done or skipped, room create/join/leave, voice, crew, formation, map, guide, replay
  - the names of changed settings (never their values)
  - seconds in each fps band per quality tier, automatic quality changes, JavaScript errors and lost WebGL contexts
- **Server:**
  - `POST /api/analytics` accepts known events only, at most 60 events and 16 KB per batch, about one batch a minute per player. It always answers 204, ignores batches sent with DNT/GPC, and never stores the IP (it is used only as a rate-limit key).
  - Database migration 2 is additive. It adds `analytics_events`, `analytics_daily` and `admin_log`.
  - An hourly rollup turns whole days older than 30 days into daily totals and deletes those events, in one transaction.
- **Admin access:** `/admin` and `/api/admin/*` are open to registered accounts listed in the new `ADMIN_EMAILS` setting. The custom server checks every such request before Next.js sees it, and each route checks again.
- **Dashboard (`/admin`):**
  - Overview: players today, this week and this month; new and returning; sessions and average length; online now; a 90-day daily chart.
  - Modes and features, the drop-off funnel, live rooms from server memory (refreshed every 10 s while open), load times and fps bands by device and tier, and errors with first and last seen.
  - Player lookup (registered players only) with removal of leaderboard entries.
  - The admin log records every search, player view and removal.
  - The page is marked noindex, and `robots.txt` now disallows `/admin` and `/api/`.
- **Privacy page** (`/privacy`): what is stored, what the statistics contain, and how to turn them off. Linked from the footer.

Measured on a local test setup (a Postgres server running inside Node through PGlite, since Docker wasn't running):

- **403 everywhere:** 17 admin requests each, signed out and as a registered non-admin, all got 403. That includes encoded and doubled paths (`/%61dmin`, `//admin`, `/api//admin/…`) and a moderation POST. Admins got 200. A moderation POST from another site got 403.
- **A real test session** (load, menu, take-off, close the tab) showed on the dashboard:
  - 1 player and 1 new player
  - funnel: 1 loaded, 1 menu, 1 flight, 1 take-off
  - mode "mission" and aircraft "fighter"
  - load 4.0 s
  - 26 s at 60 fps and 1 s at 30–60 fps on Medium
  Nothing was sent while flying.
- **Turning it off:** with the setting off, the browser made no analytics requests. A batch sent with `DNT: 1` was not stored.
- **Rollup:** events from 35 and 40 days ago became 8 daily rows and were deleted. A 10-day-old event stayed. A second run changed nothing.
- **Moderation:** removing a score deleted it and logged the admin, the player and the reason.
- **Frame pacing:** Low 60.0–60.1 fps and High 59.0–59.9 fps. The Phase 4 build measured back to back gave Low 60.0 and High 58.4. Time to menu was 5.2–5.8 s for both builds this time (the laptop was warmer than in Phase 4), so no change. The analytics script adds about 2 KB.
- **Tests:** 144 unit tests pass. 8 are new, for batch validation, privacy signals, the rollup cut-off and the admin check.

Not tested: a real production Postgres (the SQL ran on PGlite, which is Postgres 17 compiled to WebAssembly), and the country code. nginx doesn't send a country header, so the country is stored empty for now.

To turn the dashboard on in production, set `ADMIN_EMAILS` in the server's `.env` to your account's email and restart the app container. Migration 2 runs by itself at startup.
- Gameplay frame pacing doesn't change.

---

## Phase 6: UI and UX of the menus and in-game screens ✅

**Goal:** every screen a player moves through, from the menu to the end of a flight, is clear, quick to use and consistent on desktop and phone. The Phase 5 drop-off funnel shows which screens to fix first, and whether the fixes worked.

Main menu (problems seen on the live site):

- Eleven buttons have nearly the same weight, so nothing says "start here". Give the menu one clear primary action (fly now, in the last mode played) and make the four modes the next level. Hangar, rooms, leaderboards, guide, history, settings and profile become a quieter secondary row.
- The icons are inconsistent: some buttons have emoji and others none, and Hangar and Dogfight share the same plane icon. Use one icon set, drawn in code, on every button.
- The account button ("Saroj Dhakal") looks like another menu item. Move it to a corner as a profile chip.
- The stats row (best score, Himals discovered, flights) sits far below the buttons and is easy to miss. Place it near the profile chip, or show it as a small progress card.
- The showcase background puts the camera close to a mountain, where the terrain looks blurry and blocky behind the text. Frame the jet and a distant skyline instead, and keep text contrast at 4.5:1 or more over the background.

Other screens before the flight:

- Mode screens (Explore, Race, Strike, Dogfight), hangar, rooms and lobby, settings, history, guide and account all use the same spacing, type sizes, buttons and back navigation.
- Fewer steps from the menu to the first flight. A first-time player gets one suggested flight with the tutorial, not a choice of everything.
- The loading screen shows clear progress and a tip, so the wait feels shorter.

While the game is running:

- The pause menu, the crash and respawn screen, countdowns, toasts and hints, and the in-flight map get one consistent style, with readable text over any background.
- HUD layout check on phones: fix the altitude box overlapping the joystick area, respect the safe areas on notched phones, and make all touch targets at least 44 px.
- Results screens get their full redesign in Phase 8. This phase only aligns their style with the rest.

For everyone:

- Menus work with keyboard and gamepad, and show a visible focus.
- Colour-blind and high-contrast themes are checked on every screen.
- Bigger text (the HUD text size setting) also scales the menus.

Server impact: none.

Done when:

- Fewer players drop off between "Reached the menu" and "Started a flight" in the Phase 5 funnel, measured over the same length of time before and after.
- Every screen passes automated checks for overlaps and contrast at 1280×720, 844×390 and 640×360.
- Load time and frame pacing are unchanged.

What was built:

- **One icon set** (`src/components/ui/icons.tsx`): about 50 line icons on a 24 px grid, drawn as inline SVG. They replace the emoji on menu, mode, pause, results, hangar, history, lobby, HUD and touch buttons. Medals are drawn too.
- **Shared look:**
  - Panels, buttons, tabs and option cards share one set of tokens: radius, hover, a pressed state and focus rings.
  - Small captions use a monospaced instrument style.
  - Every screen title has a back button and an optional mode icon in the mode's colour.
  - The mode names, colours and start locations live in one file (`meta.ts`), used by the game and the home page.
- **Main menu:**
  - The primary action is "Fly now": Explore from the chosen start, or "First flight" with the tutorial for new players. Enter also starts it.
  - Below it, the four modes are a list, each with its icon, a one-line description and its colour on hover.
  - A quieter row holds the current jet and paint (opens the hangar), then Rooms, Rankings, Guide, History and Settings.
  - The account is a profile chip in the top-right corner.
  - A progress strip shows best score, himals found (with 10 segments) and flights.
  - Landscape phones get a two-column layout.
- **Menu camera:** it now circles slowly from just below the jet, so the jet is seen against sky and distant ridges. The jet sits in the right third of the screen, clear of the menu, and the offset adapts to the screen's shape.
- **Loading screen:** a ridgeline drawing, a thin progress bar with a percentage, and a tip.
- **Phones:**
  - The altitude box sits higher on touch layouts, clear of the joystick ring.
  - Top touch buttons are 44 px.
  - Toggles, sliders, tabs and drop-downs are at least 44 px tall on touch screens.
  - The menu's corner controls are 44 px.
- **Keyboard and gamepad** (`nav.ts`): arrow keys move focus to the nearest control in that direction, on every menu screen.
  - A gamepad's D-pad or stick does the same, A selects and B goes back.
  - The hangar panel is now a dialog, so it takes part too.
- **Themes:**
  - The main menu keeps light text in the light theme, since it always sits on a dark scrim.
  - Difficulty labels use the theme's colours.
  - Team names are darkened on light panels.
  - The colour-blind blue and orange have darker variants for the light theme.
  - The high-contrast theme's yellow buttons use black text.
- **Home page (`/`):**
  - A plain "Fly the Himalaya." headline with no gradient text.
  - The skyline labels Cho Oyu, Sagarmatha and Lhotse with their real heights.
  - An instrument-tape row of facts.
  - Numbered sections (01–07) with left-aligned headings.
  - The four modes as columns separated by hairlines.
  - The features as a spec sheet, and the Strike chapters as a route with pins.
  - Race courses as a numbered table.
  - Primary buttons are solid crimson, and the logo is a drawn summit.

Measured (local production build, GPU idle):

- **Automated checks** (`uxcheck`: overlaps between controls, clipping, touch targets under 44 px on phones, and text contrast sampled from the screenshot):
  - Screens: main menu, Explore, Race, Strike, Dogfight, Settings and the touch HUD.
  - Sizes: 1280×720, 844×390 and 640×360.
  - 0 failures and 0 warnings in the default theme, the light theme and the high-contrast theme, each with colour-blind mode on.
  - The first run found 64 problems: small toggles, sliders and tabs on touch, low-contrast captions, white text on the high-contrast yellow, and the light theme's menu.
- **Keyboard:** arrow keys moved focus through the menu, the Strike screen and back with Escape, and Enter on the menu started a flight. No page errors.
- **Load and frame pacing**, Phase 6 build against the Phase 5 build measured right after:

  | | Phase 5 | Phase 6 |
  |---|---|---|
  | Menu ready, Low / High | 3.2 / 2.7 s | 3.2 / 2.7 s |
  | Frame rate, Low / High | 60.0 / 60.0 fps | 60.0 / 60.0 fps |
  | p99 frame time | 17.1 ms | 17.0–17.1 ms |
  | JS / CSS | 424 / 12 KB | 429 / 15 KB |

Still to do:

- The funnel measurement needs a week or two of production data after this deploy: compare "Reached the menu" to "Started a flight" on `/admin` before and after.
- The HUD text-size setting doesn't scale the menus yet. It moves to Phase 8 with the results redesign.
- Gamepad navigation was checked in code only: no gamepad was connected for testing.

---

## Phase 7: pilot progression ✅

**Goal:** reward exploring, precise flying, racing, cooperation and campaign progress, with no pay-to-win.

Scope:

- XP, levels and ranks.
- Achievements.
- A discovery passport for landmarks and summits.
- Flight hours and personal records.
- Cosmetic rewards: profile banners, callsign titles, badges and paints.

Storage:

- Progress is worked out in the browser and saved locally.
- Registered players also sync a compact summary to the server.
- The server only accepts progress from online play that it has validated.

Server impact: small. Database tables are added without changing existing ones, and there is no extra traffic during flight.

Done when:

- Guest progress and registered-player progress both migrate.
- The server rejects faked progress.

What was built:

- **Two kinds of progress:**
  - *Local progress* is worked out in the browser from every flight, race and battle, and saved with the rest of the save (save format v3). It drives the pilot's own level, achievements, passport, records and rewards.
  - *Verified progress* is XP the game server credits itself, only for online races and battles it refereed. Other players only ever see verified progress: the rank badge and title in the lobby, and earned paints in rooms.
  - When a signed-in pilot opens the game, verified XP can raise local XP (so a new browser starts from it) but never lowers it.
- **XP** (`src/game/progression/xp.ts`, shared by browser and server):
  - Flights: air time (capped at 300 XP per flight), new places (150 for a himal, 75 for a landmark), revisits, landing, smooth touchdown (under 1.5 m/s sink), completed missions, a low pass, and score.
  - Races: finish, gates and a personal best. Online races add a place bonus and pilots beaten.
  - Battles: sortie, kills (capped at 25) and the win, scaled by Strike difficulty.
  - Flights under 15 seconds earn nothing, so restarting can't farm XP.
- **Levels and ranks:** 60 levels with slowly rising costs, and ten air-force ranks from Cadet to Air Marshal. The insignia is drawn as a shoulder board with gold stripes.
- **28 achievements** in six groups: exploring, precision, racing, combat, crew and co-op, career. Locked ones show progress towards them.
- **Passport:** a stamp with the date for each of the 14 places (10 himals, 4 landmarks). Starting on a runway counts once the jet is airborne.
- **Records and flight hours:** longest flight, top speed, lowest pass without crashing, highest above ground, softest touchdown, landings, races, battles and most kills in one battle.
- **Cosmetic rewards** (none change how a jet flies):
  - Callsign titles, unlocked by level.
  - Profile banners, unlocked by level or achievement.
  - Up to three badges (earned achievements) on the profile card.
  - Three earned paints (Alpenglow, Glacier, Summit) at levels 8, 16 and 25, in a new "Earned" hangar collection. Locked paints show the level they need.
- **Screens:**
  - A rank chip (insignia, level, XP bar) in the menu's top-right corner opens the new Pilot screen: Overview, Achievements, Passport and Rewards.
  - The results screen shows XP earned line by line, level-ups and new achievements.
  - Level-ups, promotions and achievements also pop up as toasts.
- **Server** (`src/server/progress.ts`):
  - A new `pilot_progress` table (migration 3, additive). Online races already on record are credited once, using the same numbers as `xp.ts`.
  - Rooms credit XP when a race or battle ends, only for signed-in players. Racers who aren't signed in still count towards the place bonus.
  - `/api/me` returns the verified summary. `POST /api/progress` sets the title other players see, and refuses titles the verified level hasn't earned. Posted XP or levels are ignored.
  - In rooms, a player's verified level and title are loaded once on connect (one query). An earned paint without the verified level is shown to others as Himal grey, with a note to the player.
  - When a guest logs into an existing account, the guest's verified progress is added to the account's.
  - The protocol version is now 4 (new paint ids, level and title).
- **Migration:**
  - v2 saves rebuild local progress from what they kept: flight history, totals, himals found and race bests.
  - Air time and flights older than the kept history still count.
  - The `progression` flag is now on by default (`?flags=-progression` turns it off).

Measured (local production build, GPU idle):

- **Tests:** 168 unit tests pass (was 144). New tests cover levels, XP, achievements, the v2 to v3 migration, sanitising faked saves, refusing locked cosmetics, room credit and the earned-paint check.
- **Server checks against a real Postgres engine (PGlite):** 15 of 15 passed.
  - Migration 3 credits an old online race with exactly the XP `xp.ts` gives, and doesn't credit solo time trials.
  - Race and battle credit add up correctly.
  - Locked and junk titles are refused, and a stored title above the level isn't shown.
  - A guest's progress is added when the guest merges into an account.
- **API from outside:**
  - `/api/me` carries the verified summary.
  - A faked title gets 422, and posted XP and levels are ignored.
  - Signed out gets 401; a cross-origin POST gets 403.
- **Old save in the browser:** a v2 save with no progress data loaded at level 2, with 3 achievements and Sagarmatha and Lhotse stamped. No page errors.
- **Automated layout and contrast checks** (`uxcheck`), now also covering the Pilot screen, its tabs and the results screen with XP:
  - 0 failures and 0 warnings at 1280×720, 844×390 and 640×360.
  - Same result in the default, light and high-contrast themes (light and high contrast with colour-blind mode on).
  - The first run found the rank chip pushing the menu footer off-screen and over the bright sky. The chip moved to the top corner.
- **Load and frame pacing**, Phase 7 build against the Phase 6 build measured right after:

  | | Phase 6 | Phase 7 |
  |---|---|---|
  | Menu ready, Low / High | 3.28 / 2.68 s | 3.23 / 2.67 s |
  | Frame rate, Low / High | 60.0 / 60.0 fps | 60.0 / 60.0 fps |
  | p99 frame time | 17.0 ms | 17.1 ms |
  | JS / CSS | 429 / 15 KB | 439 / 16 KB |

Not tested:

- No 8-player room was re-measured. The changes add no traffic during flight: one database query when a player connects, one write per player when a round ends, and two optional fields in room info.
- Earned paints and titles were checked in room unit tests, not in a live room with several browsers.
- No real phones.

---

## Phase 8: results screens and race upgrades ✅

**Goal:** a satisfying end to every flight, and more reasons to race again.

Scope:

- Results screens for every mode, showing:
  - score, duration, top speed and distance
  - discoveries, finishing place and medal
  - records broken, XP earned and achievements
- Quick actions on the results screen: play again, next race or mission, view replay, customise aircraft.
- Race upgrades:
  - split times at checkpoints
  - a clean-flight bonus
  - ghost racing against your personal best, with ghosts stored only in your browser

Server impact: none beyond the existing results checks.

What was built:

- **Results screen** (`GameOver` in `src/components/ui/menus.tsx`), the same layout for every solo mode:
  - A heading with the mode, course and laps.
  - A large time or score, with the gap to your previous best.
  - Chips for a new best, the medal, a clean flight and the touchdown sink rate.
  - A stats grid: duration, top speed, distance flown, lowest and highest above ground, and gates or places visited.
  - "Records broken": each pilot record the flight beat, with the old and new values. A record set for the first time is not listed.
  - The XP earned, level-ups and new achievements (from Phase 7).
  - Online race and battle results also show the XP earned. If the server credits verified XP a few seconds later, it is merged into the same list.
- **Quick actions:** Again, Next, Replay, Hangar and Menu.
  - Next starts the next course (with its usual laps) after a race, or the next start location after a mission, score run or free flight.
  - Hangar opens the hangar and Back returns to the results.
  - On short landscape phones the actions fold into one row of icon buttons that keep their labels for screen readers.
- **Race upgrades:**
  - *Split times:* at each gate the popup shows how far ahead or behind your best run you are (amber when behind). The finish shows the gap too.
  - *Clean flight:* a race with no bumps and no crash shows a "Clean flight" chip and earns 50 XP. Clean races are counted in the pilot's records.
  - *Ghost:* solo races record your path 10 times a second (`src/game/race/ghost.ts`). A new best saves the ghost in the browser only, as compact binary text: about 19 KB for a 72-second lap. Old ghosts are removed first once 600 KB is used. Next time, a translucent jet flies your best run beside you. "Race your ghost" in Settings turns it off.
- **Distance flown** is now tracked for every flight. It feeds a new "farthest flight" record and the lifetime distance.
- **Text size now scales the menus too** (carried over from Phase 6). The setting is renamed "Text size: HUD, labels and menus". Screens scale with it. The main menu scales only on tall screens (860 px or more), so short screens keep their layout.

Measured (local production build, GPU idle):

- **Tests:** 179 unit tests pass (was 168). New tests cover ghost recording timing, playback, split deltas, encoding and rejecting corrupt data, the storage budget, records broken and merging results.
- **Browser race run** at 1280×720 and 640×360, with a ghost made along the real Phewa course:
  - The ghost jet was visible in the race.
  - The results screen offered "Next: Kathmandu Valley Circuit", and Next started that race.
  - Hangar from the results and Back returned to the results.
  - No page errors.
- **Automated layout and contrast checks** (`uxcheck`): 0 failures and 0 warnings at 1280×720, 844×390 and 640×360.
  - Same result in the default, light and high-contrast themes (light and high contrast with colour-blind mode on), and at 140% text size.
  - At 140%, screen titles grow from 23 to 32 px and panels still fit.
  - The first runs found the main menu going off a 720 px screen at 140%, and the results actions taking too much of a 640×360 screen. Both are fixed as described above.
- **Race frame pacing** (Phewa, High, 15 s, two runs each): 60.0 fps and p99 17.0 ms both with and without the ghost; no frames over 33 ms.
- **Load and frame pacing**, Phase 8 build against Phase 7:

  | | Phase 7 | Phase 8 |
  |---|---|---|
  | Menu ready, Low / High | 3.23 / 2.67 s | 3.26 / 2.66 s |
  | Frame rate, Low / High | 60.0 / 60.0 fps | 60.0 / 60.0 fps |
  | p99 frame time | 17.1 ms | 17.1 ms |
  | JS / CSS | 439 / 16 KB | 443 / 16 KB |

Not tested:

- Ghosts on a real phone, and the ghost with Low quality on a weak GPU.
- XP on the online race and battle results was not checked in a live room with several browsers.
- No real phones.

---

## Phase 9: replay and photo mode ✅

**Goal:** watch, film and photograph flights.

Scope:

- Replays build on the existing replay buffer, stored in the browser with a size limit. Replays record compact state and events, not video.
- Playback controls: timeline, pause, playback speed and slow motion.
- Cameras: free camera, tracking, flyby and formation.
- A HUD on/off toggle.
- Photo mode only: depth of field, motion blur and colour grading.
- Screenshots generated in the browser.

Server impact: none. Replays and screenshots never go to the server.

Done when:

- Recording costs under 0.2 ms per frame.
- Storage stays within the limit.

What was built:

- **Flight recorder** (`src/game/replay/tape.ts`), replacing the old 20-second buffer:
  - Keeps the last 5 minutes of every flight, 20 samples a second, in fixed-size buffers (nothing is allocated while flying).
  - Each sample holds position, rotation, speed, throttle, and afterburner, gear and ground flags: 24 bytes.
  - It also marks moments on the timeline: gates, the finish, crashes, respawns, touchdowns, sonic booms and new places.
- **Replay player** (`src/components/ui/replay.tsx`), from the results screen:
  - A timeline with the flight's moments marked on it, and scrubbing.
  - Play and pause, 5-second skips, and speeds ¼×, ½×, 1× and 2× (slow motion slows trails and explosions too).
  - The crash plays out: the jet is gone from the crash until the respawn.
  - Keyboard: Space play/pause, ←/→ skip, `,`/`.` speed, C camera, H HUD, U clean view, P photo, Esc close.
- **Seven cameras** (`src/game/camera/cameraRig.ts`):
  - Auto (the cinematic orbit and flyby mix), plus chase and cockpit, reused from flight.
  - Formation: a wingman's view off the right wing.
  - Flyby: parked ahead of the jet, which flies past.
  - Tracking: a fixed spot the jet flies past; it turns and zooms to keep the jet the same size, then cuts ahead.
  - Free: drag to orbit, scroll or pinch to zoom.
- **HUD and clean view:** the flight HUD can be shown over a replay (speed, altitude and so on from the tape). Clean view hides everything until a tap or key.
- **Saved replays:**
  - Save keeps a replay in this browser.
  - History lists saved replays with Play and Delete, and how much of the replay space is used.
  - A saved replay plays with the aircraft and paint it was flown with.
  - Limits: 1.5 million characters (about 3 MB of browser storage) and at most 12 replays. The oldest go first, and the player is told how many were removed. A full browser storage fails cleanly with a message.
- **Photo mode**, from a replay or the pause menu of a solo flight. The moment freezes and a free camera orbits the jet. Effects exist only in photo mode:
  - Depth of field, focused on the jet or at a chosen distance.
  - Motion blur as a panning shot: the ground streaks behind a camera that follows the jet, and the jet streaks past a fixed camera.
  - Colour grade presets, exposure and vignette.
  - Depth of field and motion blur are one extra pass that reads a depth texture (`src/game/effects/postfx.ts`). It is created on entering photo mode and freed on leaving. On Low quality the effects chain is switched on for photo mode and off again afterwards.
- **Photos:** Take photo draws the frame again and saves a PNG in the browser (a download, or the share sheet on phones). The HUD and menus are never in the photo.

Measured (local production build, GPU idle):

- **Recording cost:** about 0.00003 ms per frame (0.017–0.027 µs per call, measured in Node with 2 million calls; target 0.2 ms). Copying a full 5-minute tape out for playback takes 0.26 ms, once per replay.
- **Storage:**
  - A 16-second flight is stored as 10,364 characters.
  - A full 5-minute tape is under 200,000 characters, so at least 7 fit the limit (unit test).
  - Unit tests check that the stored replays never pass the limit and that what the list shows matches what is stored.
- **Tests:** 194 unit tests pass (was 179). New ones cover the recording rate at different frame rates, the 5-minute window, events, playback, encoding, damaged data, the storage limits, full storage and a tampered list.
- **Browser run** at 1280×720, 844×390 and 640×360, Medium and Low quality, and in the light and high-contrast themes. All checks passed with no page errors:
  - Playback: 1× played 2.05 s in 2 s; ¼× played 0.50 s in 2 s.
  - Pause held, seeking landed on 6.00 s, and all seven cameras rendered.
  - The flight HUD, clean view, and photo mode from both the replay and the pause menu all worked.
  - The photo downloaded as a 1.5 MB PNG.
  - Save, play from History, and delete all worked.
  - The first runs found photo mode inheriting a far camera (the jet a speck), the formation view too tight, the tracking camera looking up at empty sky, and the controls running off a 640 px screen. All four are fixed.
- **Automated layout and contrast checks** (`uxcheck`): 0 failures and 0 warnings at 1280×720, 844×390 and 640×360.
- **Replay and photo frame pacing** (1280×720): 60 fps, p99 17.0–17.1 ms, no frames over 33 ms on High and Low. This includes photo mode with depth of field and motion blur at maximum.
- **Load and frame pacing**, Phase 9 against the Phase 8 build, two runs each, taking turns, GPU idle:

  | | Phase 8 | Phase 9 |
  |---|---|---|
  | Menu ready, Low / High | 3.41 / 2.96 s | 3.26 / 2.73 s |
  | Frame rate, Low / High | 60.0 / 60.0 fps | 60.0 / 60.0 fps |
  | p99 frame time | 17.0–17.1 ms | 17.1 ms |
  | JS / CSS | 443 / 16 KB | 453 / 17 KB |

  An earlier run, with the machine busy, showed both builds far slower (Phase 8 down to 15 fps). Those runs were thrown away.

Not tested:

- The share sheet on a real phone (the download path was tested), and pinch-to-zoom with real fingers.
- Replays that wrap past 5 minutes were tested in unit tests, not in a 5-minute browser flight.
- Saved replays don't keep the world theme or paint tweaks; they play in the current theme.

---

## Phase 10: new game modes, one at a time ✅

Each new mode reuses the existing physics, aircraft, terrain and networking, and has:

- objectives, an introduction or tutorial, scoring and difficulty levels
- a results screen
- solo play, plus multiplayer where it makes sense

Order:

1. Landing Challenge (reuses the most existing code)
2. Aerobatic Airshow
3. Formation Challenge (builds on the formation autopilot)
4. Sky Trials
5. Search & Rescue
6. Extreme Weather Survival

Each mode ships behind a feature flag until it is complete.

### 1. Landing Challenge ✅

Flag `landingChallenge`, now on by default (`?flags=-landingChallenge` turns it off). Solo only. Online would need the game server to referee touchdowns, which it can't do today without trusting the client, so it waits.

- **Menu:** a fifth mode card. On screens 521–820 px tall the main menu now puts the modes in a second column, and on very short phones the rows tighten, so all five fit.
- **Select screen** (`src/components/ui/landing.tsx`):
  - Three approaches:
    - Kathmandu 02: a straight-in final.
    - Kathmandu circuit: downwind, then a 180° turn back to a short final.
    - Lukla 06: up the Dudh Koshi gorge, a cut across the valley and a late right turn.
  - Three difficulties:
    - Cadet: gear down, hoops and guidance.
    - Pilot: starts fast and clean, you lower the gear.
    - Ace: no hoops or cues, gusts, strict scoring.
  - A briefing with a sketch of the path, the objectives, the tips, the final approach speed, the medal scores and your best on each.
- **Approaches** (`src/game/landing/landing.ts`):
  - Each approach is a list of waypoints in runway terms.
  - The corners are rounded into arcs a jet can fly: 900 m radius, or 700 m at Lukla, shrunk where legs are short. The last part is a straight final.
  - Every path was fitted to the real terrain file. The terrain was not changed.
  - Unit tests check each path against the terrain, 50 m either side. Lowest clearances: Kathmandu 02 47 m, circuit 63 m, Lukla 29 m. No leg is steeper than 6°.
  - Lukla's extended centreline climbs to nearly 400 m above the runway within 1.2 km, with mountains on the left. A late turn out of the gorge is the only way in, as at the real airport.
- **Landing flaps** (Landing Challenge only): with the gear down the wing makes twice the lift, for some extra drag. Without them the jet's stall speed at the alpha limit is about 84 m/s at Kathmandu and 90 m/s at Lukla, and none of the approaches could be flown.
  - The target speed is 1.22 × the stall speed with flaps, for the jet being flown at that runway's height. For the Himal F-7 that is 259 km/h at Kathmandu and 283 km/h at Lukla.
  - The aircraft physics for other modes is unchanged.
- **HUD** (`src/components/hud/LandingHud.tsx`, written about 12 times a second like the combat layer):
  - A panel with the approach, distance to the aim point, time left and hoops.
  - Glide-path and centreline diamonds, and a steering cue (Cadet and Pilot only).
  - Target speed against current speed, sink rate, a FLAPS tag and a GEAR DOWN reminder.
  - Hoops along the path, with the next one highlighted.
- **Rules and scoring** (`src/game/modes/landing.ts`), out of 10,000:

  | Part | Points | Full marks at |
  |---|---|---|
  | Touchdown sink | 3,000 | 0.6 m/s |
  | Distance from the aim point | 2,500 | within 30 m |
  | Centreline | 1,500 | within 1.5 m |
  | Alignment | 1,000 | within 1.5° |
  | Stopped on the runway | 2,000 | — |
  | Each bounce | −1,000 | — |

  - Tolerances scale with difficulty.
  - Medals: gold 8,500, silver 7,000, bronze 5,000.
  - The attempt fails on a crash, a touchdown short of the runway, running off the side or the end, or running out of time. A climb-away after touching down counts as a touch-and-go.
- **Results:** score and medal, the next medal, the touchdown numbers (sink, distance from the aim point, centreline, alignment, rollout, hoops), a breakdown of the score, the reason for a failure, and the change against your best.
  - Buttons: Fly again; Next, which moves to the next approach and then the next difficulty; and Replay.
- **Progress:**
  - Bests are kept per approach and difficulty, and never count as the flight high score.
  - XP: landing 60, smooth touchdown 40, medal 100/200/300, beating your best 60. A failed attempt earns nothing.
  - An approach never stamps the passport.

Measured (local production build):

- **Flyability.** A simple autopilot that only follows the HUD cues flew all nine approach and difficulty combinations with the real physics and terrain in Node. It banked at most 40°, flew Ace with gusts, landed every time and stopped on the runway. Scores ranged from gold on Kathmandu 02 Cadet (9,145) to below bronze on Lukla Ace (4,640).
- **Real game.** In the browser, the same autopilot flew through the game's own controls:

  | Approach | Size | Score | Medal | Hoops |
  |---|---|---|---|---|
  | Kathmandu 02 Cadet | 1280×720 | 8,914 | gold | 14/14 |
  | Lukla 06 Cadet | 1280×720 | 8,161 | silver | — |
  | Kathmandu circuit Pilot | 844×390 | 7,699 | silver | — |

  The result was saved as a best and earned XP. No passport stamps and no page errors.
- **What the autopilot runs caught, and what changed:**
  - The first approach speeds were at the stall, so landing flaps were added.
  - Sharp corners in the paths were rounded into arcs.
  - Lukla's final was too short to line up on, so the aim point moved to 300 m.
  - The steering cue now looks closer ahead near the runway.
- **Tests:** 222 unit tests pass (was 194). New ones cover geometry, guidance, scoring, medals, the approach order, path smoothing, approach speeds and flaps, terrain clearance, bests, save sanitising and XP.
- **Browser checks** at 1280×720, 844×390 and 640×360 passed: menu card, select screen and briefing, HUD in flight, a trimmed hands-off start, quit and results, Next, Fly again, back to the menu.
  - The first run found a landing attempt stamping the whole passport, the briefing showing the clean-wing speed, the HUD vanishing after a crash, and the steering cue hidden behind the touch buttons. All four are fixed.
- **Automated layout and contrast checks** (`uxcheck`, dark, light and high-contrast themes): 0 failures and 0 warnings. The first run found the tools row pushed off a 1280×720 screen by the fifth mode, and 42 px targets on phones. Both are fixed.
- **Landing flight frame pacing** (1280×720, 20 s on the approach with hoops and the landing HUD): Low 59.5 fps, p99 17.4 ms; High 59.6 fps, p99 17.2 ms. There were 4 and 1 frames over 33 ms (max 50 ms), in the first second after the approach started.
- **Load and frame pacing**, Phase 10 against the Phase 9 build, two runs each, taking turns:

  | | Phase 9 | Phase 10 |
  |---|---|---|
  | Menu ready, Low / High | 4.09–4.66 / 3.91–4.48 s | 4.60–4.78 / 4.05–4.45 s |
  | Frame rate, Low / High | 60.1 / 60.0–60.1 fps | 60.1 / 60.1 fps |
  | p99 frame time | 16.9–17.0 ms | 16.9–17.1 ms |
  | JS / CSS | 453 / 17 KB | 462 / 17 KB |

  **Not on an idle GPU:** another Chrome window outside the tests held the GPU at about 35% the whole time (it was 3.5% when testing began; the first runs, with it starting up, were thrown away). Both builds ran under the same load, taking turns, and came out the same. Menu-ready times are about 1 s slower than the Phase 9 notes for both builds because of that load. The landing code only runs in the Landing Challenge, so the Explore flight measured here does no new work.

Not tested:

- Flown by hand with real fingers on a phone, or with a real gamepad. The autopilot tests went through the touch stick input.
- Ace on Lukla has only been flown by the autopilot in Node, not in the browser.

### 2. Aerobatic Airshow ✅

Flag `airshow`, now on by default. Solo only: a display is judged on one jet, and nothing about it needs a second player.

- **Challenges hub.** The Landing Challenge card on the main menu became a **Challenges** card, which opens a list of all challenges with the medals won in each. The menu stays at five cards however many challenges are added. Escape from a challenge's briefing goes back to the hub.
- **Shared challenge framework** for this and the next four modes:
  - One `challenge` game mode (`src/game/modes/challenge.ts`) runs the time limit, the decision, the pause before the results and the flight record. Each kind of challenge is a session (`src/game/challenge/session.ts`) that sets the start, runs its rules each frame, fills the HUD and scores the attempt.
  - The engine gives sessions a marker target (the same on-screen marker as race gates), rings, race gates, a scene group for their own visuals, and weather (fog, snow, rough air) on top of the world's.
  - Generic HUD layer (`src/components/hud/ChallengeHud.tsx`), briefing screen and results body (`src/components/ui/challenge.tsx`).
  - Bests per kind, place and difficulty (`challengeBests` in the save, sanitised on load), never the flight high score. XP: 60 for a scored attempt, 100/200/300 for a medal, 60 for beating your best. Challenges never stamp the passport.
- **Venues:** Phewa Lake, the Kathmandu valley and the summit of Sagarmatha (thin air). The show height is set from the highest ground in and around the box, and the run-in from the south clears the terrain.
- **Difficulties:**

  | | Manoeuvres | Order | Box | Floor | Time |
  |---|---|---|---|---|---|
  | Cadet | roll, loop, knife edge, inverted pass | any | 2.6 km | 150 m | 7 min |
  | Pilot | + Immelmann | fixed | 2.0 km | 200 m | 7 min |
  | Ace | + split-S | fixed | 1.6 km | 250 m | 6 min |

- **Judge** (`src/game/challenge/airshow.ts`): recognises each manoeuvre from the jet's body rates and attitude, without any button to press. It scores how well the heading and height were held (and, for the Immelmann and split-S, how close to a reversal). A manoeuvre flown outside the box keeps half its points (three quarters on Cadet). On Cadet a better repeat replaces the earlier one. On ordered shows a manoeuvre out of turn is called but doesn't count.
- **Score** out of 10,000: manoeuvres 8,000, pace 1,000 (full with 40% of the time left), show floor 1,000 (−350 each time below it). A show cut short by time or the pause menu still scores what was flown. Medals are the same as the Landing Challenge.
- **Briefing:** what the judges look at, a step-by-step guide to each manoeuvre in that difficulty, tips for the venue and the medal scores.
- **HUD:** the next manoeuvre and how to fly it, progress, time, judging calls ("LOOP · 86%", "NEXT IS THE KNIFE EDGE"), floor and box warnings, the distance to the box, and a marker to the show centre when you are away from it.
- **Fixed on the way:** Strike and Dogfight flights no longer stamp the whole passport. Battles mark every place as visited, and the record carried them through.

Measured (local production build):

- **Judge with the real flight model.** Unit tests fly each manoeuvre with the game's physics and a scripted pilot: roll, loop, knife edge, inverted pass, Immelmann and split-S are each recognised, and the loop is never mistaken for an Immelmann or split-S (or the other way round).
- **Real game.** An autopilot flying through the game's own touch controls:

  | Show | Size | Score | Medal |
  |---|---|---|---|
  | Phewa Lake Cadet | 1280×720 | 8,895–8,897 | silver |
  | Kathmandu Valley Pilot (with the Immelmann) | 844×390 | 7,637 | silver |

  It lost points for its loops (about 210 m off its entry height) and for drifting out of the box on the later manoeuvres. No page errors, one best saved, no passport stamps. The hub and briefing were also checked at 640×360.
- **UX audit** (now covering the hub and the airshow briefing): 0 failures and 0 warnings at all three sizes in the dark, light and high-contrast themes.
- **Performance**, on an idle GPU (3.2% before the runs), interleaved with the Landing Challenge build:

  | | Landing Challenge | Airshow |
  |---|---|---|
  | Menu ready, High | 3.21–3.51 s | 2.75–3.29 s |
  | Frame rate, Low / High | 60.0 / 60.0–60.1 fps | 60.0 / 59.9–60.0 fps |
  | p99 frame time | 17.1–17.2 ms | 17.0–17.1 ms |
  | JS / CSS | 462 / 17 KB | 470 / 17 KB |

  During the airshow flight itself the HUD frame counter read 60 fps throughout.

Not tested:

- Flown by hand, on a real phone or with a gamepad.
- The Sagarmatha venue and Ace in the browser. The judge's split-S was checked in the unit tests only.

### 3. Formation Challenge ✅

Flag `formation`, now on by default. Solo, with an AI lead. Online formation flying with real people already exists (the formation autopilot in Explore rooms). A judged version would need the game server to check positions, so it waits.

- **The lead** is a second jet in the scene (`src/game/challenge/formationSession.ts`). It flies an oval: two straights joined by 3.5–4 km turns.
  - It is drawn at the same instant as your own interpolated jet, so it doesn't jitter at close range.
  - It banks with the turn, rolling in over about 3 seconds.
- **Lead routes** (`src/game/challenge/formation.ts`): Pokhara Valley, Kathmandu Valley and Chitwan Plains.
  - The route is lifted to at least 220 m above the ground under and beside it, with climbs and dives held to 7°.
  - It is only ever raised, never lowered, and the terrain itself is unchanged.
  - The first version followed the race courses' gates. Their corners needed banks of 76–87°, so it was replaced.
- **Slots:** right wing, left wing, trail and far right. The wing slots are the formation autopilot's own positions (`wingOffset`). Judging measures in the lead's level frame.
- **Difficulties:**

  | | Lead speed | Judged within | Slot changes |
  |---|---|---|---|
  | Cadet | 540 km/h | 40 m | none (right wing) |
  | Pilot | 594 km/h | 28 m | every 45 s |
  | Ace | 648 km/h, ±36 km/h | 20 m | every 35 s |

  After a slot call there are 8 seconds to get across before judging resumes.
- **Score** out of 10,000:
  - Position, 8,000: the time-weighted average of the position quality. Quality is 1 within the judging distance and falls to 0 at four times it.
  - Discipline, 2,000: −500 for each time you are more than 400 m out, −300 for each pass within 16 m of the lead.
  - The attempt fails if you fly into the lead (within 9 m), lose it (more than 2 km away for 6 s) or run out of time.
- **HUD:** the slot and both speeds, progress round the route, a cue for which way to move (move up, drop back, left, right, higher, lower, or "in position"), the distance to the slot with the share of time in position, and the marker to the slot when far from it.
- **Briefing:** how to hold a slot, how slot calls work, and tips for each route.
- **Fixed on the way:** primary buttons lightened on hover, which put their white label at 4.45:1 against crimson, under the 4.5:1 minimum. They now darken. The same fix was made on the public site's button.

Measured (local production build):

- **Routes over the real terrain** (unit tests):

  | Route | Length | Lowest clearance | Steepest | Bank at Ace's top speed |
  |---|---|---|---|---|
  | Pokhara | 36 km | 219 m | 7.0° | 46° |
  | Kathmandu | 34 km | 229 m | 7.0° | 46° |
  | Chitwan | 41 km | 219 m | 7.0° | 43° |

- **Flyable.** A wingman autopilot that uses only the jet's controls and the lead's pose flew all nine route and difficulty combinations in Node with the real physics and terrain. All nine reached the end, with average position quality of 70–98%.
- **Real game.** In the browser, a cruder autopilot that only knows the slot marker:

  | Run | Size | Score | Frame rate (min / average) |
  |---|---|---|---|
  | Kathmandu Valley Cadet | 1280×720 | 6,287–6,729 | 58 / 60.0 |
  | Chitwan Plains Pilot (slot calls) | 844×390 | 3,841–7,003 | 59 / 60.0 |
  | Pokhara Valley Ace (speed changes) | 640×360 | 6,726 | 59 / 60.0 |

  Earlier versions of this autopilot showed two real outcomes: crossing straight through the lead on a slot change is judged a collision, and drifting a kilometre wide in a turn led into the Chitwan hills. With it fixed to cross behind and below, both runs finished. No page errors.
- **Found by the browser run:** position quality was being summed per frame instead of per second (a 2,697% average). It was fixed before these numbers.
- **UX audit** (now covering the Formation briefing): 0 failures and 0 warnings at all three sizes in the dark, light and high-contrast themes.
- **Performance**, on an idle GPU (2.6–3.3%), interleaved with the Airshow build:

  | | Airshow | Formation |
  |---|---|---|
  | Menu ready, High | 3.26–3.30 s | 2.94–3.86 s |
  | Frame rate, Low / High | 59.8–60.0 / 60.0–60.1 fps | 60.0 / 60.1 fps |
  | p99 frame time | 16.9–17.3 ms | 16.9–17.1 ms |
  | JS / CSS | 470 / 17 KB | 473 / 17 KB |

  An earlier formation run fell to 23–35 fps while the user's own Chrome window held the GPU at 95%. Those runs were repeated once it was idle again.

Not tested:

- Flown by hand, on a real phone or with a gamepad.

### 4. Sky Trials ✅

Flag `trials`, now on by default. Solo. The race courses already have online play. Judged trials online would need the server to check speed and attitude at each gate, so they wait.

- **Courses:** the race courses Phewa Sprint, Kali Gandaki Gorge and Khumbu Run, with their own gates (`buildCourse`) and gate visuals. The gates must be flown in order, and a missed gate has to be flown again.
- **Trials** (`src/game/challenge/trials.ts`), judged at the moment the jet crosses the ring:

  | Trial | Meets it when | Cadet | Pilot | Ace |
  |---|---|---|---|---|
  | Speed gate | faster than | 650 km/h | 750 | 850 |
  | Slow and dirty | gear down and slower than | 450 km/h | 420 | 400 |
  | Bullseye | within this of the centre | 45 m | 35 | 25 |
  | Knife-edge gate | banked past | — | 60° | 75° |
  | Climbing gate | climbing at | — | 12° | 18° |
  | Inverted gate | rolled past | — | — | 150° |

  - Cadet has a trial at every other gate; Pilot and Ace at every gate.
  - A met trial scores 60–100% depending on the margin.
- **Thin air:** a slow gate is swapped for a Bullseye where the limit isn't at least 1.15 × that aircraft's stall speed at the gate's height. The Khumbu summit gate, at about 9,100 m, is the case: the stall speed there is about 460 km/h. A test checks every remaining slow gate on every course, difficulty and aircraft.
- **Score** out of 10,000:
  - Gates, 7,000: 30% of each gate's share for flying through it, 70% for its trial.
  - Time, 3,000: full at par, nothing at twice par. Par is the course length at 720 km/h plus 10 s.
  - Running out of time fails the attempt.
- **HUD:** the next gate's trial and what it needs, gate count, time against par, current speed, a ✓ or ✗ call as each gate is crossed, the existing gate rings with the next one highlighted, and the marker to the next gate.
- **Fixed in the shared framework:** an airshow or trials attempt that ran out of time no longer says "Challenge complete". Trials now fail on time; a part-flown airshow still scores, headed "Time's up".

Measured (local production build):

- **Judging in the real game.** A physics autopilot proved unreliable on these courses: it climbed over the ridges beside the line, then arrived too high and too fast and orbited the gate. So the browser check drives the jet along the line between gates at each trial's speed and attitude. That exercises the game's own gate detection, trial judging, HUD, scoring, results and save, but not how hard the courses are to fly. These are the existing race courses, which have been flown since Phase 8.

  | Run | Size | Result |
  |---|---|---|
  | Phewa Sprint Cadet, trials met | 1280×720 | 9,915: speed, bullseye, slow and dirty all met |
  | Kali Gandaki Ace, trials met | 844×390 | 9,156: two speed, two inverted, slow, knife edge, bullseye and climbing gates all met |
  | Kali Gandaki Pilot, trials missed on purpose | 640×360 | 5,104: all eight judged as missed, gates and time still counted |

  The rail runs are faster than par because they fly straight lines. No page errors.
- **UX audit** (now covering the Sky Trials briefing): 0 failures and 0 warnings at all three sizes in the dark, light and high-contrast themes.
- **Performance**, interleaved with the Formation build. **Not on an idle GPU:** something outside the tests held it at 12–16% during these runs, against 3% idle.

  | | Formation | Sky Trials |
  |---|---|---|
  | Menu ready, High | 3.18–3.90 s | 3.33–4.32 s |
  | Frame rate, Low / High | 60.1 / 60.0 fps | 60.0–60.1 / 60.0 fps |
  | p99 frame time | 17.1–17.5 ms | 17.0–17.1 ms |
  | JS | 473 KB | 475 KB |

Not tested:

- Flown by hand.
- The Khumbu Run in the browser. The rail driver hits the Everest face 2 km before the summit gate, because it climbs a straight line rather than flying the valley. The run has no other new rules.

### 5. Search & Rescue ✅

Flag `rescue`, now on by default. Solo. A shared search would need the server to agree on who found each survivor and to check the landing, so it waits.

- **Areas** (`src/game/challenge/rescue.ts`), each with five survivor sites at real places and a base runway to come home to:

  | Area | Base | Sites, in the order the levels add them |
  |---|---|---|
  | Kathmandu Valley | Kathmandu | Chandragiri, Shivapuri, Nagarkot, Phulchowki, Dakshinkali |
  | Langtang | Kathmandu | Dhunche, Gosaikunda, Kutumsang, Kyanjin Gompa, Melamchi |
  | Khumbu | Lukla | Phakding, Khumjung, Thame, Pangboche, Dingboche |

- **Finding a survivor:** a pass close to the smoke, low over the site and slow enough.

  | | Cadet | Pilot | Ace |
  |---|---|---|---|
  | Survivors | 3 | 4 | 5 |
  | Within | 450 m | 320 m | 230 m |
  | Under, above the site | 400 m | 300 m | 220 m |
  | Slower than | 520 km/h | 450 km/h | 400 km/h |
  | Hoops home | yes | yes | no |
  | Time limit | 12 min | 12 min | 11 min |

  - Over high sites the speed limit rises so it stays at least 1.25 × the jet's stall speed there. On Khumbu Ace it is 440–450 km/h.
  - The HUD panel names the nearest survivor not yet found and its limits.
  - Near a site, the cue says what is missing: lower, slower or closer.
- **Going home:** once all are found, the approach hoops for Kathmandu 02 or Lukla 06 appear (Cadet and Pilot), and the landing flaps come down with the gear, as in the Landing Challenge.
  - The attempt ends when the jet stops on the base runway.
  - Stopping anywhere else fails it: "Landed away from base".
  - Landing before everyone is found still ends the attempt, and scores the survivors found so far.
- **Score** out of 10,000:
  - Survivors, 6,000, shared equally.
  - Landing, 2,000: full under 1 m/s sink, nothing at 4 m/s.
  - Time, 2,000: full at par, nothing at twice par. Par is the route from the start through the sites (nearest first) to the runway at 500 km/h, plus 90 s.
  - Running out of time fails the attempt.
- **Visuals:** smoke puffs that rise, spread and lighten, and turn green once that survivor is found. All sites share one instanced draw. Each site also has a flashing flare.
- **Real terrain tests:**
  - Every site can be passed on a straight line that dives in and climbs out at 24°, keeps 60 m off the ground and is still at least 60 m under the Ace height limit. This check replaced Syabrubesi, Langtang village and Helambu, which sit in gorges too steep for that.
  - The speed limit stays a margin over every jet's stall speed at every site.
  - The start is at least 300 m above the ground.
  - Par fits inside 75% of the time limit.
- **Hoops fix found in testing:** the approach hoops counted as passed whenever the jet was beyond a hoop's plane. Coming home from the north (Langtang) puts the jet beyond every hoop at once, so the guidance skipped to the runway. A hoop now counts only when the jet crosses its plane forwards within 700 m of it. Flying through a later hoop also moves past ones missed before it.

Measured (local production build):

- **The whole attempt in the real game.** A rail driver moves the jet towards each site at 342 km/h and 150 m above it, then follows the hoops, or on Ace the Lukla 06 waypoints. Near the runway it hands over to the flight physics for the touchdown and rollout, at idle. That covers finding, the HUD, the hoops, the landing, the stop on the runway, scoring, results and the save. It does not show how hard the search is to fly.

  | Run | Size | Result |
  |---|---|---|
  | Kathmandu Valley Cadet | 1280×720 | 8,625: 3/3 found, 176 s against a 247 s par |
  | Langtang Pilot | 844×390 | 8,625: 4/4 found, 365 s against a 450 s par |
  | Khumbu Ace, no hoops | 640×360 | 8,427: 5/5 found, 192 s against a 258 s par |

  - Every run lost landing points: the handover to the physics touches down at 3.1–3.4 m/s.
  - 59–60 fps throughout, and no page errors.
- **Problems in the test driver along the way** (not game bugs):
  - It hit the Kyanjin valley wall climbing out.
  - It dived for the runway as soon as the last survivor was found.
  - It flew a straight-in final into Lukla, which the terrain does not allow.
- **UX audit** (now covering the Search & Rescue briefing): 0 failures and 0 warnings at all three sizes in the dark, light and high-contrast themes.
- **Performance**, interleaved with the Sky Trials build, two rounds each, GPU idle (about 3%):

  | | Sky Trials | Search & Rescue |
  |---|---|---|
  | Menu ready, High | 3.17–3.18 s | 2.84–3.25 s |
  | Frame rate, Low / High | 60.0–60.1 / 60.0–60.1 fps | 60.0 / 60.0 fps |
  | p99 frame time | 17.0–17.1 ms | 17.0–17.1 ms |
  | JS | 475 KB | 479 KB |

Not tested:

- Flown by hand.
- A missed pass (too high or too fast) in the browser. The unit tests cover the limits.

### 6. Extreme Weather Survival ✅

Flag `storm`, now on by default. Solo. The lightning is random per attempt, so online play would need the server to own the storm and the strikes. That waits.

- **Routes** (`src/game/challenge/storm.ts`): five checkpoints each, from the start to clear air beyond the storm.

  | Route | Checkpoints |
  |---|---|
  | Valley Thunderstorm | Budhanilkantha, Sankhu, Godavari, Kirtipur, Nagarjun |
  | Monsoon Front | Dhading, Trishuli, Kakani, Thankot, Kirtipur |
  | Khumbu Blizzard | Lobuche, Dingboche, Tengboche, Namche, Lukla (down the valley) |

  - Each checkpoint's height is 230 m over the highest ground in a 600 m wide band along the legs either side, so the straight line between checkpoints clears the terrain by construction.
  - The original design ended with a landing. It was dropped because the last leg into the Kathmandu and Lukla approaches cuts the ridges (and Khumbu had no flyable entry at all). Search & Rescue already ends in a landing.
- **The storm:**
  - Fog, snow and camera shake everywhere, at the level's strength, plus gusts that push the jet.
  - **Storm cells**, dark cloud towers in the middle of legs spread along the route. Inside a cell the fog, snow, shake and gusts grow (gusts up to 2.5×), and lightning strikes the jet. The strike chance grows with the square of the depth into the cell, with at least 1.5 s between strikes.
  - Each strike flashes the screen, cracks thunder, lights the cell and costs airframe. At 0% airframe the attempt fails: "Lost to the storm".
  - Distant lightning flashes in the cells every few seconds, and its thunder follows a second or more later.

  | | Cadet | Pilot | Ace |
  |---|---|---|---|
  | Storm cells | 2 | 3 | 4 |
  | Cell radius (at most 30% of its leg) | 900 m | 1,100 m | 1,300 m |
  | Damage per strike | 20% | 25% | 30% |
  | Expected damage, straight through a cell's middle at 600 km/h | 18% | 42% | 88% |
  | Fog / snow / shake | 0.15 / 0.35 / 0.2 | 0.25 / 0.6 / 0.35 | 0.35 / 0.9 / 0.5 |
  | Gusts | 0.8 m/s² | 1.3 | 1.9 |
  | Checkpoint counts within | 320 m | 240 m | 180 m |
  | Time limit | 6 min | 6 min | 5 min |

- **Score** out of 10,000:
  - Checkpoints, 5,000.
  - Airframe, 3,000, less for damage.
  - Time, 2,000: full at par, nothing at twice par. Par is the route length at 600 km/h plus 20 s.
  - Running out of time or losing the jet fails the attempt.
- **HUD:**
  - The panel shows the next checkpoint, its distance, and whether to climb, descend or hold to its height.
  - The status line shows the airframe percentage.
  - Cues: "STORM CELL · GET OUT", strike and checkpoint calls.
  - The checkpoints are drawn with the challenge hoops.
- **Visuals:** 16 cloud puffs per cell in one instanced draw for all cells, dark at the bottom and lighter at the top.
- **Shared HUD fix:** the challenge status line now sits on the same dark pill as the cue. Over fog or snow it was hard to read in every challenge.
- **Tests:**
  - Every leg clears the ground by more than 200 m and is less steep than 20°.
  - No checkpoint is inside a cell.
  - Par fits inside 60% of the time limit.
  - Expected strikes per crossing: under one on Cadet, under 60% damage on Pilot, and on Ace at least 1.5× Pilot.

Measured (local production build):

- **The whole attempt in the real game.** A rail driver flies to each checkpoint at 414 km/h, keeping 130 m over the ground ahead. It can fly straight through the cells, or around them, rebuilding their positions from the checkpoints. The lightning is random, so the results vary between runs.

  | Run | Size | Result |
  |---|---|---|
  | Valley Thunderstorm Cadet, round the cells | 1280×720 | 10,000: no strikes |
  | Monsoon Front Pilot, straight through | 844×390 | 8,500 twice: two strikes, 50% damage |
  | Khumbu Blizzard Ace, round the cells | 640×360 | 9,100: one strike in the narrow valleys |
  | Khumbu Blizzard Ace, straight through (first tuning) | 640×360 | Lost to the storm: four strikes |

  - The first tuning lost the jet on one straight pass on Pilot as well. That was too harsh, so the strike rate changed to the depth-squared rule.
  - 55–60 fps throughout, and no page errors.
- **UX audit** (now covering the Extreme Weather briefing): 0 failures and 0 warnings at all three sizes in the dark, light and high-contrast themes.
- **Performance**, interleaved with the Search & Rescue build, GPU idle (2.5–4%):

  | | Search & Rescue | Extreme Weather |
  |---|---|---|
  | Frame rate, Low / High | 60.1 / 59.9–60.0 fps | 60.0–60.1 / 59.1–60.1 fps |
  | p99 frame time | 17.1–17.2 ms | 17.0–17.3 ms (one run 33.2 ms) |
  | JS | 479 KB | 482 KB |

  One High run of the new build had a single long task (53 ms) and eight frames over 33 ms. It did not repeat in four more interleaved High runs (17.0–17.3 ms p99 for both builds), so it is treated as a one-off.

Not tested:

- Flown by hand.
- How much the gusts and fog slow down real players compared with par.

All six Phase 10 modes are done and behind their own flags, now all on.

---

## Phase 11: world detail ⏳

**Goal:** a more alive Himalaya without touching the real heights.

Scope:

- Generated in the browser from fixed seeds, so every player sees the same world:
  - forests, terraced fields, villages and monasteries
  - mountain airfields and airport lighting
  - cloud shadows and seasonal snow
- Each detail layer is enabled per quality tier and stays within memory limits.
- Collision heights and landmark positions don't change.
- Fictional detail stays visually separate from real geography.

Server impact: none.

Done when: every tier keeps its Phase 1 frame pacing.

---

## Phase 12: network efficiency (only if measurements justify it) ⏳

Scope:

- A multi-room load test run from several addresses, to measure server capacity per CPU core.
- Only if bandwidth or CPU turns out to matter:
  - a binary or more tightly packed snapshot format
  - sending distant jets less often
  - a measured trial of WebSocket compression

Done when: any change saves a measured amount and the competitive checks stay as strict.

---

## Real Nepal world (R1–R7)

**Goal:** a second world at true scale, with real terrain, airports, towns and simulated air traffic. Races, Strike, challenges and leaderboards stay on the classic world.

Planned for about 5 players at once, so the map data is served from the existing VM with no CDN. It stays behind the `realWorld` flag until it is approved, and each phase is approved before it starts.

| Phase | Scope | Status |
|---|---|---|
| R1 | Projection, world profiles, shared ground interface | ✅ |
| R2 | Streamed terrain for Kathmandu, Lukla and Everest. Checkpoint: must run well on a real phone | Built; **phone check still open** |
| R3 | Kathmandu and Lukla airports with real lengths and slopes; landing on slopes | ✅ |
| R4 | Land cover, rivers, roads and buildings | ✅ |
| R5 | Simulated air traffic; multiplayer in the real world | ✅ |
| R6 | All of Nepal and the other main airports | ✅ |
| R7 | Live aircraft, real weather, a short-runway plane for Lukla | ✅ |
| V1 | Realistic light, sky, clouds, ground and buildings | ✅ |
| V2 | Kathmandu airport: taxiways, aprons, terminals, hangars, tower | ✅ |
| V3 | Satellite ground colour for the Kathmandu Valley | ✅ |
| V4 | Real woods, and the valley's missing houses | ✅ |

### R1: foundations ✅

- `src/game/geo/projection.ts`: lon/lat to world metres and back, for the classic grid and for true scale.
- `src/game/geo/worlds.ts`: the two world profiles. The real one got its terrain in R2.
- `src/game/terrain/surface.ts`: the `Ground` and `Surface` interfaces. Physics, cameras, courses, challenges and combat use these instead of the classic height grid, so a streamed world can stand in for it.
- **Scale:** lengths are right to within 0.7% in the Kathmandu–Everest area and 3.2% at the north and south edges. Map tiles use a spherical formula, so north–south runs about 0.5% longer than east–west. Airports will be laid out in true metres in R3.

### R2: streamed terrain (built, waiting for the phone check)

Open it with `/play?flags=realWorld`; `/play?flags=-realWorld` goes back. Explore only, and nothing is saved.

- **Data:** Copernicus GLO-30, 84.90–87.19°E, 27.37–28.30°N at 34 m per sample, with coarser surroundings for the horizon. 2,008 files, 28.3 MB, made by `pnpm world`. Summits that the source clips are raised to their published heights.
- **Files instead of one archive:** each group of four tiles is its own small file, cached for a year. No new library, and no range requests for the browser cache to queue up.
- **Streaming:** `src/game/stream/`. Ground is drawn coarser until the finer tiles are ready, so there are no holes; levels blend on the GPU. The menu loads the chosen start area in advance.
- **Server:** `/world/...` sends plain files from `world-data/` (mounted into the container).

| Check | Target | Measured |
|---|---|---|
| Desktop High, 1280×720, production build | ≥ 58 fps, p99 ≤ 20 ms | 60 fps, p99 17.1 ms |
| First view | ≤ 4 MB | 2.3 MB at Lukla, 3.1 MB at Kathmandu (High) |
| Kathmandu–Lukla download (calculated, High) | ≤ 25 MB | 5.6 MB |
| Low flight at 300 and 600 m/s on a 10 Mbit/s link | no time over unfinished ground | 0 s (7.5 and 15 km flown) |
| Phone screen size, Low, on the laptop | none (not a phone) | 60 fps, p99 17.2 ms |
| Real phone | stable 30 fps or better | **not tested** |

Measured on an Intel Iris Xe laptop in headless Chrome with the frame rate capped at 60. The 10 Mbit/s flights used the development build and had p99 frame times of 18–31 ms there.

Not there yet: rivers, lakes and real forests (R4), other players (R5).

### R3: airports ✅

| Runway | Length × width | Ends | Use in the game |
|---|---|---|---|
| Kathmandu 02/20 | 3,350 × 45 m | 1,312 m and 1,337 m | Take-off and landing both ways |
| Lukla 06/24 | 527 × 30 m | 2,784 m and 2,845 m (11.6% slope) | Land uphill (06), take off downhill (24) |

- **Data:** positions, sizes and end elevations from OurAirports (public domain), in `src/game/world/runway.ts`. The shape between Kathmandu's ends is read from the map's elevation data. The satellite heights agree with the published ends to about 2 m.
- **Ground:** tiles are shaped to the runways as they load, so the map data didn't change and the jet rolls on exactly what is drawn.
- **Slopes:** in the real world, sink rate and nose angle at touchdown count against the slope of the runway. Running off the end into a hillside is a crash.
- **Short runways:** landing flaps come with the gear, and a brake parachute opens by itself when the throttle is closed after touchdown.
- **Checked by simulation:** all four jets take off from both runways, and can land uphill at Lukla and stop on it. The simulated pilot flies a perfect approach; how hard it is by hand still needs players.
- The classic world keeps its own runways, physics and landing rules.
- **Frame rate:** the runs made for R3 were unreliable because the laptop was busy. They were repeated during R4 (below).

Not there yet: a guided approach in the real world.

### R4: land cover, rivers, roads and buildings ✅

- **Data:** ESA WorldCover 2021 for forest, fields, towns, bare ground, glaciers and lakes; OpenStreetMap (Geofabrik extract of 31 December 2026) for rivers, lakes, roads, taxiways, aprons and buildings. Both are credited in the guide, the site footer and the README.
- **Files:** everything is packed into the same 2,008 map files, now 41.3 MB (28.3 MB before) under `world-data/r4-1/`. No new service, request or library. `pnpm world` takes about 2.5 minutes once the sources are downloaded.
- **Ground:** each ground point has a land class, and trees grow only where the map has forest. Rivers and roads are drawn into a small picture per tile, in the background worker.
- **Buildings:** boxes with the mapped position, size and direction, drawn up to 1.4 km (Low), 3.4 km (High) or 5.5 km (Cinematic) away, with lit windows at night. Farther out, the ground takes the colour of the town.

| Check | Target | Measured |
|---|---|---|
| High, 1280×720, parked at Kathmandu / Lukla | ≥ 58 fps, p99 ≤ 20 ms | 60.1 / 59.9 fps, p99 17.1 / 17.0 ms |
| High, flying off from Kathmandu on afterburner | same | 60 fps, p99 17.1 ms, longest frame 34 ms |
| Low, phone-sized screen on the laptop, same flight | none (not a phone) | 59.4 fps, p99 17.1 ms, one 117 ms frame |
| Classic world, High | unchanged | 60 fps, p99 17.1 ms; heights and flight identical |
| First view at Kathmandu, in the browser | ≤ 4 MB | Low 3.6 MB, **Medium 4.4 MB and High 5.3 MB (over)**; Lukla on High 2.6 MB |
| Kathmandu–Lukla–Everest download (calculated, High) | ≤ 25 MB | 10.8 MB |
| Low flight at 300 and 600 m/s, map limited to 10 Mbit/s | no time over unfinished ground | 0 s (7.5 and 15 km flown), p99 17.3 ms |
| Real phone | stable 30 fps or better | **not tested** |

Measured on the same Intel Iris Xe laptop in headless Chrome, capped at 60 fps. The slow-link flights used the development build. After these runs only the night lighting changed.

Limits:

- The jet flies through buildings; they have no collision.
- Most building heights are estimated, because few are mapped. At most 5,000 buildings are kept per 2 × 2 km tile.
- Small streams are left out, and minor roads are drawn wider than they are so they can be seen.
- The map has little detail on the Tibetan side.
- The minimap and the full map still show only terrain.

### R5: air traffic and multiplayer ✅

- **Traffic:** `src/game/traffic/`. Invented flights on fixed tracks: twin props between Kathmandu and Lukla, airliners in and out of Kathmandu, a helicopter between Lukla and Everest Base Camp, and airliners passing over with contrails. 21 aircraft over a 90-minute schedule. They use the mapped taxiways, aprons and runways.
- **Simulated, and says so:** every label starts with SIM, the map legend says "simulated traffic", and the Explore screen explains it. Airline names are not used.
- **No server cost:** each aircraft's place is worked out in the browser from the clock. In a room that is the server's clock, so everyone sees the same traffic.
- **Rooms:** Explore rooms work in the real world, with shared jets, formation, chat and voice as before. Each room belongs to one map; lists and quick join only show rooms on yours, and an invite to the other map reloads the page there. Races and battles stay on the classic map, and the server refuses them in the real world.
- **Limits:** the position limit is 450 km for the real world. Classic rooms keep their 400 km.
- **Start:** friends who start together on a real runway line up one behind the other.

| Check | Target | Measured |
|---|---|---|
| Tracks against the map's terrain | clear of the ground | at least 200 m in cruise for planes and 60 m for the helicopter; lower only for take-off and landing |
| Same traffic for two players | identical | identical; clocks within 1 ms on one machine |
| Two players in one room, per player | no more than classic | 3.3 KB/s down |
| Cost of traffic, High, frame rate uncapped (development build) | small | 100 fps with, 103 without |
| High, 1280×720, climbing away from Kathmandu (production build) | ≥ 58 fps, p99 ≤ 20 ms | 60 fps, p99 17.1 ms, longest frame 17.6 ms |
| Low, phone-sized screen on the laptop, parked at Kathmandu | none (not a phone) | 60.1 fps, p99 17 ms |
| Classic world, High, take-off run | unchanged | 60 fps, p99 17 ms; heights and flight identical |
| Real phone; players on different networks | works | **not tested** |

The first version drew the aircraft as instances and halved the frame rate: updating small GPU buffers every frame stalls the driver. Plain meshes and uniforms avoid that.

Limits:

- Nothing collides with the traffic, and it doesn't react to you: it can land on a runway you are standing on.
- Traffic has no sound.
- Back seats, formation, voice and reconnecting use the same code as the classic world and were not tried by hand in the real one.

### R6: all of Nepal ✅

- **Map:** full detail for every zoom-11 tile within 8 km of Nepal: 694 tiles of 17 × 17 km instead of 78. The manifest lists the first and last tile of each row, so the area follows the border instead of a rectangle, and so does the "turn back" warning.
- **Airports:** 14 more, 16 in all: Dhangadhi, Surkhet, Nepalgunj, Simikot, Jumla, Lumbini, Jomsom, Pokhara (the new airport), Bharatpur, Simara, Janakpur, Tumlingtar, Biratnagar and Bhadrapur. Ends and lengths come from OpenStreetMap (Lumbini's from OurAirports), heights from the map's elevation data. Widths are the published ones where known.
- **Starts:** the real world offers every airport, alone and in rooms, and keeps its own choice. The classic world keeps its four; a room there can't be set to an airport it doesn't have.
- **Building the map:** seven strips, each in its own process, because the whole country doesn't fit in memory at once. About 22 minutes one strip at a time, with up to 1.15 GB of memory.
- **Mountains:** all ten himals are there, raised to their published heights, and Machapuchare.

| Check | Target | Measured |
|---|---|---|
| Map files | ≤ 350 MB | 279.7 MB in 15,414 files (41.3 MB before) |
| The area the old map covered | unchanged | all 1,646 files compared are byte for byte the same |
| Runways against the elevation data | within 5 m | within 2.7 m |
| Take-off, all four jets, all 14 new runways (simulated) | no crash, within the runway | passed |
| Classic world | unchanged | heights and flight identical |
| Frame rate, High, climbing out of Kathmandu and out of Pokhara | 60 fps | 60 fps, 99% of frames within 17.1 ms (production build, laptop plugged in) |
| Frame rate, Low, phone-sized window on the laptop, parked at Pokhara | 60 fps | 60 fps, 99% within 17.1 ms |
| Starting in the air over Pokhara, High | 60 fps | 59.3 fps, 99% within 33.3 ms |
| Download for the first view, High | ≤ 6 MB | 4.1 to 5.4 MB (Kathmandu is the largest) |
| Real phone; landing by hand at the new airports | works | **not tested** |

Limits:

- Simulated traffic still flies only between Kathmandu, Lukla and Everest Base Camp, and overhead.
- Lengths are up to 3% too long in the far north, because of the map projection.
- The border line on the map is approximate.

### R7: live aircraft, real weather, mountain plane ✅

- **Mountain plane:** the Danphe T-2, an invented twin-propeller plane, chosen in the Explore screen or the hangar. It flies in the real world only: classic rooms turn it into the fighter, and the classic hangar doesn't show it. The chosen jet is kept. Fixed wheels, no afterburner, weapons, brake parachute or formation autopilot.
- **Live aircraft:** `src/server/live.ts` asks [adsb.lol](https://www.adsb.lol/) at most every 15 seconds and everyone shares the answer at `/live.json`. Nothing is asked while nobody uses it, and nothing about players is sent. Military aircraft and those whose owners asked not to be shown are left out.
- **Live or simulated, never both:** labels start with LIVE or SIM and the map legend says which. If the feed fails for a minute the simulated aircraft come back, with a message.
- **Nepal now:** the real position of the sun, with the clouds and haze from Kathmandu airport's report (every 10 minutes). Any other theme switches it off.
- **Off by default:** the server needs `LIVE_DATA=1`. Without it "Live" is greyed out, and "Nepal now" still follows the sun.

| Check | Target | Measured |
|---|---|---|
| Mountain plane take-off (simulated), all 16 runways | within 85% of the runway | passed: 362 of 527 m at Lukla, 454 of 637 m at Simikot |
| Landing uphill at Lukla (simulated) | stops within 300 m | stops 252 m from the start of the runway |
| Classic world | unchanged | heights and flight identical |
| High, out of Kathmandu, live aircraft and sky / simulated | 60 fps | 60 fps both, 99% of frames within 17.1 ms |
| Low, mountain plane, out of Simikot | 60 fps | 59.8 fps, 99% within 17.1 ms, one frame of 33 ms |
| Server with live data off | as before | `/live.json` answers 404, simulated aircraft stay |
| Two players, one in the mountain plane | each sees the other's type | passed |
| Landing by hand, real phone, engine sound by ear | works | **not tested** |

Limits:

- Before switching live aircraft on for the public site, contact adsb.lol: they ask production users to.
- Volunteers' receivers don't cover every valley, so low aircraft in the mountains are often missing. Heights are pressure heights and can be off by 100 m or more.
- Only Kathmandu reports weather, so the same clouds are used everywhere. Wind is not simulated.
- In a room, each player chooses live or simulated aircraft for themselves.

### V1: realistic look, step 1 ✅

Real Nepal only; the classic world is unchanged. No new downloads, no map rebuild.

- Its own daylight (`REAL` in `themes.ts`): lower noon sun, deeper sky, bluer haze, ground colours as dark as real ones.
- Lit cumulus clouds with flat bases.
- Roof pictures: the tile worker draws each tile's buildings from above (`drawTown`). The ground shader turns them into roofs as far as detailed tiles reach (about 7 km, boxes stop at 3.4 km), cast shadows, and lit houses at night.
- Buildings are mostly three and four storeys, with varied walls and roofs. Outlines over 95 m wide both ways are compounds, not roofs, and are left out.

| Check (Intel Iris Xe laptop, 1280×720, out of Kathmandu) | Before | After |
|---|---|---|
| High, capped at 60 | 59.9 fps | 60 fps |
| Low, capped at 60 | 60 fps | 60 fps |
| High, uncapped (before: the live site) | 99 fps | 113 fps |
| Low, uncapped (before: the live site) | 220 fps | 213 fps |
| Real phone | – | **not tested** |

Limits: building heights are mostly estimates; the map keeps at most 5,000 buildings per 2 km tile, so the city centre still has gaps. Low and medium draw no house shadows near the camera.

### V2: Kathmandu airport ✅

Cut out of the OpenStreetMap extract by `scripts/build-airport.mjs` into `src/game/world/airports/kathmandu.json` (27 KB, ships with the game). No map rebuild or upload.

- Pavement: `drawPavement` makes one picture of distances (2 m pixels, 7 MB in memory); the ground shader draws sharp taxiways, yellow lines, concrete slabs and night floodlight from it.
- 47 buildings with their true outlines: both terminals, the arrivals building, the tower, hangars, cargo sheds. Windows light up at night; taxiways have blue edge lights.
- Aircraft parked on the mapped stands are scenery. They keep clear of the simulated traffic's stands and are hidden while live aircraft are shown.
- Aprons are levelled to the runway's height (`levelAprons`), and the airfield inside the fence is grass.
- Every real runway now has its number, and long ones have touchdown and aiming marks.

| Check (same laptop, 1280×720, out of Kathmandu) | Target | Measured |
|---|---|---|
| High and Low, capped at 60 | 60 fps | 60 fps, 99% of frames within 17 ms |
| High, uncapped (V1: 113 fps) | well above 60 | 103 fps, with the laptop's CPU about half busy |
| Extra loading time | under 0.5 s | 0.2 s (timed on its own, in Node) |
| Real phone | – | **not tested** |

Limits: building heights, colours and hangar shapes are estimates; there are no jet bridges, vehicles or signs; you can fly through buildings, as in the rest of the city.

### V3: satellite ground colour, Kathmandu Valley ✅

`scripts/build-satellite.mjs` makes three WebP pictures in `public/terrain/` from seven clear Sentinel-2 dates (October to December, 2024–2026). They ship with the game: no map rebuild or upload.

- 41 × 31 km at 10 m per pixel. Each pixel uses the middle dates by brightness, which removes clouds and their shadows.
- Stored as fine brightness (one channel, 10 m) and coarse colour (40 m). Low and medium load a half-size brightness picture.
- The ground shader shows it fully from about 1.8 km away. Closer, the drawn ground and its grain mix in. Water, the main roads, the airport and roofs are still drawn on top. The edge fades over about 4 km.
- Field, grass and town colours in the rest of Nepal were moved towards the valley's measured averages.
- It loads in the background. Without it, the ground looks as it does elsewhere. It is loaded again after a lost graphics context.
- Licence: free to copy, change and distribute with the notice "contains modified Copernicus Sentinel data [year]", shown in the site footer and the guide.

| Check (same laptop, 1280×720, out of Kathmandu) | Without the picture | With it |
|---|---|---|
| Extra download, High / Low | – | 2.4 MB / 0.9 MB, once |
| Video memory, High / Low (calculated) | – | 21 MB / 8 MB |
| High and Low, capped at 60 | – | 60 fps, 99% of frames within 17 ms |
| High, uncapped (two runs each) | 84 and 104 fps | 105 and 101 fps |
| Low, uncapped | 176 fps | 198 fps |
| Real phone | – | **not tested** |

The uncapped runs vary more than the picture costs, so read them as "no measurable cost".

Limits: 10 m pixels look soft from low height, and trees and houses don't always stand where the picture shows them. It shows autumn in every season. Hills keep a little of the real sun's shading.

### V4: woods and the missing houses ✅

Real Nepal only. No map rebuild or upload.

- Houses: the map files keep 5,000 buildings per 2 km tile, which left gaps in the city. `scripts/build-houses.mjs` writes the other 140,671 mapped buildings of the valley to `public/terrain/houses-v1/` (31 files, 0.9 MB in all). High and above download them tile by tile and draw them to 60% of the buildings' range.
- Trees: `plantWoods` (tile worker) fills mapped forest with about one tree per 120 m², and puts groves on open ground and a few trees between houses. They stay off roads, water, roofs, runways and the airfield, and end at about 4,000 m.
- `TreeLook` draws them in blocks of about 540 m. They thin out with distance and grow in one by one, so nothing pops. Broadleaf and conifer share one 26-triangle shape.
- Range (share of trees drawn): low 900 m (40%), medium 1.4 km (70%), high 2.4 km, ultra 3.2 km, cinematic 4.2 km.
- At night, distant house walls keep their window light, and far roofs are dimmer.

| Check (same laptop, 1280×720, High unless noted) | Measured |
|---|---|
| Out of Kathmandu for 20 s, capped at 60 | 60 fps, 99% of frames within 17 ms |
| Out of Kathmandu, uncapped (V3: 101 to 105 fps) | 89 fps |
| The same on Low (V3: 198 fps) | 191 fps |
| Still views, uncapped, development build: city centre, forest edge, Lukla | 79, 100, 89 fps |
| Real phone | **not tested** |

Limits: the map knows where forest is, not single trees, so each tree's place, size and kind is made up (the same for every player). Trees cast no shadows, and you can fly through them. Most building heights are still estimates. Low and medium don't get the extra houses.

Next: V5 the rest of Nepal.

---

## Deferred 💤

These need new backend work, moderation or external assets. They wait until the phases above are done:

- A friends list, squadrons and squadron leaderboards.
- Full reporting and moderation tools (beyond basic mute and block, and the basic admin tools in Phase 5).
- Sharing replays with other players.
- Daily and weekly challenges, which need server time.
- Music, radio voices and recorded engine sound, which need licensed or commissioned audio.
- Waterfalls and bridges, which cost a lot for what they add. (Civilian air traffic moved to Real Nepal phase R5.)
- More real-world aircraft models. Only the slots for them exist now; they would be added through the aircraft registry.
