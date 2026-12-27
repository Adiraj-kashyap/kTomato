# M03 Orders, state machine, idempotency

**Goal:** 15 points. No duplicate orders, no illegal move, ever.

**Read:** docs/CONTRACT.md (Orders, Order JSON), docs/schema.sql (orders, order_events), docs/DECISIONS.md D4, docs/logs/M02.md
**Patterns:** state machine, repository, idempotent receiver, event log

## Build
- `orders/machine.js`: pure, no imports. A frozen table: `{ from, to, roles, guard }`. `check(order, to, actor)` returns null or an error code. Unit-test every one of the 36 pairs of states against the table in CONTRACT.md.
- `orders/repo.js`, `orders/service.js`, `orders/routes.js`, and `orders/view.js`, the only place that turns a row into Order JSON.
- **Create:** normalise aliases first, then hash the normalised body with SHA-256 over sorted keys. `INSERT ... ON CONFLICT (customer_id, idempotency_key) DO NOTHING RETURNING *`. No row back means it exists: select it, compare hashes, return the same order or 409. The unique constraint does the work. Do not select first.
- Prices follow the contract's rules. Compute the total in paise with integers.
- **Transition:** in one `tx`: lock the order with FOR UPDATE, run `check`, update status and its timestamp column, insert an order_event. After commit call `onStatusChanged(order)`, an empty hook for now. M06 and M07 fill it.
- Cancelling a READY order must also withdraw the offer. Write `releaseOffer(client, orderId)` now as in dispatch.sql D, even though no offers exist yet.
- `eta_seconds`: before M07, return a simple constant-speed estimate from `lib/geo.js`.

## Acceptance
- 25 parallel creates with one key give one order.
- Two parallel conflicting transitions (READY and CANCELLED): one wins, the other gets 409, and events show one change.
- Unpaid orders cannot leave PLACED except to CANCELLED. The database constraint agrees.

## Watch for
- Fastify validates before your handler, so aliases must be accepted by the schema or normalised in `preValidation`. Use `preValidation`, and document the canonical form in OpenAPI with an example.
- A failed insert inside a transaction aborts it. ON CONFLICT avoids that.
