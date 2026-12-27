# F01: the poll for offers

**Question:** riders ask for offers every second, about 80% of all requests, and nearly every answer is empty. How cheap can that answer be?

**Whole app, judges' load at 1 CPU, runs taken in turn:** 1.256 and 1.285 ms CPU per request before, 1.040 and 1.007 ms after. That is 19% less. All four runs delivered 75 of 75 orders.

**At 0.1 CPU, the real question: it still fails.** 116 of 150 orders delivered, 1.832 ms per request, p95 of the poll 4.7 s, some 500s. Before, in F00: 91 of 150 and 2.17 ms. That is one run each, taken at different times, so only the direction is safe to read. This part alone does not reach the target of 0.7 ms.

## How it was measured

- `free.jsonl`: `scripts/freebox.js`, the whole app.
- `pairs.jsonl`: `pairs.js` in this folder. It runs several versions at the same moment, under the same polls. Median of the rounds is given below.

The second test was needed. During this session the unchanged code gave 2.309, 2.134, 1.256 and 1.285 ms, because the load on the laptop changed. Only runs taken close together can be compared. The first `freebox.js` run of the hint gave 2.494 ms, in the slow period, and says nothing.

## Ideas

Change in CPU per poll, from `pairs.js`.

| Idea | Source | Compared with | Change | Rounds won | Kept |
|---|---|---|---|---|---|
| One query a second lists all riders with an open offer. Others get the empty answer without Postgres | own idea, from the profile | unchanged code | -32% | 5 of 5 | yes |
| Remember verified tokens until they expire, at most 1000 | [fast-jwt](https://www.npmjs.com/package/fast-jwt) has a cache, but its source still decodes and hashes each token. A Map with the whole header as key skips both | the hint alone | -19% | 12 of 14 | yes |
| Guards with `done` instead of promises, and a ready-made string as the empty answer | [Fastify hooks](https://fastify.dev/docs/latest/Reference/Hooks) | both above | from -18% to +5% | 5 of 6 | no: not stable, and harder to read |
| Only the guards of that idea | same | both above | -10%, +1%, -7% | 2 of 3 | no |
| Only the ready-made string | same | both above | -7%, -9%, +12% | 2 of 3 | no |

Both kept ideas together: 38% less CPU per poll than the unchanged code, better in 6 of 6 rounds.

Not tried: a named prepared statement, and a response schema for the full answer. Postgres no longer shows in the profile of an empty poll.

## Why it is safe

- The hint only says who has to ask Postgres. A listed rider still gets the answer from Postgres.
- An offer made in this process is on the list as soon as it is committed, also when a query that missed it is still running.
- An offer made by another process, during a deploy, is seen after at most 1 s plus one query.
- If the query fails, the polls that wait for it fail as before, and the next poll asks again.
- A changed token is another key, so it is checked in full. An expired one is refused by its own `exp`.

Each of these lines was broken on purpose, and a test failed each time.

## What is left

Profile of the remaining poll: writing to the socket 27%, the request log 11%, the rest mostly Node's HTTP code and Fastify. The log line belongs to the runtime tab. Adding `/api/riders/:id/offers` to `QUIET` in `src/app.js` would remove it for this route.

## Not known

One round of `pairs.js` stopped because a poll did not get the empty answer. The script did not print the answer. The likely cause is an order left in the database by a test: in a second try such an order was offered to a rider during the round, but no poll failed. `pairs.js` now starts with an empty database and prints the answer.
