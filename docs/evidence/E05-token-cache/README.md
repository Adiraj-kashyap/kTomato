# E05: remember verified tokens?

**Question:** riders poll their offers every second with the same token. Is it worth keeping the result of the check?

**Options:** `verify_every_time` checks the signature on each request, as the app does. `cached` keeps up to 1,000 verified tokens in a Map until they expire.

**Result** (27 Dec 2026, laptop, ms for 100 checks):

| Option | p50 | p95 |
|---|---|---|
| verify_every_time (in use) | 1.034 | 2.068 |
| cached | 0.013 | 0.022 |

The cache had the lowest p95 in all 5 rounds.

**Why we still verify every time:** the cache wins, but one check costs about 0.01 ms. The judges' load is about 120 requests a second, so a cache would save about 1 ms of work per second. That does not pay for a second place that decides who is logged in.

**What would change our mind:** thousands of requests a second per process, or a signature that is slower to check, such as RS256.

**Not measured:** the CPU of the live server, which is slower than this laptop.
