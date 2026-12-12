-- Transactional outbox for MCP Events. Each business change (new order,
-- monthly threshold) writes a row in the same transaction. The Events queue
-- publishes after COMMIT, so a rolled-back order never notifies anyone and a
-- failed send after COMMIT is retried from this table.

CREATE TABLE sales.event_outbox (
  org_id uuid NOT NULL,
  event_id text NOT NULL,
  name text NOT NULL
    CHECK (name IN ('order.created', 'sales.threshold_reached')),
  payload jsonb NOT NULL,
  envelope jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  PRIMARY KEY (org_id, event_id)
);

CREATE INDEX event_outbox_org_created
  ON sales.event_outbox (org_id, created_at DESC, event_id DESC);

ALTER TABLE sales.event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.event_outbox FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON sales.event_outbox;
CREATE POLICY tenant_isolation ON sales.event_outbox
  FOR ALL
  USING (org_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (org_id::text = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON sales.event_outbox TO stockroom_connector;
REVOKE TRUNCATE ON sales.event_outbox FROM stockroom_connector;
REVOKE TRUNCATE ON sales.event_outbox FROM PUBLIC;
