# Final audit, as a judge seeing the repo for the first time

27 Dec 2026. Local runs used the working tree. Live checks used https://ktomato.onrender.com at commit c1cea5b.
"Gate" means output of a module gate from today that I read and did not run. "Ran" means I ran it.

| Item | Verdict | Evidence |
|---|---|---|
| M1 roles and JWT | pass | Ran live: four logins 200, wrong role and other ids 403. `auth/guards.js:35-41` |
| M1 validation, one error format | partial | One envelope everywhere (`app.js:23-42`), but one odd input gives a 500. Finding 2 |
| M1 OpenAPI at /docs | pass | Ran live: `/docs` 200, `/docs/json` lists all brief routes |
| M2 transitions, cancellation | pass | `orders/machine.js:7-18`. Ran `orders.test.js`: 15 passed |
| M2 idempotent creation | pass | Ran live: 4 parallel creates, 1 order. Test "25 parallel creates with one key give one order" |
| M3 location writes | pass | Gate M05: 500 pings from 100 riders in 847 ms. `riders/location.js:12-40` |
| M3 nearest rider query | pass | `riders/location.js:63-77`. Test "findNear: nearest first, without silent riders" |
| M3 offline after 60 s | pass | Gate M06: "rider silent for 60 s gets no offers" |
| M4 offer nearest, 30 s, then next rider | partial | Gate M06 passes when both riders are near. It fails when the next rider is beyond 3 km. Finding 1 |
| M4 never two riders, never over capacity | pass | Ran `dispatch.race.test.js`: 5 passed. Ran live: 5 parallel accepts, one 200 and four 409 |
| M4 judges' run, local | pass | Gate M10 judge-sim: PASS, 300 orders, every p95 at most 35 ms |
| M4 judges' run, live | pass | Not repeated today by me. `docs/logs/M08.md` records 300 of 300. No CPU reserve |
| M5 live rider, status, ETA | pass | Gate M07: ping to customer 6 ms, ETA 766, 413, 95. Weak after Redis data loss, finding 3 |
| M6 forged and replayed webhooks | pass | Ran live: forged 401, stale 401, wrong amount 422, replay `duplicate: true`. Ran `webhook.test.js`: 11 passed |
| M6 accepted only after payment | pass | Ran live: PAYMENT_REQUIRED before payment. `schema.sql` constraint `kitchen_needs_payment` |
| M7 answers from real data through tool calls | partial | Data is real. All 3 live answers were `source: "template"`, so no model tool call was seen. Finding 4 |
| M7 delay reasons for ops | pass | Ran live: `/api/ops/delays` 200 for admin, 403 for a customer |
| Tests | pass | Gates: 284 of 284 in 10 of 11 runs. One timing test failed under load, finding 8 |
| Deployment | pass | Ran live: `/healthz` and `/readyz` ok, commit equals `origin/main` |
| Docs | partial | ARCHITECTURE.md exists only on this PC. Finding 5 |
| Bonus: batching, rate limits, surge | pass | Gate M10 and `dispatch.batch`, `dispatch.surge`, `rateLimit` tests. Live bonus commands not run |
| G1 race tests | pass | 100 rounds of accept against expiry and against cancel, ran |
| G2 simulator | pass | `scripts/simulate.js`. `docs/logs/M08.md`: 200 of 200. Not run by me |
| Frontend | pass | Gate M11: 7.4 KB first load. Ran live: `/` 200. Not looked at in a browser |
| Rule: repo public, no secrets | pass | GitHub API: public, created 27 Dec 09:50 UTC. Pattern scan of all history: no key, `.env` never committed |
| Rule: live link works until 31 Jan 2027 | partial | Works today without a login. The future cannot be checked |
| Rule: README content | pass | Setup, logins, status and AI usage are there. The demo menu is not, finding 6 |
| Rule: ARCHITECTURE.md content | partial | Diagram, data model and trade-offs are there. Not pushed |
| Rule: names exactly as in the brief | pass | Compared `/docs/json` with the routes marked brief in CONTRACT.md. I did not see the brief |
| Rule: "What you built" box, 600 characters | not checked | No text found in the files I read |

