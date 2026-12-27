# Evidence

Why each piece of tech is here, what it replaced, and the measured numbers. DECISIONS.md holds the short reason. This folder holds the proof.

## Layout

```
docs/evidence/
  README.md         this file: rules, experiments, change history
  RESULTS.md        latest numbers, written by `node scripts/compare.js`
  E01-name/
    README.md       question, options, why we chose, what would change our mind
    bench.js        runs every option on the same data
    runs.jsonl      every run ever made, one line each, never edited
```

## Rules

- Numbers come only from a run. Not measured means "not measured yet", never an estimate.
- Every option does the same work on the same data, in the same place.
- "Faster" needs the lowest p95 in every round. If the rounds disagree, write "no clear winner".
- If the option in use loses, say so. Either switch, or write why it stays (safety, simplicity, cost).
- Benches use their own table and key names and clean up. They never run against the live database.
- Numbers from a laptop compare options. They do not predict the live server. M08 measures that.

## Bench template

```js
import { compare, report } from '../../../scripts/compare.js';
const run = await compare({
  dir: import.meta.dirname, where: 'laptop, Docker', inUse: 'redis',
  variants: { redis: async (i) => {}, postgres: async (i) => {} },
});
console.log(run.ms, 'winner:', run.winner ?? 'none');
report();
```

Run: `node --env-file=.env docs/evidence/E01-name/bench.js`

## Experiments

Each is done in its module, after the feature works. At most 20 minutes each. Skip it when behind schedule and leave the status as it is.

| Id | Module | In use | Compared with | Status |
|---|---|---|---|---|
| E01-location-write | M05 | Redis script | Postgres upsert | measured: Redis faster, p95 1.216 against 4.431 ms |
| E02-redis-pipeline | M05 | one script, one trip | read then pipeline, one await per command | measured: script faster, p95 1.081 against 1.928 and 4.77 ms |
| E03-nearest-rider | M05 | Redis GEOSEARCH | distance formula in Postgres | measured: Redis faster, p95 1.549 against 2.414 ms |
| E04-live-updates | M07 | SSE | polling every 2 s: delay and requests per order | measured: SSE faster, p95 17.587 against 1930.325 ms |
| E05-token-cache | M08 | verify every time | cached verified tokens | measured: cache faster, p95 0.022 against 2.068 ms per 100 checks. In the server a check costs 0.14 ms of CPU, so it is tested again in FREE.md |

Choices made for correctness, such as row locks and the unique offer index, are proven by tests that try to break them, not by speed.

## Change history

One row when a feature or a tech choice is added, replaced or switched off. Newest last. Git has the code, this has the reason.

| Date | Module | Now in use | Replaced | Why, with the number if measured |
|---|---|---|---|---|
| 27 Dec 2026 | M00 | Evidence folder and `scripts/compare.js` | reasons without numbers | Choices can be checked, not only claimed |
| 27 Dec 2026 | M01 | Fastify app, `pg` pool, three Redis clients | nothing | First version. No speed comparison, not measured |
| 27 Dec 2026 | M01 | Row level security on every table, no policies | tables open to the Supabase REST API roles | Safety. The app is the table owner, so its queries are not restricted |
| 27 Dec 2026 | M02 | JWT (HS256 only) through `@fastify/jwt`, passwords with Node's own scrypt | nothing | First version. No speed comparison, not measured |
| 27 Dec 2026 | M03 | Unique constraint for idempotency, row lock plus transition table for status changes | nothing | Correctness. Tests with 25 parallel creates and 20 rounds of READY against CANCELLED. Speed not compared |
| 27 Dec 2026 | M04 | Signed webhook: HMAC over the raw bytes, event id as primary key | nothing | Correctness. Tests with 10 parallel repeats and 10 rounds of payment against cancel. Speed not compared |
| 27 Dec 2026 | M05 | Rider positions in Redis, written by one script | a plain pipeline without speed | Faster than Postgres here (E01) and than two trips (E02). The nearest query has no clear winner (E03). It stays in Redis because the writes are there |
| 27 Dec 2026 | M06 | BullMQ queue, worker and sweeper. Row locks and a load counter in Postgres decide | nothing | Correctness. Tests with 20 equal jobs at once, 50 orders for 10 places, and 100 rounds each of accept against expire and cancel. Speed not compared |
| 27 Dec 2026 | M06 | `findNear` as one script that filters inside Redis | GEOSEARCH, then ZMSCORE from Node | 20 searches at once among 20,000 riders: all failed after 2 s before, all done in 0.5 s now. E03 p95 2.494 to 1.549 ms |
| 27 Dec 2026 | M07 | SSE stream, fed by Redis pub/sub over one connection per process | nothing | E04: an update arrives in 17.587 ms p95, with polling every 2 s in 1930.325 ms |
| 27 Dec 2026 | M08 | Sweeper jobs with a lower priority than new orders | one queue order for all | READY to offer beside 150 orders nobody can serve and 6,000 silent riders: p95 3832 to 1171 ms |
| 27 Dec 2026 | M08 | Silent riders leave the search set after 60 s, checked every 15 s | after 10 minutes, checked every 60 s | Same setup, after the first clean-up: p50 21 ms, p95 35 ms |
| 27 Dec 2026 | M09 | Support answers: a free model through OpenRouter picks the facts and words them, `verifyAnswer` checks the text, a template stands in | nothing | Grounded answers. Three real questions took 2.6 to 4.5 s. The template takes 51 ms p50 on a busy laptop. Delay reasons are rules, not the model |
| 27 Dec 2026 | M08 | One query a second lists riders with an open offer, and verified tokens are remembered | a query and a token check for each poll | Whole app 2.06 to 1.61 ms CPU per request, F01 |
| 27 Dec 2026 | M08 | A ping is one Redis script that also publishes. The process with the stream builds the message | three Redis trips and a copy of each order in Redis | Whole app 1.61 to 1.44 ms CPU per request, F03 |
| 27 Dec 2026 | M08 | Idle connections stay open for 120 s | 72 s | Longer than the 75 s of Render's proxy. Safety, not speed, F04 |
| 27 Dec 2026 | M08 | Orders and payments unchanged | timers instead of delayed jobs were tried | 16% less per order, but no gain in the whole app, F02 |
| 27 Dec 2026 | M10 | Rate limits per user in Redis | no limits | Abuse protection. Costs one Redis trip per request. CPU cost not measured yet, planned as F07 |
| 27 Dec 2026 | M10 | A shared trip that saves 20% comes before the nearest rider | distance only | Less distance for two orders the same way. Effect on real routes not measured |
| 27 Dec 2026 | M10 | Surge: 8 km search at once and pickups 1 km apart above 1.5 waiting orders per free slot | the same search always | Orders pile up when near riders are full. Effect not measured |
| 27 Dec 2026 | M11 | Board served by the app with `@fastify/static`, files compressed at build time | no page | One origin and one host. First load 7.4 KB gzip. The map is 151 KB gzip and loads after the first paint |
| 27 Dec 2026 | M12 | An example body for every POST in `/docs`, with a test | three of nine had one | A judge can try each call without reading the schema. Not a speed change |
| 27 Dec 2026 | M12 | Riders who let an order pass are skipped until the 8 km search | asked again while they had room | A free rider 5 km away was never asked. Correctness, tested. Speed not compared |
| 27 Dec 2026 | M12 | 300 new orders a minute per customer | 60 | The judges' run may use one account. Not a speed change |
| 27 Dec 2026 | M12 | A page where a visitor plays all four roles | only the board, which plays by itself | Sign-in, menu and order steps could not be tried without curl. Loads on its own, 7 KB gzip of code and styles |
