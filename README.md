# Himal Jet

A fighter-jet flight game over a real-elevation map of Nepal, playable in the browser on desktop and mobile. Fly low through
river valleys, visit the ten great himals (Sagarmatha/Everest, Kanchenjunga, Lhotse, Makalu, Cho Oyu, Dhaulagiri, Manaslu,
Annapurna, Langtang, Gauri Shankar) and the landmarks (Kathmandu, Pokhara, Phewa Lake, Lukla).

Built with Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4 and plain Three.js. Sound is generated with the
Web Audio API, and saves live in `localStorage`. There are no image or audio assets apart from the terrain file.

## Quick start

Requirements: Node.js 20+ and pnpm 10.

```bash
pnpm install
pnpm dev          # http://localhost:3000
```

| Command | What it does |
| --- | --- |
| `pnpm dev` | Development server (Turbopack) |
| `pnpm build` | Production build |
| `pnpm start` | Serve the production build |
| `pnpm test` | Unit tests (Vitest): scoring, aerodynamics, flight model, storage, terrain data |
| `pnpm lint` | ESLint |
| `pnpm terrain` | Rebuild `public/terrain/nepal-v1.bin` from source elevation tiles (see below) |

To test on a phone, run `pnpm dev`, open `http://<your-computer's-LAN-IP>:3000` on the phone, and play in landscape.
Fullscreen, orientation lock, tilt steering and Wake Lock need HTTPS on most phones, so for those use a deployed preview.

## Deploying to Vercel

1. Push the `pilot/` folder to a Git repository (as the repository root, or set **Root Directory** to `pilot` in Vercel).
2. Import the repository in Vercel. `vercel.json` already sets the framework, `pnpm install --frozen-lockfile` and `pnpm build`.
3. Deploy. There are no environment variables.

Alternatively, run `npx vercel` and then `npx vercel --prod` from this folder.

Caching (set in `next.config.ts`):

- `/terrain/*` is served `immutable` for a year. When the terrain changes, bump the file name (`nepal-v2.bin`) and
  `TERRAIN_URL` in `src/components/GameApp.tsx`.
- `/sw.js` is `no-cache`, so new deployments are picked up. Bump `VERSION` in `public/sw.js` when you change what it precaches.
- Vercel compresses JS, CSS and HTML with Brotli or gzip. The terrain file is already gzipped inside, so it is sent as is.

The app is installable as a PWA: the manifest is at `src/app/manifest.ts` and the icons are generated at build time. The
service worker caches the shell and the terrain, so a second visit loads offline.

## Controls

| Action | Keyboard | Gamepad (standard) |
| --- | --- | --- |
| Pitch | W / S (or arrows) | Left stick Y |
| Roll | A / D (or arrows) | Left stick X |
| Yaw | Q / E | Right stick X |
| Throttle | Shift / Ctrl (also `=` / `-`) | RT up / LT down |
| Afterburner | Space | A |
| Gear | G | B |
| View / Map / Pause | C / M / P (Esc) | Y / X / Start |
| Guide | H | Back |
| Fullscreen / Theme / Mute | F / T / N | — |

W pushes the nose down, like a real stick; Settings has invert-Y. Every key can be rebound in **Settings → Controls**,
and mouse flight (the pointer offset from the screen centre acts as the stick) is optional there.

Touch layouts, detected automatically:

- **Right side:** joystick, drag-anywhere or tilt steering.
- **Left side:** throttle slider, afterburner and yaw buttons.
- **Top:** quick buttons.

Each group can be moved (**Settings → Touch → Move controls…**) or hidden, and size, opacity, sensitivity and dead zone
are sliders on the same tab.

## How it works

```
src/
  app/            Next.js routes: page, layout, manifest, icons
  components/     React shell: screens, HUD, touch controls, settings, history (no per-frame React state)
  game/           Engine, framework-free (no React imports)
    engine.ts       Lifecycle, fixed-step loop, gameplay rules, events to the UI
    terrain/        Binary format, HeightField, chunked LOD, worker baking, terrain shader
    physics/        aero.ts (pure, unit-tested helpers), flight.ts (6-DoF arcade-realistic model)
    effects/        Sky, fog, clouds, particles, trails, post-processing, ground details
    aircraft/ camera/ input/ audio/ scoring/ quality/ storage/ world/ himals/
scripts/build-terrain.mjs   Elevation pipeline
tests/                      Vitest suites
```

