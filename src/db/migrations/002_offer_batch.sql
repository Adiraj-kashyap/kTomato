-- { with_order_id, saved_m } when the offer was made to share a trip with an order the rider already holds.
ALTER TABLE offers ADD COLUMN IF NOT EXISTS batch jsonb;
