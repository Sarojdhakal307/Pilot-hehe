# Himal Jet

A fighter-jet flight game over a real-elevation map of Nepal, playable in the browser on desktop and mobile. Fly low through
river valleys, visit the ten great himals (Sagarmatha/Everest, Kanchenjunga, Lhotse, Makalu, Cho Oyu, Dhaulagiri, Manaslu,
Annapurna, Langtang, Gauri Shankar) and the landmarks (Kathmandu, Pokhara, Phewa Lake, Lukla). Race through gates solo or
against up to 7 other players online.

Built with Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4 and plain Three.js. A custom Node server runs Next.js and
the multiplayer WebSocket server on one port; PostgreSQL stores accounts, race times and leaderboards, and Redis holds
shared rate limits plus session and leaderboard caches. Sound is generated with
the Web Audio API. There are no image or audio assets apart from the terrain file.

**Modes:** Score Attack, Mission (visit all ten himals), Free Flight, Time Trial (five race courses with medals), and online
rooms for racing or flying together.

## Quick start (Docker)

Requirements: Docker with Compose v2.

```bash
cp .env.example .env      # then set POSTGRES_PASSWORD to something long
docker compose up -d --build
```

Open http://localhost:3000 (the checked-in `.env` sets `PORT=3100` on this machine). Compose starts three containers:

| Service | What it is |
| --- | --- |
| `db` | PostgreSQL 17, data in `./DockerData/postgres`. Published on `127.0.0.1:5432` only, for `pnpm dev`. |
| `redis` | Redis 7 (128 MB, LRU eviction), data in `./DockerData/redis`. Published on `127.0.0.1:6379` only. |
| `app` | The game: Next.js pages and `/api`, plus the `/ws` game socket. Waits for the database and Redis, runs migrations at boot, and has a health check on `/api/health`. |

`DockerData/` is git-ignored. Delete it (with the stack stopped) to start from an empty database.

To play with friends on your network, open `http://<this-computer's-LAN-IP>:3000` on their devices.

## Local development

Requirements: Node.js 22+ and pnpm 10.

```bash
pnpm install
pnpm db:up        # only the Postgres and Redis containers
pnpm dev          # http://localhost:3000 (tsx server/index.ts: Next dev + game socket)
```

`pnpm dev` reads `DATABASE_URL` and `REDIS_URL` from `.env` (see `.env.example`). Both are optional:

- Without `DATABASE_URL`, everything except accounts and leaderboards works; multiplayer players get a temporary nickname.
- Without `REDIS_URL` (or while Redis is down), rate limits fall back to memory and caches are skipped.

| Command | What it does |
| --- | --- |
| `pnpm dev` | Development server: Next.js (Turbopack, hot reload) and the game socket on one port |
| `pnpm build` | `next build`, then bundles `server/index.ts` into `dist/server.mjs` with esbuild |
| `pnpm start` | Serves the production build (`node dist/server.mjs`) |
| `pnpm test` | Unit tests (Vitest) |
| `pnpm lint` / `pnpm typecheck` | ESLint / TypeScript |
| `pnpm db:up` | Starts only the database and Redis containers |
| `pnpm terrain` | Rebuilds `public/terrain/nepal-v1.bin` from source elevation tiles (see below) |
| `pnpm world` | Builds the Real Nepal preview map into `world-data/` (see below) |

## Deploying to a server

Production runs a prebuilt image, so the server needs only the [`serverconf/`](serverconf/) folder: copy it over and run
`docker compose up -d`. The app listens on `127.0.0.1:3100`, and the VM's nginx serves `pilot.sarojdhakal.com` over
HTTPS in front of it ([`serverconf/nginx/`](serverconf/nginx/) has the site config, WebSocket included). All data stays in
`serverconf/DockerData/`. Step-by-step instructions, updates and backups are in
[serverconf/README.md](serverconf/README.md).

**Image publishing.** [`.github/workflows/docker.yml`](.github/workflows/docker.yml) runs type-check, lint and tests on
every push and pull request. On `main` it then builds the image and pushes it to GitHub Container Registry as
`ghcr.io/sarojdhakal307/pilot-hehe:latest` and `:sha-<commit>`; a `v*` git tag also publishes that tag. It uses the
repository's own `GITHUB_TOKEN`, so no secrets need to be set up.

To publish from your own machine instead (needs a token with `write:packages`):

