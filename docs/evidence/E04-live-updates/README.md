# E04: how the customer gets live updates

**Question:** one open stream, or asking again every 2 seconds?

**Options:** `sse` is `GET /api/orders/:id/track`, the code the app runs. `polling_2s` is `GET /api/orders/:id` every 2 s. The time runs from the start of the rider's ping until the customer has the new position. Each ping falls at a random moment between two polls. 50 pings per option, real HTTP.

**Result** (27 Dec 2026, laptop, Docker, ms):

| Option | p50 | p95 |
|---|---|---|
| sse (in use) | 15.342 | 17.587 |
| polling_2s | 827.468 | 1930.325 |

SSE had the lowest p95 in all 5 rounds.

**Requests per order, by arithmetic and not measured:** one for SSE. Polling needs 30 a minute, so 900 for a delivery of 30 minutes, and each asks Postgres.

**Why SSE:** the update arrives at once, and a quiet order costs little. The price is one open connection per viewer.

**What would change our mind:** a host or proxy that cuts long connections, or messages from the customer to the server. The second would need WebSocket.

**Not measured:** many viewers at once, and the live server.
