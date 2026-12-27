# Tomato Live

Backend for food delivery. When a paid order is ready, it offers the order to the nearest free rider for 30 seconds, moves on to the next rider if nobody answers, and shows the customer the rider's position and an ETA live. Fastify, Postgres and Redis in one Node process, with a small dispatch board as the front page.

- Live: https://ktomato.onrender.com (press "Start a dinner rush")
- Order it yourself: https://ktomato.onrender.com/roles.html (customer, restaurant, rider and admin side by side)
- API docs: https://ktomato.onrender.com/docs
- How it works and why: [ARCHITECTURE.md](ARCHITECTURE.md)

```bash
curl -s https://ktomato.onrender.com/api/auth/login -H 'Content-Type: application/json' -d '{"email":"customer@tomato.live","password":"Tomato@123"}'
```

The live app runs on Render's free plan. If nobody used it for a while, the first request waits until the server has started.

## Setup

You need Node 22.13 or newer, Docker and git.

```bash
git clone https://github.com/Adiraj-kashyap/kTomato.git && cd kTomato
npm ci
cp .env.example .env
```

Put a random `JWT_SECRET` of at least 32 characters into `.env`. The command that makes one is in the file. Every other value in `.env.example` works on a laptop. Without `OPENROUTER_API_KEY` the support answers come from a template.

```bash
docker compose up -d       # Postgres 17 and Redis 7
npm run migrate
npm run seed               # demo accounts and a menu
npm run build              # the dispatch board, optional
npm run dev                # http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm test` | 287 tests. They write to the database in `.env`, and refuse to run if it is not on localhost |
| `npm run simulate` | 200 orders, 100 moving riders, against a running server |
| `node kit/contract-check.mjs --spawn` | starts the server and checks the API over HTTP |
| `node kit/judge-sim.mjs --spawn` | 300 orders and 100 riders in 2 minutes |

## Test logins

The password is `Tomato@123` for all four.

| Role | Email |
|---|---|
| Admin | admin@tomato.live |
| Customer | customer@tomato.live |
| Restaurant | restaurant@tomato.live |
| Rider | rider@tomato.live |

The demo restaurant's menu: Paneer roll 120, Masala dosa 90, Veg biryani 180, Tomato soup 80, Butter naan 40, Filter coffee 35. Order from it by name, without a price:

```bash
BASE=https://ktomato.onrender.com
login() { curl -s $BASE/api/auth/login -H 'Content-Type: application/json' -d "{\"email\":\"$1@tomato.live\",\"password\":\"Tomato@123\"}"; }
field() { node -pe "JSON.parse(require('fs').readFileSync(0))$1"; }
RESTAURANT=$(login restaurant | field .user.id)
curl -s $BASE/api/orders -H "Authorization: Bearer $(login customer | field .token)" -H "Idempotency-Key: $RANDOM$RANDOM" -H 'Content-Type: application/json' \
  -d "{\"restaurant_id\":\"$RESTAURANT\",\"items\":[{\"name\":\"Paneer roll\",\"qty\":2}]}"
```

The test hook makes new users with tokens, so no login is needed. Riders start online, within 1 km of `near`. Each count can be 0 to 500.

```bash
curl -s https://ktomato.onrender.com/api/eval/actors -H 'Content-Type: application/json' \
  -d '{"riders":2,"restaurants":1,"customers":1,"rider_capacity":2,"near":{"lat":12.97,"lng":80.22}}'
```

Payments are signed with `whsec_aiopen_r2_test`, the secret from the brief. The bonus section below has a script that signs one with `openssl`.

## Tracking

`GET /api/orders/:id/track` is a Server-Sent Events stream for the customer, the restaurant, the assigned rider and admins. The first message is a `snapshot`, sent at once. Then `status`, `location` and `eta` messages follow. Each one holds the full state, so a client can keep only the newest.

```bash
curl -N -H "Authorization: Bearer $TOKEN" https://ktomato.onrender.com/api/orders/$ORDER_ID/track
```

Browsers cannot send a header with `EventSource`, so the token may also be in the URL. The server removes it from its logs.

```js
const stream = new EventSource(`/api/orders/${orderId}/track?token=${token}`);
stream.onmessage = (event) => console.log(JSON.parse(event.data));
```

After DELIVERED or CANCELLED the server closes the stream. Call `stream.close()` then, or the browser connects again.

## Feature status

