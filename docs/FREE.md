# Everything on free plans

The app stays on Render Free until 31 January 2027. Experiment tabs make it cheap enough to fit. Each tab owns one part, tries researched ideas, measures each one, and keeps only what wins.

## The limits

| Resource | Free limit | Source or measurement, 27 Dec 2026 |
|---|---|---|
| CPU | 0.1 core, so 100 ms of work per second | render.com/docs/free |
| Memory | 512 MB | same page. We use about 48 MB |
| Bandwidth out | 5 GB a month. Without a card, Render suspends the free services when it is used up | same page |
| Running hours | 750 a month, shared by all free services of the workspace. January has 744 | same page |
| Redis | one instance, 25 MB, 50 connections, may restart at any time | same page |

So a second always-on Render service in this workspace is not possible, and the worker stays in the same process.

Other hosts, checked the same day: Koyeb lists no free web service. Hugging Face asks for a paid plan for Docker. Northflank and Google want a card, and Google's free machine is only in the US. Oracle is much larger, but may take back idle machines and may have no capacity. Moving there is the last resort and the author's decision.

## Where we are

Judges' load, whole app, CPU per request: **2.17 ms** in a 0.1 CPU container, and 2.04 and 2.00 ms in two runs with a full CPU. At 0.1 CPU the run fails: 91 of 150 orders delivered, p95 up to 14 s, some 500s. The live server does a little better, because Render let it use 14.4%.

The judges send about 130 requests a second. **The target is 0.7 ms or less**, which is 91 ms of work per second.

What each layer costs, measured in a container with 100 pollers:

| Server | ms CPU per request |
|---|---|
| bare `node:http`, fixed answer | 0.322 |
| Fastify, fixed answer | 0.488 |
| Fastify and a token check | 0.626 |
| Fastify and one Postgres query | 0.766 |

About 80% of all requests are riders asking for offers, and nearly all of those answers are empty. The other 20% must cost far more than 2 ms each.

## How to measure

```
node --env-file=D:/tomato-live/.env scripts/freebox.js --db <yours> --cpus 1 --orders 75 --seconds 30 --label "<idea>" --out docs/evidence/<your folder>
```

It runs the app from your worktree in a container like Render Free, sends the judges' load and adds one line to `free.jsonl`. It takes about 40 s. Tabs take turns by themselves.

- Compare `cpu_ms_per_request`. Two equal runs differ by about 2%, so a gain under 5% does not count.
- `--env "NAME=value"` and `--node "--flag"` try settings without a code change.
- At the end, run once with `--cpus 0.1 --orders 150 --seconds 60`. That is the real question.
- For one function, use `scripts/compare.js` as described in evidence/README.md. Warning from E05: a tight loop makes a function look up to ten times cheaper than it is in the server. Decide with `freebox.js`.
- To find what to try next, profile instead of guessing: `node --cpu-prof`.

## The loop, for every tab

Reassess, reduce, compress, split, in that order. Work that is not done costs nothing.

1. **Baseline.** Two runs of unchanged code. Write both down.
2. **Reassess.** Profile. Name the most expensive thing in your part, with its share.
3. **Research.** Search the web for how others cut that cost. Prefer official docs, library source and posts with numbers. Note the link.
4. **One change.** In order: do not do it at all, do it less often, do it for many at once, send less, do it cheaper.
5. **Measure.** Two runs. Keep it if both beat both baselines by more than 5% and all tests pass. If not, revert it. If it wins, it is the new baseline.
6. **Write one row** in your README: idea, link, before, after, kept or not, why. Failed ideas stay in the table. They are good interview answers.
7. **Repeat.** Stop after three ideas in a row without a gain, or at the stop time. The rest is not worth the complexity. That is the point we are looking for.

A saving that makes the code hard to explain needs at least 10%.

## What no saving may cost

- Everything under "Rules that never bend" in CLAUDE.md, above all the contract, the lock order, and Postgres deciding who owns an order.
- A cache may only be a hint. If it is empty, old or wrong, the answer is at most 2 s late, never false. During a deploy two processes run for a short time, so every hint has an expiry.
- Offers still last 30 s, a silent rider still goes offline after 60 s, and a lost job is still repaired.
- No code that recognises the judges, their load or the test hook. A saving must help any user.

## Rules for these tabs

The rules for helper tabs in PARALLEL.md apply, with these changes:

- Your worktree name is `free-<part>`, the branch is `worktree-free-<part>`, and the last commit starts with `READY free-<part>:`.
- You own your evidence folder in `docs/evidence/` as well as the files in your section.
- `scripts/freebox.js` may start and remove its own containers. Do not touch the compose services. Do not edit the script: report what is wrong with it.
- There is no `.env` in a worktree, so commands read `D:/tomato-live/.env`. Never copy or print it.
- Use only your `--db` number. Tests with their own database use fixed numbers, so run single test files, and never two tabs at the same moment on one file.
- Never measure on the live server. Only the main tab does.
- **Stop at 21:00.** An idea without a result by then is reverted.
- Final reply, at most eight lines: before and after in ms, what was kept, what was tried and dropped, any setting to change on Render, and what is untested.

## The tabs

| Tab | Modules | Start | `--db` | Evidence folder |
|---|---|---|---|---|
| poll | M02, M06 | now | 11 | F01-poll |
| write | M03, M04, M06 | now | 12 | F02-write |
| location | M05, M07 | now | 13 | F03-location |
| runtime | M01, M08 | now | 14 | F04-runtime |
| web | M11 | now | none | F05-web |
| support | M09 | after M09 is pushed | none | F06-support |
| bonus | M10 | after M10 is pushed | 15 | F07-bonus |

