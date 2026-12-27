-- Tomato Live schema. Postgres is the source of truth. Redis holds only data that can be rebuilt.
-- Money is stored in paise (integer). The API shows rupees.
-- LOCK ORDER, everywhere: orders -> offers -> riders. Breaking it causes deadlocks.

CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role          text NOT NULL CHECK (role IN ('customer','restaurant','rider','admin')),
  email         text UNIQUE,
  password_hash text,
  name          text NOT NULL,
  lat           double precision,
  lng           double precision,
  eval_batch    uuid,                       -- set only by the test hook
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS riders (
  id       uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  capacity int NOT NULL DEFAULT 2 CHECK (capacity BETWEEN 1 AND 10),
  -- load = live offers + undelivered accepted orders. One counter, one rule.
  load     int NOT NULL DEFAULT 0,
  CONSTRAINT rider_never_over_capacity CHECK (load >= 0 AND load <= capacity)
);

CREATE TABLE IF NOT EXISTS menu_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          text NOT NULL,
  price_paise   int  NOT NULL CHECK (price_paise > 0)
);
CREATE INDEX IF NOT EXISTS menu_items_restaurant ON menu_items (restaurant_id);

CREATE TABLE IF NOT EXISTS orders (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id     uuid NOT NULL REFERENCES users(id),
  restaurant_id   uuid NOT NULL REFERENCES users(id),
  rider_id        uuid REFERENCES riders(id),
  status          text NOT NULL DEFAULT 'PLACED'
                  CHECK (status IN ('PLACED','ACCEPTED','READY','PICKED_UP','DELIVERED','CANCELLED')),
  payment_status  text NOT NULL DEFAULT 'PENDING'
                  CHECK (payment_status IN ('PENDING','PAID','REFUND_DUE')),
  items           jsonb NOT NULL,
  total_paise     int  NOT NULL CHECK (total_paise > 0),
  pickup_lat      double precision NOT NULL,
  pickup_lng      double precision NOT NULL,
  drop_lat        double precision NOT NULL,
  drop_lng        double precision NOT NULL,
  prep_minutes    int  NOT NULL DEFAULT 15,
  idempotency_key text NOT NULL,
  request_hash    text NOT NULL,
  eval_batch      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  accepted_at     timestamptz,
  ready_at        timestamptz,
  assigned_at     timestamptz,
  picked_up_at    timestamptz,
  delivered_at    timestamptz,
  cancelled_at    timestamptz,
  CONSTRAINT one_order_per_key UNIQUE (customer_id, idempotency_key),
  CONSTRAINT moving_order_has_rider CHECK (status NOT IN ('PICKED_UP','DELIVERED') OR rider_id IS NOT NULL),
  CONSTRAINT no_rider_before_ready  CHECK (rider_id IS NULL OR status NOT IN ('PLACED','ACCEPTED')),
  CONSTRAINT kitchen_needs_payment  CHECK (status IN ('PLACED','CANCELLED') OR payment_status = 'PAID')
);
CREATE INDEX IF NOT EXISTS orders_waiting  ON orders (ready_at) WHERE status = 'READY' AND rider_id IS NULL;
CREATE INDEX IF NOT EXISTS orders_customer ON orders (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_restaurant ON orders (restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_rider ON orders (rider_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_rider_live ON orders (rider_id) WHERE status IN ('READY','PICKED_UP');

CREATE TABLE IF NOT EXISTS offers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  rider_id    uuid NOT NULL REFERENCES riders(id),
  status      text NOT NULL DEFAULT 'PENDING'
              CHECK (status IN ('PENDING','ACCEPTED','EXPIRED','DECLINED','REVOKED')),
  distance_m  int NOT NULL,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
-- The backstop. Even if the worker has a bug, the database refuses a second live offer.
CREATE UNIQUE INDEX IF NOT EXISTS one_live_offer_per_order ON offers (order_id) WHERE status IN ('PENDING','ACCEPTED');
CREATE INDEX IF NOT EXISTS offers_rider_pending ON offers (rider_id) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS offers_expiring      ON offers (expires_at) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS offers_order         ON offers (order_id);

CREATE TABLE IF NOT EXISTS order_events (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id   uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  type       text NOT NULL,           -- STATUS, PAYMENT, OFFERED, OFFER_EXPIRED, OFFER_DECLINED, ASSIGNED, NO_RIDER
  data       jsonb NOT NULL DEFAULT '{}',
  actor_role text,
  actor_id   uuid,
  at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_events_order ON order_events (order_id, id);

CREATE TABLE IF NOT EXISTS payment_events (
  id           text PRIMARY KEY,      -- provider event id; the primary key IS the replay guard
  order_id     uuid,
  body_hash    text NOT NULL,
  amount_paise int,
  outcome      text NOT NULL,         -- APPLIED, ALREADY_PAID, REFUND_DUE
  received_at  timestamptz NOT NULL DEFAULT now()
);
