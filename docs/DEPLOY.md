# Deployment

Must run without you until 31 January 2027. That rules out several free offers.

| Option | Problem |
|---|---|
| Render free Postgres | expires 30 days after creation, which is 26 January |
| Neon free | 100 compute hours a month is about 400 hours at the smallest size. An app that queries all day runs out mid-month |
| Vercel functions | no long-running worker |
| Upstash free Redis | 500,000 commands a month. Queue polling and pings use that up |

## Chosen

| Part | Service | Region |
|---|---|---|
| App and worker | Render web service | Singapore |
| Redis | Render Key Value, free, in-memory | Singapore, internal URL |
| Postgres | Supabase free | Southeast Asia (Singapore) |

Limits, checked 27 December 2026:

- Render free web services sleep after 15 minutes without traffic and take about a minute to wake. An uptime monitor prevents that. The free allowance is 750 hours a month and January has 744, so run **only one** free service in that workspace.
- Free has 0.1 CPU. A bare server used about 0.09 under the judges' load, so there is no headroom. M08 measured 14.4% of a core in use. The author decided to stay on Free and make the app cheaper: see FREE.md and D16.
- Free includes 5 GB of outgoing traffic a month. Without a card, Render suspends the free services when it is used up.
- Render free Key Value: 25 MB, 50 connections, wiped on restart. Fine, because the sweeper rebuilds the queue and riders ping again within 5 s.
- Supabase free pauses a project after a week with little database activity. The sweeper queries all day, which should count as activity. Supabase emails a warning first, so watch your inbox in January.

Prefer AWS? One small EC2 instance running Docker Compose (app, Redis, Postgres, Caddy for HTTPS) has the best latency and never sleeps, but takes longer to set up. Use it only if Render fails.

## Human steps (M00, about accounts)

1. **Supabase**: new project, region Singapore. Click Connect, choose **Session pooler**, copy the string (host contains `pooler.supabase.com`, port **5432**). Not the direct one, which is IPv6 only, and not port 6543, which drops prepared statements.
2. **Render, Key Value**: New, Key Value, region Singapore, plan Free, maxmemory policy **noeviction** (the queue needs it). Copy the internal URL.
3. Keep both for step 4 below. Local work uses Docker, so `.env` keeps the localhost values.

## Human steps (M01, first deploy)

4. **Render, Web Service**: New, Web Service, pick the GitHub repo, region Singapore, runtime Node.
   - Build: `npm ci --include=dev && (test -d web && npm run build || true)`
   - Start: `node src/db/migrate.js && node src/db/seed.js && node src/server.js` (1.4 s of CPU, with `npm run` 2.5 s, see F04)
   - Health check path: `/healthz`
   - Environment: `NODE_VERSION=22`, `NODE_ENV=production`, `DATABASE_URL` (Supabase), `REDIS_URL` (Render internal), `JWT_SECRET` (new random value, not your local one), `PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test`, `EVAL_ENABLED=true`, `OFFER_TTL_SECONDS=30`, `OPENROUTER_API_KEY` and `OPENROUTER_MODELS=nvidia/nemotron-3.5-lightning:free,openrouter/free` (M09, optional). Do not set PORT, Render does.
5. Put the https address in `.env` as `PUBLIC_URL`.
6. **UptimeRobot**: HTTP monitor on `https://<app>/healthz`, every 5 minutes.

## Requirements on the code

- Listen on `0.0.0.0` and `process.env.PORT`.
- Migrations are safe to run on every boot.
- SIGTERM: stop taking requests, close SSE streams, finish running jobs, close pools, exit within 10 s.
- Postgres over TLS in production.
- Reconnect to Redis and Postgres by itself. A dropped pool client must not crash the process (`pool.on('error')`).

## If a deploy breaks

Render, Events, Rollback to the last good one. Then fix forward.