M12 and M13 have nothing to run. The main tab puts the results in the README. If you cannot have four tabs open, start **poll** and **write** first. They hold the largest savings.

The ideas below are starting points and not measured unless a number is given. Test them, and add what your research finds.

### poll: the request that comes 80% of the time

Owns: `src/modules/auth/guards.js`, `src/modules/riders/routes.js`, `src/modules/riders/repo.js`, a new `src/modules/riders/offerHint.js`, and their tests. In `src/modules/dispatch/service.js` you may add single lines that call the hint.

- Remember in the process that a rider has no open offer, and skip Postgres. Set after the commit that makes an offer. Expires after 2 s. Unknown means ask Postgres. A query costs about 0.28 ms.
- Keep verified tokens in a bounded Map until they expire. The check costs about 0.14 ms in a real server. A changed or expired token must still be refused: test it.
- Send the empty answer as a ready-made string, with a response schema for the full one.
- A named prepared statement for the query that remains.
- Fewer hooks and promises on this route.

### write: orders, payment, dispatch

Owns: `src/modules/orders/**`, `src/modules/payments/**`, `src/modules/dispatch/**`, `src/db/pool.js`, and their tests.

- First find out what one order costs from create to DELIVERED, and how much of that is BullMQ, Postgres and publishing.
- Fewer round trips: join statements where it stays readable. The `pg` version here has a `pipeline` option, off by default. Check what it does to errors inside a transaction before you use it.
- Fewer jobs per order: an expiry job for every offer, although nearly all are accepted.
- BullMQ worker settings: `drainDelay`, `stalledInterval`, concurrency. Read their meaning in the installed version, because posts on the web disagree.
- One search with the wide ring that returns distances, not two searches.
- The transactions in `docs/dispatch.sql` may be joined into fewer statements, but not weakened. The race tests must pass ten times in a row.

### location: pings and the live stream

Owns: `src/modules/riders/location.js`, `src/modules/riders/locationRoutes.js`, `src/modules/tracking/**`, `src/redis.js`, and their tests.

- The Lua scripts travel as full text with each call. `defineCommand` in ioredis sends only a hash. Test it after `SCRIPT FLUSH`, because the live Redis may restart.
- `enableAutoPipelining` in ioredis: many commands in one write.
- Do not publish a position nobody watches, or one that has not moved.
- Send fewer bytes on the stream. The contract fixes the fields, not how often they come.
- Measure CPU with 50 open streams as well. The judges' load has none, so write a small script for it in your evidence folder.

### runtime: the process, the logs, the bytes

Owns: `src/app.js`, `src/server.js`, `src/config.js`, `src/lib/**`, `scripts.start` in `package.json`, and their tests.

- Node flags: `--max-semi-space-size` and others about garbage collection. Read about each one before trying it.
- Logging: compare one line per request, only slow or failed requests, and no request log. Errors must always be logged.
- Load the documentation pages only when somebody opens them. `/docs` and its JSON must work the same.
- Start-up at 0.1 CPU, for a deploy or a wake-up: `module.enableCompileCache` and what is loaded at the start.
- Keep-alive times of the HTTP server.
- Bandwidth: count the bytes of one judges' run, one hour of health checks and one visit to `/docs`. How many of each fit in 5 GB? Then try smaller headers and compression for large answers only, because compression costs CPU.
- Another HTTP server, such as uWebSockets.js, only as a measurement. A swap this late needs the main tab.

### web: the board

Owns: `web/**`.

- Bytes per visit, first and second. The limit is 60 KB for the first load, and Three.js comes later. How many visits fit in 5 GB together with the judges' runs?
- Files compressed at build time, so the server never compresses. Hashed names with a long cache.
- Fewer requests from the page: one stream and not many polls, nothing while the tab is hidden, the demo stops by itself.
- Frame time and draw calls on integrated graphics, and no rendering when nothing moves.
- Report what the main tab must do in the server to deliver the compressed files.

### support: the model

Owns: `src/modules/support/**`. The free models allow 50 requests a day, so test with a fake `chat` and spend at most 15 real requests.

- Which questions can the template answer without a model?
- Fewer tokens: shorter tool results and prompt, one round where possible.
- Free models that support tools: compare the delay and how often `verifyAnswer` refuses the text, five questions each.
- Keep the answer to the same question about an unchanged order for a short time, only for that user.
- CPU while waiting for the model must be near zero.

### bonus: rate limits, batching, surge

Owns: `src/modules/dispatch/scoring.js`, the rate limit and surge files from M10, and their tests. Start only when write is merged.

- Limits counted in memory or in Redis. Redis costs a trip on every request. One process does not need it, but a restart forgets the counts.
- Surge ratio every 10 s, or only when an order waits.
- Batching: count the extra milliseconds per dispatch.

## For the main tab

When a tab says READY:

1. Merge one branch at a time, as described at the end of PARALLEL.md. Suggested order: poll, write, location, runtime, web.
2. After each merge: `npm test`, then two runs of `freebox.js` with `--db 10`. Gains do not simply add up. If a merge makes the total worse, take it out.
3. When the total is at its best: `node kit/kit.mjs reopen M08 "CPU per request from 2.0 to <n> ms"`, push, then `node kit/kit.mjs done`.
4. Add one row per kept change to the change history in `docs/evidence/README.md`.
5. Merge nothing after 22:30. An unmerged saving is a note for the README, not a reason to miss the deadline.

If the target is not reached, that is a result too. The README then says so with the numbers. Correctness has held in every run on the live server, only the times are long.