```bash
echo <token> | docker login ghcr.io -u Sarojdhakal307 --password-stdin
docker build -t ghcr.io/sarojdhakal307/pilot-hehe:latest .
docker push ghcr.io/sarojdhakal307/pilot-hehe:latest
```

Environment variables of the app container:

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | unset | Postgres connection string (accounts and leaderboards are off without it) |
| `REDIS_URL` | unset | Redis for shared rate limits and caches (optional) |
| `TRUST_PROXY` | `false` | Trust `X-Forwarded-For` for per-IP limits (only behind your own proxy) |
| `COOKIE_SECURE` | auto | Session cookies are `Secure` on HTTPS requests; `true`/`false` forces it |
| `PG_POOL_MAX` | `10` | Database connections per app instance |
| `ADMIN_EMAILS` | unset | Comma-separated emails of registered accounts that may open `/admin` (everyone else gets 403) |
| `PORT` | `3000` | Listening port |
| `WORLD_DIR` | `./world-data` | Folder with the Real Nepal map tiles (the preview is unavailable without them) |
| `LIVE_DATA` | unset | `1` lets Real Nepal players choose live aircraft and weather. The server asks [adsb.lol](https://www.adsb.lol/docs/open-data/api/) every 15 seconds and the Aviation Weather Center every 10 minutes, and only while someone is using them. No key needed; adsb.lol asks production users to contact them first |

The game server keeps rooms in memory, so run one `app` instance (rooms don't survive a restart). Each room sends 20
small JSON snapshots a second to its players.

Caching (set in `next.config.ts`):

- `/terrain/*` is served `immutable` for a year. When the terrain changes, bump the file name (`nepal-v2.bin`) and
  `TERRAIN_URL` in `src/components/GameApp.tsx`.
- `/sw.js` is `no-cache`, so new deployments are picked up. Bump `VERSION` in `public/sw.js` when you change what it
  precaches. The service worker never touches `/api` or `/ws`.

The app is installable as a PWA: the manifest is at `src/app/manifest.ts` and the icons are generated at build time. The
service worker caches the shell and the terrain, so single-player loads offline after the first visit.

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
server/index.ts   Custom server: one HTTP server for Next.js and the /ws game socket, graceful shutdown
src/
  app/            Next.js routes: page, layout, manifest, icons, and /api (auth, me, leaderboard, times, scores, health)
  components/     React shell: screens, HUD, touch controls, multiplayer lobby, account (no per-frame React state)
  server/         Server only: db.ts (pool + migrations), auth.ts, results.ts, http.ts, game/ (rooms, socket, terrain)
  game/           Engine, framework-free (no React imports), shared by browser and server where it is pure
    engine.ts       Lifecycle, fixed-step loop, gameplay rules, race mode, events to the UI
    race/           courses.ts (gates, tracker; also run by the server), gates.ts (3D rings)
    net/            protocol.ts (messages + validation), client.ts (socket), interp.ts, remotes.ts (other jets)
    terrain/        Binary format, HeightField, chunked LOD, worker baking, terrain shader
    physics/        aero.ts (pure, unit-tested helpers), flight.ts (6-DoF arcade-realistic model)
    effects/        Sky, fog, clouds, particles, trails, post-processing, ground details
    aircraft/ camera/ input/ audio/ scoring/ quality/ storage/ world/ himals/
scripts/build-terrain.mjs   Elevation pipeline
tests/                      Vitest suites
Dockerfile, docker-compose.yml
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

### Multiplayer and races

- **Rooms.** A player creates a room (race or free flight) and shares its 4-letter code or invite link (`/?room=ABCD`).
  Quick match fills the busiest open room first. Rooms hold up to 8 players; the host picks the course and laps, the
  others mark themselves ready, and the host starts a 5-second countdown. Late joiners fly along unranked until the next
  race. If the host leaves, the next player becomes host.
- **Netcode.** Each client sends its jet state 20 times a second, stamped with its estimate of server time (from ping/pong
  clock sync that keeps the lowest-latency samples). The server broadcasts a snapshot of every player 20 times a second.
  Clients render other jets 110 ms in the past and blend between snapshots, so motion stays smooth through jitter; if
  packets stop, they extrapolate for at most 250 ms. Remote jets beyond 5 km are not drawn, but their name tags stay.
- **The server is the referee.** Both sides build the course from the same terrain file. The client's own gate tracking
  only gives instant feedback; the server runs the same tracker on received states and decides gate times, finishing
  order and results. It ignores time stamps outside a small window and gives no credit for moves faster than 900 m/s.
  After the first finisher the others get 45 seconds.
- **Abuse limits.** Strict message validation (sizes, ranges, names), per-connection rate limits (states, messages,
  chat), per-IP limits on new sockets and sign-ups, same-origin checks on the socket and on API writes, and one live
  connection per account.
- **Accounts.** Anyone can play instantly as a guest (a nickname is enough). Creating an account with email and password
  keeps the guest's results; signing in on a device where you played as a guest moves those results to the account.
  Passwords are hashed with scrypt; sessions are random tokens stored hashed, in an httpOnly cookie.
- **Leaderboards.** Online race results are saved by the game server. Solo time-trial times and Score Attack/Mission
  scores are submitted by the client and checked against plausibility limits (a course can't be flown faster than its
  straight-line length at 700 m/s).

### Real Nepal preview

`/play?flags=realWorld` loads the whole of Nepal at true distances, with 16 airports, instead of the compressed map
(`?flags=-realWorld` goes back). It is unfinished: Explore only, alone or in a room with friends, and nothing is saved.
The other aircraft there are simulated (their labels start with "SIM"); they are not live flights.

```bash
pnpm world
```

This reads the needed parts of the Copernicus GLO-30 elevation and ESA WorldCover files from AWS, downloads the
OpenStreetMap extract of Nepal once (about 400 MB, kept in `scripts/.cache/`) and writes about 15,400 small tiles (280 MB)
to `world-data/<version>/` (git-ignored, not in the Docker image). The server sends them from `/world/...`; on a
production server, copy `world-data/` next to `docker-compose.yml`, which mounts it read-only. It builds the country in
seven strips, two at a time; each needs about 1 GB of memory (`node scripts/build-world.mjs 1` does one at a time). When the data changes,
bump `VERSION` in `scripts/build-world.mjs` and the address in `src/game/geo/worlds.ts`: the files are cached for a year.

### Rebuilding the terrain

```bash
pnpm terrain
```

This downloads about 100 Terrarium tiles into `scripts/.cache/tiles/` (git-ignored) and writes
`public/terrain/nepal-v1.bin`. The constants at the top of `scripts/build-terrain.mjs` control the bounding box, grid
spacing, compression and lake list.

## Testing

`pnpm test` runs 56 unit tests:

- **Race courses (real terrain):** every course's gates and starting grid clear the ground, the tracker counts gates in
  order and rejects skipped, backwards or wide passes, respawn points face the next gate, and the anti-cheat time floor
  stays below what a real jet can fly.
- **Game server rooms (fake clock and connections):** create, join, ready, start, server-timed gates, finish, grace
  period, results, rematch, teleport rejection, host migration, late-join spectators, one tab per user, rate limits,
  quick match and snapshots.
- **Protocol and netcode:** message validation against malformed and hostile input, names and room codes, snapshot
  interpolation (no blending across a respawn, bounded extrapolation) and clock sync.
- **Passwords:** scrypt hashing and input validation.
- **Scoring, aerodynamics, flight model, storage (including race bests) and terrain data.**

The full stack was also driven in headless Chrome against both the dev server and the production Docker container:
two players signing in as guests, joining by invite link, chatting, readying up, racing with a synced countdown,
seeing each other's jets and name tags, results, leaderboard entries and rematch; plus the solo time trial (crash,
respawn, finish, medal), account sign-in and leaderboards, on desktop and a landscape phone.

## Credits

The Real Nepal preview is produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.

Its land cover is © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), simplified to a 34 m grid.

Its rivers, lakes, roads, buildings and the positions of most runways are © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), from the [Geofabrik](https://download.geofabrik.de/asia/nepal.html) extract of Nepal. That part of the generated map files is a derived database, available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/); `pnpm world` is the method that makes it.

Live aircraft (off unless `LIVE_DATA=1`) come from [adsb.lol](https://www.adsb.lol/), under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Live weather is Kathmandu airport's own report, from the US [Aviation Weather Center](https://aviationweather.gov/). Neither is for real navigation.

Elevation data comes from [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/) by Mapzen/Tilezen,
derived from SRTM and other public sources. See the
[attribution requirements](https://github.com/tilezen/joerd/blob/master/docs/attribution.md); the in-game Guide (Tips tab)
carries the credit. The Nepal border outline is approximate.
