-- Per-company settings live in Neon under the same RLS as sales rows.
-- Cached in Workers KV under org:<orgId>:settings (never a bare "settings" key).

CREATE TABLE sales.company_settings (
  org_id uuid PRIMARY KEY,
  currency text NOT NULL DEFAULT 'PKR',
  fiscal_year_start_month integer NOT NULL DEFAULT 1
    CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
  sales_threshold numeric(14, 2) NOT NULL DEFAULT 0
    CHECK (sales_threshold >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE sales.company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.company_settings FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON sales.company_settings;
CREATE POLICY tenant_isolation ON sales.company_settings
  FOR ALL
  USING (org_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (org_id::text = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON sales.company_settings TO stockroom_connector;
REVOKE TRUNCATE ON sales.company_settings FROM stockroom_connector;
REVOKE TRUNCATE ON sales.company_settings FROM PUBLIC;
