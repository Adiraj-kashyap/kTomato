# F04: the process, the logs, the bytes

Question: what can the Node process, its logging and its start save on Render Free? See [FREE.md](../../FREE.md) for the method.

**Answer:** no change to the CPU per request passed the rule. The start needs about 40% less CPU with another start command. Two thirds of the outgoing bytes are SQL, not answers.

## CPU per request

`freebox.js`, 1 CPU, 75 orders in 30 s. All runs passed. Every run is in `free.jsonl`.

The laptop got faster during the evening: unchanged code needed 1.867 ms at 19:13, 1.365 at 19:47 and 1.247 at 19:51 IST. So a run counts only next to a baseline from the same minutes.

| Idea | Baselines, ms | With the idea, ms | Kept | Why |
|---|---|---|---|---|
| Log only slow or failed requests, no logger per request | 1.365, 1.247 | 1.190, 1.238 | no | Faster than both baselines in both runs, but by 0.7% in the worst pair. The rule asks for 5%. An early run (1.553 against 1.867) looked better, but one pair proves nothing |
| `LOG_LEVEL=warn`, which means no request log | 1.365, 1.247 | 1.267 | no | One run, slower than the second baseline |
| [`--max-semi-space-size=16`](https://nearform.com/digital-community/optimising-node-js-applications-the-impact-of-max-semi-space-size-on-garbage-collection-efficiency) | 1.365, 1.247 | 1.263 | no | One run, slower than the second baseline, and 73 MB of memory, not 47 |
| `--single-threaded` | 1.867 | 1.912 | no | One run, no gain |
| `--always-sparkplug` | none from the same time | 1.541 | no | Not decided. One run without a baseline beside it |

Not measured: `--maglev`, `--single-threaded-gc`, `--max-lazy`, `--no-flush-bytecode`, a larger minimum semi-space, uWebSockets.js, smaller headers.

A profile of the unchanged app under this load (it includes the start) shows where the time goes: `writev` 10.5%, token check 10.4%, garbage collection 4.5%, all request logging 2.4%. The last number is the most that quieter logs can save on the main thread, which fits the small result above.

## Start

`startup.js` counts CPU from the start of the process until `/healthz` answers. Compare only inside one run. Median of three alternating rounds, `startup.jsonl`, third line:

| Start | CPU, ms |
|---|---|
| `npm run migrate && npm run seed && npm start`, as on Render now | 2460 |
| `node src/db/migrate.js && node src/db/seed.js && node src/server.js` | 1441 |
| the same with a filled compile cache | 1317 |
| server alone | 1209 |
| server alone, compile cache | 1008 |
| server alone, no `/docs` at all | 1151 |

- **Plain `node`: use it.** Every round was better, also in the first line of the file (4455 against 2788). At 0.1 CPU, 1019 ms of work is about 10 s of waiting. That is arithmetic, not a run at 0.1 CPU.
- **Compile cache: no.** The rounds of the full start overlap, it needs a build step, and Render's docs do not say whether files from the build survive a restart.
- **Docs only when opened: no.** Without the docs at all, the rounds still overlap. Loading them later would also move the work to the first visitor, in the middle of live traffic.

Setting for Render, start command:

```
node src/db/migrate.js && node src/db/seed.js && node src/server.js
```

The clean shutdown still works: in a test container, SIGTERM reached `node` behind such a command.

## Keep-alive

Fastify closes an idle connection after 72 s. [Render's guide](https://render.com/tutorials/when-deploys-go-wrong/runtime-errors) says its proxy keeps one for up to 75 s and recommends 120 s. In the gap, the proxy can send a request into a closed connection, which gives a 502. Now 120 s. This is for safety and not speed. We have not seen such a 502 ourselves.

## Bandwidth

`bytes.js` counts what leaves the app, without TLS and TCP headers. [Render bills](https://render.com/docs/outbound-bandwidth) traffic that a service starts over the public internet too. Supabase is outside Render, so SQL counts. Redis is on the private network and is free.

| Use | Answers | SQL | How many fit in 5 GB |
|---|---|---|---|
| Judges' load, 150 orders in 60 s | 2.75 MB | 5.16 MB | about 630 runs |
| One hour, idle | 0 | 0.16 MB | 0.11 GB in 30 days |
| One health check | 196 bytes | 0 | one hour at every 5 minutes is 2.4 KB |
| One first visit to `/docs` | 2.16 MB | 0 | about 2300 visits |

The app does not compress `/docs`. A [Render employee](https://community.render.com/t/disable-brotli-compression/535) wrote that their proxy compresses by default. If that is so, visitors get less than 2.16 MB. Not checked on the live server.

The largest saving left is the SQL text. Every query sends its full text again. A named prepared statement sends it once per connection. That belongs to the poll and write tabs.

## Not done

No closing run at 0.1 CPU. Nothing that changes the CPU per request was kept, so F00 still describes that case.

## What would change our mind

A quiet machine where two baselines differ by 2%, as FREE.md expects. Then the logging idea deserves another four runs, because it was ahead every time.
