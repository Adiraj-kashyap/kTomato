# Measured results

Written by `node scripts/compare.js`. Do not edit. Latest run of each experiment, times in ms.

| Experiment | Option | p50 | p95 | Notes | Where | Commit | Date |
|---|---|---|---|---|---|---|---|
| [E01-location-write](E01-location-write/README.md) | redis | 0.752 | 1.216 | in use, faster | laptop, Docker | b9014b5 | 2026-12-27 |
| [E01-location-write](E01-location-write/README.md) | postgres | 3.146 | 4.431 |  | laptop, Docker | b9014b5 | 2026-12-27 |
| [E02-redis-pipeline](E02-redis-pipeline/README.md) | script_1_trip | 0.757 | 1.081 | in use, faster | laptop, Docker | f9a6dc6 | 2026-12-27 |
| [E02-redis-pipeline](E02-redis-pipeline/README.md) | read_then_pipeline_2_trips | 1.325 | 1.928 |  | laptop, Docker | f9a6dc6 | 2026-12-27 |
| [E02-redis-pipeline](E02-redis-pipeline/README.md) | one_by_one_6_trips | 3.637 | 4.77 |  | laptop, Docker | f9a6dc6 | 2026-12-27 |
| [E03-nearest-rider](E03-nearest-rider/README.md) | redis | 1.024 | 1.549 | in use, faster | laptop, Docker | 094f685+uncommitted | 2026-12-27 |
| [E03-nearest-rider](E03-nearest-rider/README.md) | postgres | 1.641 | 2.414 |  | laptop, Docker | 094f685+uncommitted | 2026-12-27 |
| [E04-live-updates](E04-live-updates/README.md) | sse | 15.342 | 17.587 | in use, faster | laptop, Docker | c92c381+uncommitted | 2026-12-27 |
| [E04-live-updates](E04-live-updates/README.md) | polling_2s | 827.468 | 1930.325 |  | laptop, Docker | c92c381+uncommitted | 2026-12-27 |
| [E05-token-cache](E05-token-cache/README.md) | verify_every_time | 1.034 | 2.068 | in use | laptop, 100 checks per call | 5b05af0+uncommitted | 2026-12-27 |
| [E05-token-cache](E05-token-cache/README.md) | cached | 0.013 | 0.022 | faster | laptop, 100 checks per call | 5b05af0+uncommitted | 2026-12-27 |
