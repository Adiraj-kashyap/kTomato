# F00: the app before the savings

`free.jsonl` has the first runs of `scripts/freebox.js`. See [FREE.md](../../FREE.md) for the method and the target.

| Container | orders | CPU per request | Result |
|---|---|---|---|
| 0.1 CPU | 91/150 | 2.17 ms | fails, 99% of the time throttled |
| 1 CPU | 75/75 | 2.04 ms | passes |
| 1 CPU, again | 75/75 | 1.998 ms | passes |

| Merged | CPU per request at 1 CPU | At 0.1 CPU |
|---|---|---|
| nothing, quiet laptop | 2.054, 2.071 ms | |
| poll | 1.621, 1.607 ms | |
| poll, location | 1.461, 1.423 ms | |
| all | 1.465, 1.471 ms | 129 of 150 orders, 1.53 ms, fails |
