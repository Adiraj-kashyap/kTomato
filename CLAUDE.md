# Tomato Live

Backend that assigns ready food orders to the nearest rider and streams the delivery live. It is a hiring challenge due 27 Dec 2026, 23:59 IST. Automated tests hit the API, so behaviour beats appearance.

## When the user says "continue" (or names a module)

1. The session-start message already shows the current module. If it is missing, run `node kit/kit.mjs next`.
2. Read that module's file, then only the files it lists under "Read". Do not explore the whole repo and do not read other modules.
3. `node kit/kit.mjs start Mxx`. If it is RESUME, read its log first and carry on from the hand-off note.
4. Load the `ponytail` skill and the skills the module lists, then build. Work without asking questions, except when a "Human step" needs an account, a key or a payment. Then ask once, listing everything needed.
5. Load the `module-audit` skill and do the audit on your own diff. Fix what it finds.
6. Fill `docs/logs/Mxx.md` and `docs/learn/Mxx.md` (templates in their README files). If the module added or replaced a tech choice, add a row to the change history in `docs/evidence/README.md`, and run the experiments listed there for this module.
7. `node kit/kit.mjs done`. It runs the gate. If it fails, fix the cause and run it again. M01, M08 and M12 test the live app, so commit and push before running it.
8. Commit as `Mxx: <what it does>` and push. Render deploys on push.
9. Reply in at most six lines: what works now, the proof, anything the user must do, and "Open a new tab and type continue". Then stop. One module per tab.

If the context is getting long before you finish: `node kit/kit.mjs note "<what works, what is left, exact next step>"`, commit, tell the user to continue in a new tab, stop.

If stuck on the same failure three times: load `systematic-debugging`. If still stuck, `node kit/kit.mjs block "<cause and what was tried>"` and stop.

## Helper tabs

If the user's prompt says this is a helper tab, follow `docs/PARALLEL.md` (or `docs/FREE.md` for a `free-` tab) and not the steps above. In the main tab, before step 3, merge finished helper branches as described at the end of that file.

## Rules that never bend

- `docs/CONTRACT.md` is law. Paths, field names and status codes are tested.
- Postgres decides who owns an order. Redis is a fast copy that may vanish at any second.
- Lock order in every transaction: orders, offers, riders. Transactions contain SQL only: no Redis, no HTTP, no queue calls.
- Nothing dispatches inside an HTTP request. A request commits, enqueues, returns.
- Never edit `kit/`. Those are the judges' stand-in. If a check looks wrong, block the module and say why.
- Never weaken, skip or special-case a test to make it pass, and never write code that detects the checker.
- Never report something as working unless you ran it in this tab.
- Never print or commit secrets. You cannot read `.env`; `node kit/doctor.mjs` tells you what is missing.

## Code style

- Plain JavaScript, ES modules, Node 22. No TypeScript: the author must explain every line in an interview.
- `ponytail` applies: smallest code that fully solves it, no new dependency without a line in `docs/DECISIONS.md`.
- Patterns come from `docs/PATTERNS.md`, only where the module says so. A pattern with one caller and no test benefit is noise.
- Each feature folder is `routes.js` (HTTP), `service.js` (rules), `repo.js` (SQL). Routes never contain SQL.
- Functions under 40 lines. Comments explain why, never what.
- Prose in README and docs: short plain sentences, no marketing words, no em dashes, no claims without a measured number.

## Map

| Need | File |
|---|---|
| What the judges ask and where it is proven | docs/SCORECARD.md |
| Endpoints, bodies, codes | docs/CONTRACT.md |
| How the parts fit | docs/DESIGN.md |
| Tables, and the dispatch transactions | docs/schema.sql, docs/dispatch.sql |
| LLD and HLD patterns | docs/PATTERNS.md |
| Speed budgets | docs/PERFORMANCE.md |
| Hosting | docs/DEPLOY.md |
| Choices already made | docs/DECISIONS.md |
| Measured comparisons and change history | docs/evidence/README.md |
| Work that can run in other tabs | docs/PARALLEL.md |
| Free plan limits and the experiment tabs | docs/FREE.md |
| Progress | docs/STATUS.md |
