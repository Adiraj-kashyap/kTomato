# M12 Docs, audit, release

**Goal:** 10 points for engineering, and nothing embarrassing left in the repo.

**Read:** docs/SCORECARD.md, docs/logs/*.md (only the sections "Decisions", "Known gaps", "AI usage"), docs/DESIGN.md

## 1. Cold audit
Act as a judge who has never seen this. Go through SCORECARD.md line by line, run the proof for each, and write pass or fail with evidence in `docs/audits/FINAL.md`. If you can start a sub-agent, let it do this pass, so the reviewer did not write the code. Fix failures by importance. Then `node kit/kit.mjs verify all`.

## 2. README.md
Sections with these words in the headings, because the release check looks for them: Setup, Test logins, Feature status, AI usage.
- Top: one paragraph, live link, /docs link, a one-line curl that works.
- Setup: from clone to running, tested in a fresh folder. Mention `.env.example`.
- Test logins table. How to use the test hook.
- Tracking: how to connect with curl and in a browser.
- Feature status: every M, G and bonus item as done, partial or not done. Be honest: they will test it.
- Load results: the two tables from M08, with date and plan.
- See the bonus features work.
- AI usage: which tools, for what, what the author decided and changed, and the kit in `kit/` and `docs/`. Collected from the logs. Do not play it down.

## 3. ARCHITECTURE.md
Mermaid diagram, "Data model", the life of an order, then headings for the three questions: how double assignment is prevented, what happens on accept after timeout, how location writes scale. Then "Trade-offs" from DECISIONS.md, including the rejected ideas, and what would change at ten times the load. Two to three pages.

## 4. Clean up
Delete unused files, exports and dependencies. `npm audit --omit=dev`. Check that `/docs` has an example body for every POST.

## 5. Submit
Write the 600-character "What you built, in 3 lines" for the user to put into their own words: what it does, how it is built, what is next. Count the characters. Then tell them: check the links in incognito, submit by 23:30, links lock.

Prose rules: short plain sentences, real numbers, no "seamless", "robust", "leverage" or "cutting-edge", no em dashes.
