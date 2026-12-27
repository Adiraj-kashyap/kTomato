# API contract

Items marked **brief** are fixed by the judges. The rest was undefined in the brief and is decided here. Because the judges' exact request bodies are unknown, routes accept the listed aliases as well as the canonical field.

JSON everywhere. Auth: `Authorization: Bearer <JWT>`. Token payload: `{ sub, role }`, HS256, 7 day expiry.

## Errors, one shape for every failure

```json
{ "error": { "code": "ILLEGAL_TRANSITION", "message": "READY cannot go to DELIVERED", "details": [], "request_id": "req-1a" } }
```

| Status | When | Codes |
|---|---|---|
| 400 | malformed JSON, failed validation, missing key | INVALID_JSON, VALIDATION_ERROR, IDEMPOTENCY_KEY_REQUIRED |
| 401 | no token, bad token, bad login, bad or stale webhook signature | UNAUTHENTICATED, BAD_CREDENTIALS, BAD_SIGNATURE, STALE_SIGNATURE |
| 403 | wrong role, or someone else's resource | FORBIDDEN |
| 404 | does not exist | NOT_FOUND, ORDER_NOT_FOUND, OFFER_NOT_FOUND, RESTAURANT_NOT_FOUND |
| 409 | the state does not allow it | ILLEGAL_TRANSITION, PAYMENT_REQUIRED, NO_RIDER, OFFER_EXPIRED, OFFER_NOT_OPEN, IDEMPOTENCY_KEY_REUSED, EVENT_ID_REUSED, EMAIL_TAKEN |
| 422 | valid shape, wrong meaning | AMOUNT_MISMATCH |
| 429 | rate limited per user and minute, with `Retry-After`: support 20, new orders 300, locations 120, all other calls together 600 | RATE_LIMITED |
| 500 | our bug. Generic message, details only in logs | INTERNAL |

## Order JSON

`id`, `status` and `total` are **brief**.

```json
{ "id": "uuid", "status": "READY", "total": 240, "payment_status": "PAID",
  "customer_id": "uuid", "restaurant_id": "uuid", "rider_id": "uuid or null",
  "items": [{ "name": "Paneer roll", "qty": 2, "price": 120 }],
  "pickup": { "lat": 12.97, "lng": 80.22 }, "drop": { "lat": 12.99, "lng": 80.24 },
  "rider": { "id": "uuid", "lat": 12.98, "lng": 80.23, "updated_at": "ISO", "online": true },
  "eta_seconds": 840, "eta_at": "ISO", "created_at": "ISO",
  "timeline": [{ "type": "STATUS", "status": "PLACED", "at": "ISO" }] }
```

`total` and `price` are rupees. The database stores paise. `rider` is null until assigned. `eta_*` is null once DELIVERED or CANCELLED.

## Endpoints

### System
- `GET /healthz` 200 `{ "ok": true, "commit": "<RENDER_GIT_COMMIT or null>" }`. Touches nothing. The live checks use `commit` to wait for a deploy.
- `GET /readyz` checks Postgres and Redis. 503 if either fails.
- `GET /docs` UI and `GET /docs/json` OpenAPI. **brief**

### Auth
- `POST /api/auth/register` `{ email, password (8+), name, role: customer|restaurant|rider, lat?, lng? }` 201 `{ token, user }`. Nobody can register as admin.
- `POST /api/auth/login` `{ email, password }` 200 `{ token, user }`.
- Seeded logins, password `Tomato@123`: admin@tomato.live, customer@tomato.live, restaurant@tomato.live, rider@tomato.live.

### Test hook **brief**
`POST /api/eval/actors`, no auth, only when `EVAL_ENABLED=true`, else 404.
Body `{ riders, restaurants, customers, near: { lat, lng }, rider_capacity: 2 }`. Missing counts are 0. Each count 0 to 500.
200 `{ riders: [{ id, token, capacity }], restaurants: [{ id, token }], customers: [{ id, token }] }`.
Everyone is placed at random within 1 km of `near`. Riders start online, as if they had just pinged.

`POST /api/demo/pay` `{ order_id }`, customer only, exists only while `EVAL_ENABLED=true`. Pays the caller's own test-hook order through the real webhook, for the board, because a browser must not hold the secret. 200 `{ received, duplicate }`. An order that is not from the test hook is 403.

