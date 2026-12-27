# F03: pings and the live stream

Part of [FREE.md](../../FREE.md). Question: what does a ping cost in CPU, and what of that is not needed?

## Result

| Measured | Before | After | Change |
|---|---|---|---|
| One ping, its order has no viewer | 2.339 ms | 1.190 ms | 49% less |
| One ping, half of the orders have a viewer | 2.439 ms | 1.266 ms | 48% less |
| Whole app, judges' load, 1 CPU, first pair | 1.414 ms | 1.249 ms | 12% less |
| Whole app, judges' load, 1 CPU, second pair | 2.162 ms | 1.887 ms | 13% less |

All four whole-app runs passed with 75 of 75 orders delivered. The viewers got 1000 of 1000 location messages in every stream run, before and after.

**Compare only neighbouring runs.** The laptop's speed changed a lot during the evening. Unchanged code needed 1.414 ms at 19:42 and 2.162 ms at 20:02. So the rule "both runs beat both baselines" from FREE.md does not hold for the whole app: 1.887 is above 1.414. It holds for the ping, where the slowest final run (1.266) is below the fastest baseline (1.515).

## Ideas

`streams.js` was used for all of them. The two numbers are ms of CPU per ping without viewers, one per run.

| Idea | Before | After | Kept | Why |
|---|---|---|---|---|
| **a.** The ping's script publishes the raw position. The process that holds the stream turns it into a message. A status change is published only if somebody watches | 3.609, 2.757 | 0.899, 0.925 | yes | Three trips to Redis became one. The Redis copy of each order is gone, with the code that kept it up to date |
| **b.** `a`, and scripts sent as a hash with `defineCommand` | 0.899, 0.925 | 0.918, 0.928 | no | No gain. The text is about 2 KB, and sending it costs Node next to nothing. It survived `SCRIPT FLUSH` in a test |
| **c.** `b`, and no pipeline for a single ping | 0.918, 0.928 | 0.790, 0.794 | yes, without `b` | ioredis builds a pipeline by copying every script defined on the client, and BullMQ defines 64. The write tab found the cause |
| **d.** `c`, and `enableAutoPipelining` | 0.790, 0.794 | 1.013, 1.421 | no | Slower. It builds the same expensive pipeline for commands that travel alone |

The final version is `a` plus the direct ping of `c`. In `streams.jsonl` and `free.jsonl` its label is `g`, and `base` is unchanged code.

`positionsOf` also lost its pipeline. It is part of the whole-app numbers and was not measured alone.

## Not done

- Skip a ping that has not moved: a viewer would miss a message that the contract promises, and riders in the judges' load always move.
- Fewer messages on the stream: with 50 viewers a ping costs only 6% more than without, so there is little to save.
- The run at 0.1 CPU: not measured yet.

## What is left in a ping

A CPU profile of version `c`, start-up included: ioredis 8%, `location.js` 1%, `gateway.js` 0.5%. The rest is HTTP, JSON, the token check and start-up, which belong to other tabs.

## Sources

- [ioredis README](https://github.com/redis/ioredis) on auto pipelining: it promises 35% to 50% more throughput for many commands at once. That is not our load.
- ioredis 6.2.0, `built/Pipeline.js` (the constructor copies the scripts) and `built/Script.js` (falls back to the full text after NOSCRIPT).

## Run it

```
node --env-file=D:/tomato-live/.env docs/evidence/F03-location/streams.js "<label>"
```

It takes about 40 s and needs the packages volume that `freebox.js` creates.
