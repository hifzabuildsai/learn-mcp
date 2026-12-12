-- Idempotent submit_draft: a Durable Object draft id is unique per company so a
-- retry after the Neon write (but before the draft is cleared) returns the same
-- order instead of inserting a second one. RLS on sales.orders already covers
-- the new column.

ALTER TABLE sales.orders
  ADD COLUMN IF NOT EXISTS draft_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS sales_orders_org_draft_id_uidx
  ON sales.orders (org_id, draft_id)
  WHERE draft_id IS NOT NULL;
