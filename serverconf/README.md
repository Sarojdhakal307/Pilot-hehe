# Himal Jet: server setup

This folder is all the server needs. It runs four containers; the VM's own nginx handles HTTPS in front of them:

| Service | Image | Role |
| --- | --- | --- |
| `app` | `ghcr.io/sarojdhakal307/pilot-hehe:latest` | The game: pages, `/api`, `/ws` multiplayer socket. Listens on `127.0.0.1:3100` only |
| `db` | `postgres:17-alpine` | Accounts, race times, leaderboards |
| `redis` | `redis:7-alpine` | Rate limits, session and leaderboard caches |
| `turn` | `coturn/coturn:4.6-alpine` | Voice chat relay (TURN/STUN) on UDP/TCP 3478 and UDP 49160–49359 |

Data is stored next to this file in `DockerData/` (`postgres/`, `redis/`). The database and Redis are not
published on any host port.

The optional Real Nepal preview needs its map tiles: copy the `world-data/` folder made by `pnpm world` (41 MB) next to
this file, and copy it again whenever an update changes the map version (now `r4-1`). Without it only that preview is unavailable.

## First time

1. **DNS:** point an `A` record for `pilot.sarojdhakal.com` at the server's public IP (and `AAAA` for IPv6, if the
   server has one). Remove any other record for that name, such as a Vercel one. Check with `nslookup pilot.sarojdhakal.com`.
2. **Docker:** install Docker Engine with the Compose plugin.
3. **Copy this folder** to the server, including `.env` (it holds the database password; it isn't in Git):

   ```bash
   scp -r serverconf user@server:~/himaljet
   ```

4. **Start the containers:**

   ```bash
   cd ~/himaljet
   docker compose up -d
   curl http://127.0.0.1:3100/api/health     # {"ok":true,"db":true,"redis":"up",...}
   ```

   The image is public on GHCR, so no `docker login` is needed. If you make the package private, log in once with
   a GitHub token that has `read:packages`: `echo <token> | docker login ghcr.io -u Sarojdhakal307 --password-stdin`.

5. **Certificate** (skip if you already have one for this name):

   ```bash
   sudo certbot certonly --nginx -d pilot.sarojdhakal.com
   ```

6. **nginx site:**

   ```bash
   sudo cp nginx/pilot.sarojdhakal.com.conf /etc/nginx/conf.d/
   # Debian/Ubuntu layout instead: copy to /etc/nginx/sites-available/ and link it into sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   ```

   Then open https://pilot.sarojdhakal.com. `curl https://pilot.sarojdhakal.com/api/health` should show
   `"db":true,"redis":"up"`.

### What the nginx config does

- Redirects HTTP to HTTPS and serves the Let's Encrypt certificate from `/etc/letsencrypt/live/pilot.sarojdhakal.com/`.
- Passes WebSocket upgrades on `/ws` (the multiplayer socket) with a 1 hour idle timeout and no buffering.
- Sets `X-Forwarded-For` to the client address (replacing any value the client sent) and `X-Forwarded-Proto`. The app
  uses them for per-player rate limits and secure cookies. Don't change these to `$proxy_add_x_forwarded_for`: that
  would let a client fake its IP.
- Gzips text responses; the app itself sends long-lived cache headers for hashed build files.

If port 3100 is taken on the VM, change `APP_PORT` in `.env` and the `upstream` port in the nginx file together.

If the site's options file is missing (`/etc/letsencrypt/options-ssl-nginx.conf`, created by certbot's nginx plugin),
remove that `include` and the `ssl_dhparam` line; nginx's defaults are fine.

## Voice chat relay (TURN)

Pilots talk to each other over WebRTC. Most connections are direct, browser to browser; the `turn` container
relays the rest (mobile networks, strict home routers, office Wi-Fi). It needs a few ports open. That is the only
extra step.

1. **`.env`:** add a secret and the VM's addresses (see `.env.example`):

   ```bash
   echo "TURN_SECRET=$(openssl rand -hex 32)" >> .env
   echo "TURN_EXTERNAL_IP=13.206.18.126/$(hostname -I | awk '{print $1}')" >> .env
   ```

   On AWS the VM only knows its private IP, so the value is `public/private`. On a VM that has the public IP on its
   own interface, give just the public IP.

2. **AWS security group** (EC2 → Instances → your instance → Security → the security group → Edit inbound rules).
   Add these rules with source `0.0.0.0/0` (and `::/0` if you use IPv6):

   | Type | Protocol | Port range | Why |
   | --- | --- | --- | --- |
   | Custom UDP | UDP | `3478` | STUN/TURN |
   | Custom TCP | TCP | `3478` | TURN over TCP, for networks that block UDP |
   | Custom UDP | UDP | `49160-49359` | Relayed audio |

   Lightsail instead: Networking → IPv4 firewall → Add rule, with the same three entries.

3. **ufw** (only if `sudo ufw status` says active):

   ```bash
   sudo ufw allow 3478/udp && sudo ufw allow 3478/tcp && sudo ufw allow 49160:49359/udp
   ```

4. **Start it:** `docker compose up -d`, then `docker compose logs --tail 30 turn` should show it listening on 3478.

**Check it:** sign in on https://pilot.sarojdhakal.com, then open https://pilot.sarojdhakal.com/api/voice/ice in the same
browser and copy the `username` and `credential` of the `turn:` entry. Open
https://webrtc.github.io/samples/src/content/peerconnection/trickle-ice/, add `turn:pilot.sarojdhakal.com:3478` with
those two values, and click *Gather candidates*. A `relay` line means the relay works.

Cloudflare: keep the `pilot` record **DNS only** (grey cloud); Cloudflare's proxy does not carry TURN.

## Updating

Every push to `main` publishes a new `latest` image (GitHub → Actions → Docker image). On the server:

```bash
docker compose pull app && docker compose up -d
```

Active multiplayer rooms end on restart (they live in memory); accounts and times are kept. To pin a version, set
`APP_IMAGE=ghcr.io/sarojdhakal307/pilot-hehe:sha-<commit>` in `.env`.

## Backups

```bash
docker compose exec db pg_dump -U himaljet himaljet | gzip > backup-$(date +%F).sql.gz
# restore into an empty database:
gunzip -c backup-YYYY-MM-DD.sql.gz | docker compose exec -T db psql -U himaljet himaljet
```

Redis only holds caches and rate limits; it never needs a backup.

## Useful commands

```bash
docker compose ps                 # status and health
docker compose logs --tail 100 app
sudo tail -f /var/log/nginx/error.log   # proxy errors (502 = app not running on 127.0.0.1:3100)
docker compose restart app
docker compose down               # stop (data in DockerData/ stays)
```
