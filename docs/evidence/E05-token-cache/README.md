# E05: remember verified tokens?

**Question:** riders poll their offers every second with the same token. Is it worth keeping the result of the check?

**Options:** `verify_every_time` checks the signature on each request, as the app does. `cached` keeps up to 1,000 verified tokens in a Map until they expire.

**Result** (27 Dec 2026, laptop, ms for 100 checks):

| Option | p50 | p95 |
|---|---|---|
| verify_every_time (in use) | 1.034 | 2.068 |
| cached | 0.013 | 0.022 |

The cache had the lowest p95 in all 5 rounds.

**Correction, same day:** this test runs the check in a tight loop, which makes it look about ten times cheaper than it is. In a real server at the judges' rate, a token check adds 0.14 ms of CPU per request (0.626 against 0.488 ms, see FREE.md). At 130 requests a second that is 18 ms of the 100 ms per second that Render Free allows.

**Decision:** open again. The `free-poll` tab tests a cache in the running server.

**Lesson:** a small benchmark ranks options. It does not say what they cost in the app.

**Not measured:** the CPU of the live server, which is slower than this laptop.
