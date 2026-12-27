# E02: round trips per ping

**Question:** how much does each round trip to Redis cost?

A ping must read the previous one, to work out the speed and to refuse a ping that arrives late. A plain pipeline cannot act on what it reads, so there are three ways.

**Options:**
- `script_1_trip`: a Lua script inside a pipeline. The app runs this.
- `read_then_pipeline_2_trips`: read, decide in Node, then one pipeline.
- `one_by_one_6_trips`: the same commands, each awaited.

**Result** (27 Dec 2026, laptop, Docker, ms):

| Option | p50 | p95 |
|---|---|---|
| script_1_trip (in use) | 0.757 | 1.081 |
| read_then_pipeline_2_trips | 1.325 | 1.928 |
| one_by_one_6_trips | 3.637 | 4.77 |

The script had the lowest p95 in all 5 rounds.

**Why the script:** it is the fastest, and Redis runs it as one step. With two trips, two pings of one rider can overwrite each other in between.

**The cost:** about 25 lines of Lua in a JavaScript project.

**What would change our mind:** a Redis host that does not allow scripts. The two trip version is the fallback.

**Not measured:** a script that takes longer. Redis runs nothing else while a script runs, so it must stay short.
