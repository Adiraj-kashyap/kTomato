---
name: module-audit
description: Self-review for a finished Tomato Live module. Use before running "node kit/kit.mjs done", or when asked to audit a module.
---

# Module audit

You wrote this code, so you will want to believe it. Read the diff as the person who gets paged when it breaks.

1. `git diff HEAD --stat`, then read the full diff once, top to bottom.
2. Answer each question with a file and line, or "does not apply" and why. "Looks fine" is not an answer.

**Behaviour**
- Does every acceptance point in the module file have a test or a contract check that would fail without this code? Prove one: break the key line, watch the test fail, put it back.
- What happens when this runs twice at the same instant? When it runs twice in a row?
- What happens if the process dies between any two awaits?
- Is every id in a URL checked against the caller, not only the caller's role?

**Data**
- Do all transactions lock orders, then offers, then riders? Is there any Redis, HTTP or queue call inside one?
- Does every path that ends an offer or an order lower `riders.load` exactly once?
- Are times compared by Postgres, not by Node?

**Speed**
- Count the round trips of each new route and write the number down.
- Does each new query use an index? Run EXPLAIN on any that touches orders or offers.

**Failure**
- Redis down, Postgres down, third party slow: does the caller get a clean error, and does the process survive?
- Can any error leak SQL, a stack or a token?
- Does every promise that is not awaited have a catch?

**Size**
- What could be deleted? Unused exports, one-caller wrappers, options nobody sets, comments that repeat the code.
- Can the author explain each file in two sentences? If not, simplify it.

3. Fix what you found. Add a test for each real bug.
4. Under `## Audit` in the module log, write a checked list: what you checked, what you found, what you changed. Finding nothing is allowed only if you say what you tried to break.
