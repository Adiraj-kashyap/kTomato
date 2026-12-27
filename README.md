# Tomato Live

Assigns ready food orders to the nearest rider and streams the delivery live.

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