### Orders
`POST /api/orders` **brief**, customer only, header `Idempotency-Key` (1 to 200 characters).
```json
{ "restaurant_id": "uuid", "items": [{ "name": "Dosa", "qty": 2, "price": 120 }], "drop": { "lat": 12.99, "lng": 80.24 } }
```
- Aliases: `restaurantId`; item `quantity`; item `menu_item_id` or `item_id` instead of name; `delivery_location`, `delivery`, `dropoff`, `location` for `drop`.
- Price: a menu item always uses the menu's price. A free-text item with a price is accepted only for restaurants made by the test hook. For real restaurants it is a 400, because a client must not choose its own price. A name that is exactly on the menu, sent without a price, counts as that menu item. A test-hook item with no price costs 100.
- `drop` missing: use the customer's own location, else the restaurant's.
- 201 with the order. The same key with the same body returns the same order, 201, with header `Idempotency-Replayed: true`. The same key with another body is 409. Keys are per customer.

`GET /api/orders/:id` **brief**: the customer, the restaurant, the assigned rider or an admin.
`GET /api/orders` 200 `{ "orders": [Order JSON] }`: the caller's own orders, newest first, `limit` 1 to 50, default 20.

`POST /api/orders/:id/status` **brief** `{ "status": "READY", "reason"?: "" }` returns the order.

| From | To | Who | Condition |
|---|---|---|---|
| PLACED | ACCEPTED | restaurant | paid |
| ACCEPTED | READY | restaurant | |
| READY | PICKED_UP | assigned rider | `rider_id` is set |
| PICKED_UP | DELIVERED | assigned rider | |
| PLACED, ACCEPTED | CANCELLED | customer, restaurant | |
| READY | CANCELLED | restaurant | withdraws the offer or assignment |

Admin may make any legal transition. Everything else is 409, also a customer who cancels too late (READY). A role that can never make the move gets 403. One exception: ACCEPTED sent to an order that is already ACCEPTED returns 200 and does nothing, because payment accepts the order automatically (DECISIONS.md, D4). Cancelling a paid order sets `payment_status` to REFUND_DUE.

### Payments **brief**
`POST /api/payments/webhook`. `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`.
Body: `{ "id": "evt_1", "type": "payment.succeeded", "data": { "order_id": "uuid", "amount": 240 } }`, amount in rupees.
Order of checks: header shape, signature over the raw bytes in constant time, `|now - t| <= 300`, body schema, order exists, amount equals total.
200 `{ "received": true, "duplicate": false }`. The same event id again: 200 with `duplicate: true` and no effect. The same id with a different body: 409. Unknown `type`: 200, ignored.

### Riders
- `POST /api/riders/:id/location` **brief** `{ lat, lng, ts? }` 200 `{ "ok": true }`. Aliases `latitude`, `longitude`.
- `GET /api/riders/:id/offers` **brief** 200 `{ "offers": [{ "offer_id", "order_id", "expires_at", "distance_m", "pickup", "batch" }] }`. Open and unexpired only. `batch` is null, or `{ with_order_id, saved_m }` when the order can share a trip with one the rider already holds.
- `POST /api/riders/:id/offers/:offerId/accept` **brief** 200 `{ offer_id, order_id, status: "ACCEPTED" }`. Late: 409 OFFER_EXPIRED. Withdrawn or already accepted: 409 OFFER_NOT_OPEN.
- `POST /api/riders/:id/offers/:offerId/decline` 200. The next rider is offered at once.

`:id` must equal the token's `sub`, unless admin.

### Tracking **brief**
`GET /api/orders/:id/track`, `text/event-stream`. Token in the header, or `?token=` for browsers, because EventSource cannot send headers.
Every message is unnamed (no `event:` line), so both `onmessage` and raw readers get it:
```
id: 17
data: {"type":"location","order_id":"...","status":"PICKED_UP","rider":{"id":"...","lat":12.98,"lng":80.23},"eta_seconds":420,"eta_at":"...","at":"..."}
```
`type` is `snapshot` (always first, sent at once), `status`, `location` or `eta`. All carry the same full state, so a client may keep only the newest. A comment line `: hb` goes out every 15 s. After DELIVERED or CANCELLED the server closes the stream.

### Support
`POST /api/support/ask` **brief** `{ "question": "...", "order_id"?: "uuid" }`. Aliases `message`, `query`, `orderId`.
200 `{ answer, order_id, status, eta_seconds, delay_reason, tools_used: ["get_order"], source: "llm" | "template" }`. `status` is copied from the database, never from the model. With no order to talk about, `status` is null.

### Ops, admin only
- `GET /api/ops/delays` `{ counts: { NO_RIDER_AVAILABLE: 3 }, orders: [{ order_id, status, delay_reason, late_by_seconds, evidence }] }`.
- `GET /api/ops/metrics` counters and latencies. `surge: [{ restaurant_id, waiting, free_slots, ratio, surging }]` for restaurants with waiting orders.
