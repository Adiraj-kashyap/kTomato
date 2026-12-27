# M01 Foundation and first live deploy

**Goal:** an almost empty app that is already live. Finding a hosting problem now costs ten minutes. At 23:00 it costs the submission.

**Read:** docs/CONTRACT.md (Errors, System), docs/DESIGN.md (Folders), docs/DEPLOY.md, docs/schema.sql
**Skills:** supabase-postgres-best-practices (pooling, connections)
**Patterns:** fail fast config, unit of work, dependency injection

## Build
- `src/config.js`: read env once, collect **all** problems, throw one error listing them. Export a frozen object.
- `src/lib/errors.js`: `class AppError(status, code, message, details)` and helpers.
- `src/db/pool.js`: Pool of 10, TLS in production, `on('error')` logs. `query(sql, params)` returns rows. `tx(fn)` as in PATTERNS.md, with one retry on 40001 and 40P01.
- `src/db/migrate.js`: run `docs/schema.sql` inside an advisory lock, so two instances booting together are safe. It only uses IF NOT EXISTS, so repeating is harmless. Later changes go in `src/db/migrations/NNN.sql`, recorded in a table.
- `src/redis.js`: three clients, for commands, subscriber and queue. The queue client needs `maxRetriesPerRequest: null`. Key names from DESIGN.md as functions.
- `src/app.js`: `buildApp(deps)` with
  - Ajv `{ removeAdditional: false, coerceTypes: false }`. Fastify's defaults would turn "x" into a number error only sometimes and silently drop fields.
  - A JSON parser that keeps the raw bytes on `req.rawBody` (M04 needs them): `addContentTypeParser('application/json', { parseAs: 'buffer' }, ...)`. Empty body becomes undefined. A parse failure becomes 400 INVALID_JSON.
  - `setErrorHandler` and `setNotFoundHandler` that always produce the envelope. Fastify validation errors become VALIDATION_ERROR with `details: [{ field, message }]`. Unknown errors log the stack and return INTERNAL.
  - swagger and swagger-ui at `/docs`, with a bearer scheme.
  - `/healthz` (with `commit`), `/readyz`. Redact `authorization` and `token` query values in logs.
- `src/server.js`: build, listen on 0.0.0.0, SIGTERM and SIGINT handling from DEPLOY.md.
- `test/helpers.js`: builds the app against the local database, for `app.inject`. Tests in `test/foundation.test.js`: envelope on 404, bad JSON and thrown error, and `tx` rolls back.
- `npm run seed` may be an empty script for now, but it must exist and exit 0.

## Then deploy
Commit, push, send the user the M01 human steps from DEPLOY.md, wait for PUBLIC_URL in `.env`, then run the gate. It tests the live address too.

## Watch for
- `npm run migrate` needs `docs/schema.sql` to be in the deployed repo. It is.
- The pre-commit hook blocks connection strings. If it stops you, it is right.
