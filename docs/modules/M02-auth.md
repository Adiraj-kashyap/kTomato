# M02 Auth, roles, eval actors

**Goal:** four roles with JWT, and the test hook the judges use for everything.

**Read:** docs/CONTRACT.md (Auth, Test hook, Errors), docs/DECISIONS.md D6, docs/logs/M01.md
**Patterns:** repository

## Build
- `modules/auth/`: register, login, passwords with `crypto.scrypt` (async, random salt, `timingSafeEqual`). Unknown email still runs a scrypt, so timing does not reveal which emails exist.
- `authenticate` and `requireRole(...roles)` as Fastify preHandlers. Admin passes every role check. `requireSelf(param)` for `/riders/:id/*`.
- Verify with HS256 only. Put the algorithm list in the verify options.
- `modules/eval/`: insert all actors in one statement per table from a JSON array (`json_to_recordset`), then one Redis pipeline for all rider positions. 500 riders must take one round trip each, not 500.
- Each call is one `eval_batch` uuid, stored on users, never returned.
- `src/db/seed.js`: the four demo logins and one restaurant with six menu items. Safe to run repeatedly.

## Acceptance
- Exact response shape from the brief. No extra wrapper, no missing `capacity`.
- 401 for no token, garbage and a changed signature. 403 for the wrong role and for another rider's id.
- With EVAL_ENABLED unset the hook is a plain 404.

## Tests
Role matrix as a table-driven test. Seed twice, then count users.

## Watch for
- The rider positions here must use the same function M05 will use for pings. Put `recordLocation(riders[])` in `modules/riders/location.js` now, minimal, and let M05 extend it.
- Do not rate limit this route or login by IP. Judges share one.