| Item | Status | Notes |
|---|---|---|
| M1 Roles, JWT, validation, OpenAPI | done | A token is valid for 7 days. There is no logout |
| M2 Order states, cancellation, idempotent creation | done | |
| M3 Rider locations, nearest rider, offline after 60 s | done | |
| M4 Dispatch: 30 s offers, no double assignment, capacity | done | |
| M5 Live tracking and ETA | done | The ETA is an estimate from distance and speed. It does not know roads, or the detour for a second order |
| M6 Payment webhook | done | A refund is only marked as due. No provider is connected |
| M7 Support answers and delay reasons | done | A free model has 5 s to answer. If it is late or its text does not match the data, a template answers. `source` says which |
| G1 Race tests | done | Accept against accept, expiry, cancel |
| G2 Simulator | done | `npm run simulate` |
| Frontend | done | Four roles at `/roles.html`: sign in or create an account, order from a menu, pay, cook, deliver. Moves that are not allowed are sent too, and the server's refusal is shown. Dispatch board at `/`. The 3D map was only checked with software rendering |
| Bonus: batching | done | Two orders in one trip when it saves at least 20% of the distance |
| Bonus: rate limits | done | Per user and minute: support 20, new orders 300, locations 120, all else 600 |
| Bonus: surge | done | Changes the search, never the price |

Other limits worth knowing:

- Login and register have no rate limit.
- A restaurant made through `/api/auth/register` has no menu, and there is no route to add one, so it cannot take orders yet. The demo restaurant and the restaurants of the test hook can.
- On 27 December our own test runs used up the free model's daily quota, and support answered from the template after that.

## Load results

The judges' run is 100 riders with capacity 2 and 300 orders in 120 s. Both runs are from 27 Dec 2026. Times are in ms.

On a laptop, server, Postgres and Redis on the same machine, first version. All 300 delivered, no double assignment, highest load 2 of 2:

| Request | calls | p50 | p95 | p99 |
|---|---|---|---|---|
| ping | 2500 | 24 | 187 | 366 |
| offers | 12402 | 14 | 28 | 37 |
| create | 300 | 28 | 94 | 100 |
| webhook | 300 | 32 | 173 | 231 |
| status | 1200 | 30 | 401 | 547 |
| accept | 1200 | 15 | 157 | 372 |

After a fix in the sweeper, twice the load (600 orders in 60 s) had every p95 at 31 ms or less.

On the live server (Render Free, 0.1 CPU), measured from a laptop over the internet. All 300 delivered, no double assignment, highest load 2 of 2:

| Request | calls | p50 | p95 | p99 |
|---|---|---|---|---|
| ping | 2307 | 170 | 420 | 635 |
| offers | 10303 | 157 | 404 | 616 |
| create | 300 | 159 | 522 | 717 |
| webhook | 300 | 184 | 490 | 791 |
| status | 1200 | 176 | 512 | 791 |
| accept | 1200 | 168 | 417 | 782 |

The first live run was much worse: p95 between 5 and 7 s, because the free plan had no CPU left. The work after that cut the CPU time per request from 2.06 to about 1.44 ms. The server still used 13 to 14% of a core in the run above, and the plan promises 10%. Under this load there is no reserve.

We measure from a laptop, so its internet counts too. An earlier run of the same code on the same evening had a p95 of 1.1 to 1.3 s, and another failed when the connection dropped.

The comparisons behind the choices, with every run, are in [docs/evidence](docs/evidence/README.md).

## See the bonus features work

These commands need bash, curl, openssl and Node (only to read JSON). Run them in one terminal, top to bottom. The last command removes the waiting order of the surge example.

