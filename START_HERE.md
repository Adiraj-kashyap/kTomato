# Start here (for you, not the AI)

## Before anything else: two things about the rules

The submit page asks you to tick "I built this myself and understand every line", and it also asks for an **AI usage log** in the README. So AI help is expected, but hiding it is not. Open the FAQ item "Can I use AI tools? Can I work in a team?" on the submit page and read it before you start, because its text was not in the brief you pasted. This kit keeps the usage log for you.

The interview starts from your code. After each module, spend five minutes with `docs/learn/Mxx.md` and the files it names. That is what makes the tick box true.

## Set up once

1. Unzip. You get one folder, `tomato-live`. Turn on hidden files: `.claude` must be there.
2. Install Node 22.13+, Git, Docker Desktop and Claude Code.
3. Create an **empty public** GitHub repo called `tomato-live` (no README). It must be new, made after 21 Dec.
4. Open a terminal in the folder:

```
git init -b main
git remote add origin https://github.com/<you>/tomato-live.git
npm ci
docker compose up -d
claude
```

5. Accept the "trust this folder" question. It is what lets the hooks run.
6. Type `continue`.

## Every tab after that

Open a new tab in the same folder, run `claude`, type `continue`. It knows the module, reads three or four files, builds, tests, audits itself, writes the log, commits and stops. Then close the tab.

| You type | What happens |
|---|---|
| `continue` | next module, or resumes a half-finished one |
| `work on M09` | that module, if its dependencies are done |
| `reopen M06: offers go to offline riders` | goes back into a finished module |
| `status` | progress table |
| `verify all` | re-runs every gate to catch regressions |

Run **one tab at a time**. Two tabs editing the same folder overwrite each other, and the kit refuses to start a second module.

If it asks permission too often, press Shift+Tab to change the permission mode. Use the strongest model you have for M06. The others are fine on a cheaper one.

## Things only you can do

| When | What |
|---|---|
| M00 | Create accounts at Render and Supabase, put the values in `.env` |
| M01 | Click through the Render deploy (docs/DEPLOY.md has every field) |
| M01 | UptimeRobot monitor on `/healthz`, every 5 minutes |
| M08 | If the live load test fails on the free plan, move Render to Starter |
| M09 | OpenRouter key |
| M12 | Paste the links into the submit form. Links lock once you submit |

## The clock

Cut-offs are in `docs/STATUS.md` once you start. Submit by **23:30**, not 23:59.

If you fall behind, drop work in this order: M11 (the 3D board scores zero points on the checklist), then the surge and batching parts of M10. Never drop M08: it protects the 20-point dispatch score.

## Folder structure

```
tomato-live/
  START_HERE.md          this file
  CLAUDE.md              rules and the "continue" protocol, loaded in every tab
  AGENTS.md              same, for other AI tools
  .claude/
    settings.json        permissions and hooks
    skills/              7 skills, only the descriptions load until one is needed
  kit/                   the autopilot and the tests. The AI may run it but not edit it
    kit.mjs              next, start, note, done, verify, skip, block, reopen
    plan.json            modules, order, cut-offs, gates
    contract-check.mjs   53 black-box API checks
    judge-sim.mjs        100 riders, 300 orders, 2 minutes
  docs/
    CONTRACT.md DESIGN.md PATTERNS.md PERFORMANCE.md DEPLOY.md UI.md DECISIONS.md SCORECARD.md SKILLS.md
    schema.sql dispatch.sql
    modules/M00..M13     one instruction file per tab
    logs/                what each tab did, and the hand-off to the next
    audits/              gate output, written by the kit
    learn/               short notes for your interview
  package.json           pinned versions, tested together
  docker-compose.yml     local Postgres and Redis
  src/ test/ scripts/ web/     created by the AI as it goes
```
