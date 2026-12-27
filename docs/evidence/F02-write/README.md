# F02: orders, payment and dispatch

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
| Expiry as a timer in the process, not one delayed BullMQ job per offer. Fewer SQL round trips: BEGIN travels with the first query ([pg pipelining](https://node-postgres.com/features/pipelining)), a status change returns the order with its timeline, an offer and its event are one statement, the lock reads 8 columns and not all | 11.91 warm, 17.39 cold | 9.96 warm, 15.63 cold | yes | 16% and 10% less in six rounds. The jobs that used to run 30 s later are not even in this number |
| Own Redis connection for the queue | 13.75 warm | 13.75 warm | no | No gain visible, and the test "without Redis" closes only the shared client. The cause is real: `pipeline()` costs 43 us on a client shared with BullMQ and about 2 us on a clean one, because ioredis copies 64 scripts each time. Passed on to the location tab, which owns those calls |
| `queue.add` instead of `addBulk` for one job | 9.96 warm | 10.45 warm | no | No gain |
| Offer check and candidates sent together, and a closed offer refused without a transaction | 11.25 warm, 16.32 cold | 10.86 warm, 17.42 cold | no | The two numbers disagree, so no gain |
| Rank the riders in SQL and return five | | | not tried | Reading all rows is 0.7% of the profile |
| BullMQ `drainDelay` and `stalledInterval` | | | not tried | The idle server uses 2.07 ms per second, all timers and the sweeper included. In BullMQ 6.9.3 `drainDelay` is in seconds and 5 by default, not milliseconds as some posts say |

@@WHOLE@@

## What the timer costs

A delayed job survived a restart of the process, a timer does not. The sweeper then expires the offer. It runs at every start and then every 5 s while work is open. Only an offer made by the old process after the new one had found nothing to do can wait up to 30 s longer, which needs a deploy at that moment. The rider never sees a late offer as open and cannot accept it, because Postgres checks `expires_at` in both queries.

## What would change our mind

Several processes with many ignored offers. Then the jobs belong in Redis again, where every process can take them.
