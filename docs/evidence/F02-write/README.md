# F02: orders, payment and dispatch

Result: nothing was kept. One change made an order cheaper by itself, but the whole server showed no gain. Its code is in commit `1698a25`, reverted afterwards.

Question: how much CPU does one order cost from create to DELIVERED, and what can be left out?

## How it was measured

- `order.js` sends whole orders to the server without the polling of the judges. Versions of the app take turns, so a busy laptop slows all of them alike. Compare only within one line of `orders.jsonl`. "Cold" is the first 80 to 100 orders after a start, "warm" the ones after them.
- `pairs.sh` runs `scripts/freebox.js`, the whole server under the judges' load, also in turns. Results are in `free.jsonl`.
- Five helper tabs shared the laptop. Two runs of the same code gave 2.37 and 1.83 ms per request. So the 2% in FREE.md did not hold today, and a single run proves nothing.

## Where one order spends its CPU

Unchanged code: about 12 ms warm and 17 ms cold on the laptop. From the profile, as a share of the busy time: ioredis 26%, `pg` and its parser 32%, Fastify 8%, the token check 4%, BullMQ itself 4%. No single function of ours is above 2%.

75 orders at 17 ms are 1.3 s. The whole judges' run of 75 orders costs 8 to 13 s. So this part holds roughly a tenth to a sixth of the total, and no change here can reach the target alone.

## Ideas

Cost per order in ms, median of the rounds.

| Idea | Before | After | Kept | Why |
|---|---|---|---|---|
| Expiry as a timer in the process, not one delayed BullMQ job per offer. Fewer SQL round trips: BEGIN travels with the first query ([pg pipelining](https://node-postgres.com/features/pipelining)), a status change returns the order with its timeline, an offer and its event are one statement, the lock reads 8 columns and not all | 11.91 warm, 17.39 cold | 9.96 warm, 15.63 cold | no | 16% and 10% less per order in six rounds, but no gain in the whole server, see below. The rule asks for more than 5% there in both runs |
| Own Redis connection for the queue | 13.75 warm | 13.75 warm | no | No gain visible, and the test "without Redis" closes only the shared client. The cause is real: `pipeline()` costs 43 us on a client shared with BullMQ and about 2 us on a clean one, because ioredis copies 64 scripts each time. Passed on to the location tab, which owns those calls and now sends a single ping without one |
| `queue.add` instead of `addBulk` for one job | 9.96 warm | 10.45 warm | no | No gain |
| Offer check and candidates sent together, and a closed offer refused without a transaction | 11.25 warm, 16.32 cold | 10.86 warm, 17.42 cold | no | Warm and cold disagree, so no gain |
| Rank the riders in SQL and return five | | | not tried | Reading all rows is 0.7% of the profile |
| BullMQ `drainDelay` and `stalledInterval` | | | not tried | The idle server uses 2.07 ms per second, all timers and the sweeper included. In BullMQ 6.9.3 `drainDelay` is in seconds and 5 by default, not milliseconds as some posts say |

## The whole server

`freebox.js`, 1 CPU, 75 orders, CPU per request in ms. All runs delivered 75 of 75.

| Pair | Before | After | Difference |
|---|---|---|---|
| 1 | 1.493 | 1.815 | 22% more |
| 3 | 1.572 | 1.429 | 9% less |

The pairs contradict each other, so the noise is larger than the effect. That fits the share above: 16% of a tenth to a sixth is about 2 to 3%. Pair 2 was not finished, and an earlier try of pairs 1 and 2 was lost to a broken packages volume. The run at 0.1 CPU was not made, because there was nothing to test.

## What the timer would have cost

This is the second reason not to take it for 2 to 3%. A delayed job survives a restart of the process, a timer does not. The sweeper would then expire the offer. It runs at every start and then every 5 s while work is open. Only an offer made by the old process after the new one had found nothing to do can wait up to 30 s longer, which needs a deploy at that moment. The rider never sees a late offer as open and cannot accept it, because Postgres checks `expires_at` in both queries.

## What would change our mind

The other parts getting much cheaper, so that orders become a large share of the total. Then repeat the pairs with nothing else running on the laptop, starting from commit `1698a25`.
