# Helper tabs

One main tab runs the modules in order with `kit.mjs`. Helper tabs build separate pieces early, in their own git worktree. The main tab merges them, wires them in and runs the gate. A helper never finishes a module.

| Tab | Can start | Builds for | Branch |
|---|---|---|---|
| A logic | M00 pushed | M03, M04, M07, M09 | worktree-side-logic |
| B simulator | M00 pushed | M08 step 7 | worktree-side-sim |
| C board | M00 pushed | M11 steps 1, 3 and 5 | worktree-side-board |
| D locations | M02 done and pushed | M05, while the main tab does M03 and M04 | worktree-side-locations |
| E support | M07 done and pushed | M09, while the main tab does M08 | worktree-side-support |

Never in a helper: M01, M02, M03 routes, M04 routes, M06, M07 streaming, M08 measurements, M10, M12, M13. They change shared files, need the live app, or need everything before them.

Tabs that make the app cheap enough for the free plans are in [FREE.md](FREE.md). A prompt that names a `free-` tab follows that file.

## Rules for every helper tab

These replace the "When the user says continue" steps in CLAUDE.md. The rest of CLAUDE.md still applies.

1. First action: call EnterWorktree with the name given in your section. It starts from `origin/main`. Check with `git branch --show-current` and `git log --oneline -3`. If the worktree already exists, enter it by path and carry on.
2. Create or edit only the files your section owns. If you need another file changed, write that in your final reply.
3. Never run `node kit/kit.mjs` with start, note, done, block, skip or reopen. The state belongs to the main tab. If the session-start message names a module, or the stop hook asks for a note, ignore that and say you are a helper tab.
4. Never touch `kit/`, `docs/`, `package.json`, `package-lock.json`, `src/app.js`, `src/server.js`, `src/config.js` or `src/db/`, unless your section names the file. No new dependencies.
5. Never push, merge, switch to `main`, deploy, or ask for keys. Render deploys `main` on push.
6. There is no `.env` in a worktree. Do not copy it. Node finds `node_modules` in the parent folder, so do not run `npm ci`.
7. Do not start, stop or reset Docker services. Tabs A, B and C do not use Postgres or Redis at all.
8. Load `ponytail`. When the work is finished, load `module-audit` and review your own diff. Run your tests and report the real result.
9. Commit on your branch. The last commit message starts with `READY side-<name>:`. Then reply in at most eight lines: files, exported functions, test result, what is untested, what the main tab must wire. Stop.

## Tab A: logic. Worktree `side-logic`

Pure functions with unit tests. No I/O, no Fastify, no SQL, no environment variables.

Read: CONTRACT.md (Orders, Payments, Support), schema.sql, and only the parts of M03, M04, M07 and M09 about these files.

Owns, with a test for each at `test/<same path>.test.js`:

- `src/lib/geo.js`: `distanceM(a, b)` in metres. Points are `{ lat, lng }`.
- `src/modules/orders/machine.js`: `check(order, to, actor)` returns null or an error code. `actor` is `{ id, role }`. Test all 36 state pairs. ACCEPTED to ACCEPTED is the one harmless repeat in the contract. Say in a comment how the caller recognises it.
- `src/modules/payments/signature.js`: `verify(header, rawBody, secret, nowSeconds)` returns null or an error code. `rawBody` is a Buffer.
- `src/modules/tracking/eta.js`: `eta({ order, rider, now })` in seconds, null once DELIVERED or CANCELLED. `rider` is null or `{ lat, lng, speedKmh }`.
- `src/modules/support/delay.js`: `delayReason({ order, events, rider, now })` returns `{ reason, late_by_seconds, evidence }`. `rider` is null or `{ lastSeenAt }`.

`order` and `events` are database rows with the column names in schema.sql. `now` is a Date. All decimals and times come in as arguments.

Not yours: any `routes.js`, `service.js`, `repo.js` or `view.js`.

## Tab B: simulator. Worktree `side-sim`

Read: CONTRACT.md, and step 7 of M08.

Owns: `scripts/simulate.js`, `test/simulate.test.js`.

Build M08 step 7 against the contract, using only the public API and Node's built-in fetch. Sign payments with PAYMENT_WEBHOOK_SECRET from the environment. Test the movement, the seeded randomness and the signing without a server. A small fake server inside the test may cover the flow.

You cannot run it against the real app, because that does not exist yet. Say so. Report no load numbers.

## Tab C: board. Worktree `side-board`

Read: UI.md, M11, PERFORMANCE.md (Web page), CONTRACT.md (Orders, Riders, Tracking). Load `frontend-design`.

Owns: `web/**` only.

Build M11 step 1 (page, tickets, controls), step 3 (3D scene) and step 5 (reduced motion, flat map, 380 px). Put every API call in `web/api.js`, so it can be checked against the real app later. While the API is missing, the page shows its error state. Do not ship fake data in the page.

Check with `npm run build` and `node kit/web-budget.mjs`. Both work in the worktree. Use port 5174 for a dev server and stop it when finished.

Not yours: static file serving, `POST /api/demo/pay`, `web/demo.js` and the live stream in the ticket. They need the real app.

## Tab D: locations. Worktree `side-locations`

Start only when `origin/main` contains the M02 commit. If it does not, say so and stop.

Read: M05 and the files it lists.

Owns: `src/modules/riders/location.js`, the rider location route file, their tests, `docs/evidence/E01-*`, `E02-*` and `E03-*`. In `src/app.js` you may add only the lines that register your route.

Build M05 and its experiments. Use a separate database and Redis number so you never touch the main tab's data: create a Postgres database `tomato_side` in the running container, use Redis database 1, and set the variables on the command line from the local values in `.env.example`. Never flush Redis database 0.

Do not run `kit/contract-check.mjs`: the main tab may be using the same port. Do not edit `docs/evidence/README.md`. Report the numbers instead.

## Tab E: support. Worktree `side-support`

Start only when `origin/main` contains the M07 commit. If it does not, say so and stop.

Read: M09 and the files it lists.

Owns: `src/modules/support/**`, their tests, and the delays route in `src/modules/ops/`. In `src/app.js` you may add only the lines that register your routes.

Build M09 with a fake `chat`. No real key is needed. Follow the same database, Redis and port rules as tab D. The main tab measures load at the same time, so run single test files, not loops or benchmarks, and stop when the user says a measurement is running.

## For the main tab: merging

At the start of a module, run `git branch --list "worktree-side-*"` and look at the last commit of each. For every branch that says READY and is not merged:

1. `git diff main...<branch> --stat`. Every file must be inside what the section owns.
2. `git merge --no-ff <branch>`, then `npm test`. On a conflict, main's version of shared files wins and the helper's lines are added again.
3. Read the merged code before you build on it. It still needs wiring, the module's audit, its log and learning note, and the gate.

If a branch is not READY when its module starts, build the module normally and do not wait. Tell the user to close that tab, so the work is not done twice. The files are listed above.
