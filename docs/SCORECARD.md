# Scorecard: every line of the brief, who builds it, what proves it

"Check" means a test in `kit/contract-check.mjs` with that module's tag.

| Points | Brief | Module | Proof |
|---|---|---|---|
| 10 | M1 roles customer, restaurant, rider, admin with JWT | M02 | check M02 |
| | Input validation, one error format | M01, M02 | check M01, M02, M03 |
| | OpenAPI at /docs | M01, every module adds schemas | check M01 |
| 15 | M2 only legal transitions, cancellation rules | M03 | check M03 |
| | Idempotent creation | M03 | 25 parallel requests, one order |
| 10 | M3 efficient location writes (Redis GEO) | M05 | 500 ping check, sim ping p95 |
| | Nearest-rider query | M05, M06 | nearest check |
| | Silent for 60 s goes offline | M05, M06 | slow check M06 |
| 20 | M4 offer nearest in radius, 30 s, then next rider | M06 | slow check M06 |
| | Never two riders, never over capacity | M06, M08 | 20 parallel accepts, judge-sim |
| | Judges' run: 100 riders, 300 orders, 2 minutes | M08 | judge-sim, local and live |
| 15 | M5 customer sees rider, status, ETA live | M07 | check M07 |
| 10 | M6 forged and replayed webhooks rejected | M04 | check M04 |
| | Order accepted only after payment | M03, M04 | check M03, M04 |
| 10 | M7 answers from real data through tool calls | M09 | check M09 |
| | Delay reasons classified for ops | M09 | check M09 |
| 10 | Tests, deployment, docs | M01, M12 | release-check |
| +30 | Any bonus feature, working live | M10 | check M10 on the live URL |
| 0 | G1 race tests | M06, M08 | npm test |
| 0 | G2 simulator, 200 orders and 100 moving riders | M08 | npm run simulate |
| 0 | Frontend | M11 | web-budget |

## Submission rules

- Repo public, created after the brief unlocked. No secrets in files or history.
- Live link works in an incognito window, without you, until 31 January 2027.
- README.md: setup, .env.example, test logins, feature status, AI usage log.
- ARCHITECTURE.md: diagram, data model, trade-offs.
- Endpoints and test hooks named exactly as in the brief.
- "What you built" box: at most 600 characters.

## The three questions they said they will ask

1. How do you prevent double assignment?
2. What happens when a rider accepts after the timeout?
3. How do location writes scale?
