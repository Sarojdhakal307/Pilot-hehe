# Himal Jet: server setup

This folder is all the server needs. It runs four containers:

| Service | Image | Role |
| --- | --- | --- |
| `caddy` | `caddy:2-alpine` | HTTPS for `pilot.sarojdhakal.com` (automatic Let's Encrypt), HTTP/3, gzip/zstd, proxies to the app |
| `app` | `ghcr.io/sarojdhakal307/pilot-hehe:latest` | The game: pages, `/api`, `/ws` multiplayer socket |
| `db` | `postgres:17-alpine` | Accounts, race times, leaderboards |
| `redis` | `redis:7-alpine` | Rate limits, session and leaderboard caches |

Data is stored next to this file in `DockerData/` (`postgres/`, `redis/`, `caddy/` with the certificates).

## First time

1. **DNS:** point an `A` record for `pilot.sarojdhakal.com` at the server's public IP (and `AAAA` for IPv6, if the
   server has one). Remove any other record for that name, such as a Vercel one. Check with `nslookup pilot.sarojdhakal.com`.
2. **Firewall:** open TCP 80 and 443, and UDP 443 (HTTP/3).
3. **Docker:** install Docker Engine with the Compose plugin.
4. **Copy this folder** to the server, including `.env` (it holds the database password; it isn't in Git):

   ```bash
   scp -r serverconf user@server:~/himaljet
   ```

5. **Registry access:** if the GHCR package is private, log in once with a GitHub token that has `read:packages`:

   ```bash
   echo <token> | docker login ghcr.io -u Sarojdhakal307 --password-stdin
   ```

   (Or make the package public on GitHub: Packages → pilot-hehe → Package settings → Change visibility.)

6. **Start:**

   ```bash
   cd ~/himaljet
   docker compose up -d
   docker compose logs -f caddy app   # watch the certificate being issued and the app start
   ```

   Then open https://pilot.sarojdhakal.com. `curl https://pilot.sarojdhakal.com/api/health` should show
   `"db":true,"redis":"up"`.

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
docker compose restart app
docker compose down               # stop (data in DockerData/ stays)
```
