# F00: the app before the savings

`free.jsonl` has the first runs of `scripts/freebox.js`. See [FREE.md](../../FREE.md) for the method and the target.

| Container | orders | CPU per request | Result |
|---|---|---|---|
| 0.1 CPU | 91/150 | 2.17 ms | fails, 99% of the time throttled |
| 1 CPU | 75/75 | 2.04 ms | passes |
| 1 CPU, again | 75/75 | 1.998 ms | passes |
