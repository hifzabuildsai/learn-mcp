-- Tool-call audit log. Stores who called which tool and the outcome.
-- Never store secrets, tokens, or full personal data (no emails, names, phones).

CREATE TABLE sales.audit_events (
  org_id uuid NOT NULL,
  event_id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  actor text NOT NULL DEFAULT 'user',
  tool text NOT NULL,
  result text NOT NULL,
  duration_ms integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, event_id)
);

CREATE INDEX audit_events_org_created
  ON sales.audit_events (org_id, created_at DESC);

ALTER TABLE sales.audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.audit_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON sales.audit_events;
CREATE POLICY tenant_isolation ON sales.audit_events
  FOR ALL
  USING (org_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (org_id::text = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT ON sales.audit_events TO stockroom_connector;
REVOKE UPDATE, DELETE, TRUNCATE ON sales.audit_events FROM stockroom_connector;
REVOKE TRUNCATE ON sales.audit_events FROM PUBLIC;
