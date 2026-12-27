# Measured results

Written by `node scripts/compare.js`. Do not edit. Latest run of each experiment, times in ms.

| Experiment | Option | p50 | p95 | Notes | Where | Commit | Date |
|---|---|---|---|---|---|---|---|
| [E01-location-write](E01-location-write/README.md) | redis | 0.752 | 1.216 | in use, faster | laptop, Docker | b9014b5 | 2026-12-27 |
| [E01-location-write](E01-location-write/README.md) | postgres | 3.146 | 4.431 |  | laptop, Docker | b9014b5 | 2026-12-27 |
| [E02-redis-pipeline](E02-redis-pipeline/README.md) | script_1_trip | 0.757 | 1.081 | in use, faster | laptop, Docker | f9a6dc6 | 2026-12-27 |
| [E02-redis-pipeline](E02-redis-pipeline/README.md) | read_then_pipeline_2_trips | 1.325 | 1.928 |  | laptop, Docker | f9a6dc6 | 2026-12-27 |
| [E02-redis-pipeline](E02-redis-pipeline/README.md) | one_by_one_6_trips | 3.637 | 4.77 |  | laptop, Docker | f9a6dc6 | 2026-12-27 |
| [E03-nearest-rider](E03-nearest-rider/README.md) | redis | 1.744 | 2.494 | in use | laptop, Docker | 5899933 | 2026-12-27 |
| [E03-nearest-rider](E03-nearest-rider/README.md) | postgres | 1.608 | 2.221 |  | laptop, Docker | 5899933 | 2026-12-27 |
| E03-nearest-rider | no clear winner: the rounds disagree | | | | | | |
