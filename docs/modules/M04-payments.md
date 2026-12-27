# M04 Payment webhook

**Goal:** 10 points. Forged, tampered, stale and repeated events have no effect.

**Read:** docs/CONTRACT.md (Payments), docs/schema.sql (payment_events), docs/DECISIONS.md D4, docs/logs/M03.md
**Patterns:** adapter, idempotent receiver

## Build
- `payments/signature.js`, pure: `verify(header, rawBody, secret, nowSeconds)`.
  - Parse `t` and `v1` strictly: digits only, exactly 64 hex characters. Anything else fails.
  - HMAC over the bytes `t + "." + rawBody`. Use `req.rawBody`, never `JSON.stringify(req.body)`: re-serialising changes bytes.
  - Compare equal-length Buffers with `timingSafeEqual`. Check length first, it throws otherwise.
  - Signature first, then the 300 s window, both directions.
- `payments/service.js`, in one `tx`: lock the order, insert into payment_events with ON CONFLICT DO NOTHING, and stop as a duplicate if nothing was inserted. Then, by order status:
  - PLACED: PAID and ACCEPTED, plus events.
  - Already paid: outcome ALREADY_PAID, no change.
  - CANCELLED: outcome REFUND_DUE.
- The amount must equal the total in paise: `Math.round(amount * 100)`. A mismatch is 422 and **is not recorded**, so the corrected event can still arrive with the same id.
- `payments/provider.js`: the mock provider. A function that signs and posts an event, used by the simulator and the demo.

## Acceptance
- Rejected events change nothing: same status, no payment row, no order event.
- The same event 10 times in parallel applies once.
- A repeat after READY does not move the order back.

## Tests
Unit tests for `verify` with a vector computed by hand in the test, not by the function under test.