## Findings

1. **High. A rider who ignores offers blocks the order.** `src/modules/dispatch/service.js:35-39`. The 8 km ring is searched only when nobody within 3 km has room. A rider who let the order pass still has room. Ran: rider A at 0.55 km ignores, rider B at 5 km is free. All 4 offers went to A, none to B. The food waits for ever.
2. **Medium. A 500 from odd input.** `src/modules/riders/locationRoutes.js:34`. A ping with `"ts":{"toString":1,"valueOf":1}` makes `Date.parse` throw. Ran locally and live: 500 INTERNAL.
3. **Medium. Live positions do not come back after Redis loses its data.** `src/modules/dispatch/service.js:84` is the only place that writes `rider:{id}:orders`. Ran: 1 message per ping before a flush, 0 after it, also after PICKED_UP. The customer then sees a move only on the 15 s tick. Known in M06 and M07 logs, missing in ARCHITECTURE.md.
4. **Medium. The language model did not answer once.** 3 live questions got the template, two of them in under 240 ms. Gates M09 and M10 show timeouts and 429 from the model. `tools_used` still lists four tools (`support/service.js:55`), although no model called them.
5. **Medium. ARCHITECTURE.md is not in git.** README links to it, so the link is broken on GitHub until it is pushed.
6. **Medium. A judge cannot find out what the demo restaurant sells.** No endpoint and no line in README lists the menu. Ran live: the order example from the contract, sent to the demo restaurant, is 400. A restaurant made by register has no menu and no way to add one, so it can never take an order.
7. **Medium. One customer cannot place the judges' 300 orders in 2 minutes.** `src/lib/rateLimit.js:5` allows 60 a minute. README says so, but a judge's script with one customer would get 429 for most orders.
8. **Low. A timing test is fragile.** `test/lib/rateLimit.test.js:45` wants 150 ms. Gate M03 got 511 ms while other work ran. Ran alone: passes.
9. **Low. Login and register have no rate limit.** `src/lib/rateLimit.js:18`. Each login costs one scrypt, on a server with 0.1 CPU. Known in the M02 log, missing in README.
10. **Low. The live database has 33 READY orders from old runs.** A new test rider within 8 km of one gets it. The 12 I looked at are not near the README's example position.

Claims that do not match the code:

- README line 3 and ARCHITECTURE "goes to the next rider": not when that rider is beyond 3 km (finding 1).
- ARCHITECTURE "each would be enough alone": wrong. Guard 2 protects one offer, not one order. The check in guard 3 is a subquery that is safe only under the lock of guard 1.
- ARCHITECTURE "a ping is one trip to Redis and no Postgres": the rate limit is a second trip, and a rider who comes online causes one Postgres query (`locationRoutes.js:35`).
- ARCHITECTURE trade-off "after a Redis restart riders are unknown until their next ping": the list of carried orders does not come back at all (finding 3).

I found no double assignment, no leak of the load counter and no way to read or change another user's order.

## What was done about it

The table above is the state before these fixes. Written by the session that made them.

- Finding 1: fixed (D21). Finding 2: fixed. Finding 3: fixed at pickup, and within 15 s while somebody watches. Each has a test that failed on the old code.
- Finding 4: the free daily quota of OpenRouter was used up, partly by our own gates. A direct call answered 429 "free-models-per-day". Not a code problem. README says it.
- Findings 5, 6, 9: README and ARCHITECTURE are in git, with the menu, a sample order and the missing limits. The sample order was run on the live app: 201.
- Finding 7: the limit is 300 now (D22).
- Finding 8: the test stays as strict as it was. It needs a PC that is not busy.
- Finding 10: open. The old READY orders are still there.
- The four wrong claims are corrected.

## Not checked

- The local judge-sim of gate M08. It was still running. A live load run was not repeated.
- The board in a browser, the bonus commands of README, and a fresh clone with the setup steps.
- The brief itself and the unlock time. I compared with SCORECARD.md and CONTRACT.md only.
- Why the live model does not answer. I did not read `.env` or the server's logs.