Key decisions:

- **Real terrain, compressed 3×.** The terrain is real elevation from AWS Terrain Tiles (Terrarium, zoom 9) for lon
  80.0–88.4°, lat 26.3–30.5°. It is resampled to a 1829 × 1036 grid at 450 m and shown at 150 m world spacing. Heights
  are real (Everest is about 8,690 m in the data) and horizontal distances are compressed 3×, so a flight across Nepal
  takes minutes rather than an hour.
  - The file stores prediction-coded heights plus a river and lake mask, gzipped to 1.9 MiB, and is decoded in the
    browser with `DecompressionStream`.
  - Rivers come from flow accumulation over the DEM. Phewa, Begnas, Rara and Tilicho lakes are flattened.
- **One WebGL context for the app's lifetime.** The engine is created once in a client-only component (`next/dynamic`
  with `ssr: false`), and every screen is a React overlay above the same canvas. `init` and `dispose` are idempotent,
  so React Strict Mode's double mount is safe.
- **No per-frame React state.** The engine writes telemetry into a mutable object. The HUD reads it in its own
  `requestAnimationFrame` loop and writes straight to the DOM, so React re-renders only on screen changes and events.
- **Physics:**
  - Physics runs at a fixed 120 Hz with an accumulator, and rendering interpolates between steps.
  - Forces are real (lift, drag, wave drag, thrust lapse with altitude), with fly-by-wire rate commands, G and alpha
    limits, stall and wing rock.
- **Terrain streaming:**
  - The terrain is split into 2.4 km chunks in rings with decreasing resolution, plus one low-resolution mesh of
    the whole map for the horizon.
  - 1–3 Web Workers build chunks and bake sun shadows, ambient occlusion and tree placement.
  - Chunks are re-baked when the sun moves (theme change or the auto day cycle).
- **Adaptive quality.** There are three tiers (render scale, view distance, chunk rings, trees, clouds, post-processing),
  and Auto watches frame time.
  - Auto starts at High on desktop and at Low on phones, climbing while it holds 60 fps.
  - Under load it first lowers the resolution scale, then drops a tier.
- **Post-processing (High tier only).** A HalfFloat target feeds quarter-resolution bloom, speed blur and ACES tone
  mapping in a single composite pass. Vignette, G-tunnel, redout and lens flare are cheap DOM overlays.
- **Saves.** Saves are versioned (`himaljet:data`, schema v1) and sanitised field by field on load. A corrupt save is
  copied to `himaljet:data:corrupt`, and the game starts clean instead of crashing.

### Rebuilding the terrain

```bash
pnpm terrain
```

This downloads about 100 Terrarium tiles into `scripts/.cache/tiles/` (git-ignored) and writes
`public/terrain/nepal-v1.bin`. The constants at the top of `scripts/build-terrain.mjs` control the bounding box, grid
spacing, compression and lake list.

## Testing

`pnpm test` runs 28 unit tests:

- **Scoring:** altitude multiplier curve, combos, valley and speed bonuses.
- **Aerodynamics:** air density, lift and drag curves, thrust, stall and top speed.
- **Flight model:**
  - A runway take-off reaches the air and retracts the gear.
  - Hands-off cruise holds roughly level, and banked turns respect the G limit.
  - Hitting terrain crashes, or bounces in Free Flight.
- **Storage:** settings sanitising and record keeping.
- **Terrain:** decodes the shipped file, puts Everest above 8,300 m and the Terai below 400 m, and flattens runways
  exactly.

During development the game was also driven in headless Chrome (desktop at 1440 × 860, and a landscape phone at
844 × 390 with touch). The runs covered menus, take-off, flight, view changes, the map, pause, crash, game over,
touch steering and every world theme, and showed no console errors.

## Credits

Elevation data comes from [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/) by Mapzen/Tilezen,
derived from SRTM and other public sources. See the
[attribution requirements](https://github.com/tilezen/joerd/blob/master/docs/attribution.md); the in-game Guide (Tips tab)
carries the credit. The Nepal border outline is approximate.