```bash
BASE=https://ktomato.onrender.com   # or http://localhost:3000
SECRET=whsec_aiopen_r2_test          # the webhook secret from the brief
get() { node -pe 'JSON.parse(require("fs").readFileSync(0, "utf8"))'"$1"; }
as() { curl -s -H "Authorization: Bearer $1" -H 'Content-Type: application/json' "${@:2}"; }

# An order that is paid and READY. Prints its id.
ready() {
  local order id body ts sig
  order=$(as "$CUSTOMER" "$BASE/api/orders" -H "Idempotency-Key: $RANDOM$RANDOM$RANDOM" \
    -d "{\"restaurant_id\":\"$KITCHEN_ID\",\"items\":[{\"name\":\"Dosa\",\"qty\":1,\"price\":90}],\"drop\":{\"lat\":12.99,\"lng\":80.24}}")
  id=$(get .id <<<"$order"); ts=$(date +%s)
  body="{\"id\":\"evt_$id\",\"type\":\"payment.succeeded\",\"data\":{\"order_id\":\"$id\",\"amount\":$(get .total <<<"$order")}}"
  sig=$(printf '%s' "$ts.$body" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/.*= //')
  curl -s -o /dev/null "$BASE/api/payments/webhook" -H 'Content-Type: application/json' -H "X-Signature: t=$ts,v1=$sig" -d "$body"
  as "$KITCHEN" -o /dev/null "$BASE/api/orders/$id/status" -d '{"status":"READY"}'
  echo "$id"
}

# New test users: one restaurant, one customer and the given number of riders.
actors() {
  local all; all=$(curl -s "$BASE/api/eval/actors" -H 'Content-Type: application/json' \
    -d "{\"riders\":$1,\"restaurants\":1,\"customers\":1,\"rider_capacity\":2,\"near\":{\"lat\":$2,\"lng\":$3}}")
  CUSTOMER=$(get '.customers[0].token' <<<"$all"); KITCHEN=$(get '.restaurants[0].token' <<<"$all"); KITCHEN_ID=$(get '.restaurants[0].id' <<<"$all")
  RIDER=$(get '.riders[0]?.token' <<<"$all"); RIDER_ID=$(get '.riders[0]?.id' <<<"$all")
}
```

**Batching.** The rider accepts one order. The second one goes the same way, so its offer has `batch`, with the order it is combined with and the metres saved.

```bash
actors 1 12.97 80.22
ready; sleep 2
OFFER=$(as "$RIDER" "$BASE/api/riders/$RIDER_ID/offers" | get '.offers[0].offer_id')
as "$RIDER" -X POST -d '{}' "$BASE/api/riders/$RIDER_ID/offers/$OFFER/accept"; echo
ready; sleep 2
as "$RIDER" "$BASE/api/riders/$RIDER_ID/offers"; echo
```

**Rate limit.** 20 support questions a minute for each user. After that the answer is 429 with `Retry-After`. Another user is not affected.

```bash
for i in $(seq 22); do as "$CUSTOMER" -o /dev/null -w '%{http_code} ' "$BASE/api/support/ask" -d '{"question":"Where is my order?"}' & done; wait; echo
as "$CUSTOMER" -i "$BASE/api/support/ask" -d '{"question":"Where is my order?"}' | grep -iE '^HTTP|retry-after|RATE_LIMITED'
```

**Surge.** An order far away from every rider. Within 10 s its area is in the metrics. `surging` is true above 1.5 waiting orders for each free slot. Then the search starts at 8 km and pickups up to 1 km apart can share a trip.

```bash
actors 0 20.5 75.5
ORDER=$(ready); sleep 12
ADMIN=$(curl -s "$BASE/api/auth/login" -H 'Content-Type: application/json' -d '{"email":"admin@tomato.live","password":"Tomato@123"}' | get .token)
as "$ADMIN" "$BASE/api/ops/metrics" | get ".surge.find((area) => area.restaurant_id === '$KITCHEN_ID')"
as "$KITCHEN" -o /dev/null -w '%{http_code}\n' "$BASE/api/orders/$ORDER/status" -d '{"status":"CANCELLED"}'
```

## AI usage

Claude Code (Anthropic) wrote nearly all of this repo on 27 December 2026: the code, the tests, the docs and this README.

The author's part was the direction. They chose the project, set the rules in `CLAUDE.md` and `docs/`, set up the hosting and the accounts, and made the calls that cost something, such as staying on the free server and making the app cheaper when the first live run was too slow.

- `kit/` checks the work from outside. It runs the API over HTTP, plays the judges' load, scans for secrets and refuses to close a module when a check fails. The AI was not allowed to edit it.
- `docs/modules/` holds the task for each step. One step was one session with the AI.
- `docs/logs/` says for each step what was built, what was decided, what the audit found and what is still missing. Each log has its own AI section.
- `docs/learn/` explains each part in plain words, so the author can explain the code.
- Some experiments and side parts ran in parallel sessions and were merged after a review by the AI.

At run time the app uses a language model in one place, `POST /api/support/ask`. The model picks which facts to look up and words the answer. Status and ETA come from the database, the text is checked against them, and delay reasons are plain rules.
