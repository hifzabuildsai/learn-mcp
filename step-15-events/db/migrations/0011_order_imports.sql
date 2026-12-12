-- Bulk order imports: one job row plus per-row outcomes so a retried queue
-- message never creates a second order (unique org_id + import_id + import_row).

CREATE TABLE sales.imports (
  org_id uuid NOT NULL,
  import_id uuid NOT NULL,
  started_by text NOT NULL,
  status text NOT NULL
    CHECK (status IN ('queued', 'running', 'finished', 'refused')),
  row_count integer NOT NULL CHECK (row_count >= 0),
  done_count integer NOT NULL DEFAULT 0 CHECK (done_count >= 0),
  failed_count integer NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  refused_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, import_id)
);

CREATE TABLE sales.import_rows (
  org_id uuid NOT NULL,
  import_id uuid NOT NULL,
  row_number integer NOT NULL CHECK (row_number > 0),
  status text NOT NULL CHECK (status IN ('done', 'failed')),
  reason text,
  order_id uuid,
  PRIMARY KEY (org_id, import_id, row_number),
  FOREIGN KEY (org_id, import_id) REFERENCES sales.imports (org_id, import_id)
);

ALTER TABLE sales.orders
  ADD COLUMN IF NOT EXISTS import_id uuid,
  ADD COLUMN IF NOT EXISTS import_row integer;

CREATE UNIQUE INDEX IF NOT EXISTS sales_orders_org_import_row_uidx
  ON sales.orders (org_id, import_id, import_row)
  WHERE import_id IS NOT NULL;

ALTER TABLE sales.imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.imports FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON sales.imports;
CREATE POLICY tenant_isolation ON sales.imports
  FOR ALL
  USING (org_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (org_id::text = current_setting('app.tenant_id', true));

ALTER TABLE sales.import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.import_rows FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON sales.import_rows;
CREATE POLICY tenant_isolation ON sales.import_rows
  FOR ALL
  USING (org_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (org_id::text = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON sales.imports TO stockroom_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON sales.import_rows TO stockroom_connector;
REVOKE TRUNCATE ON sales.imports FROM stockroom_connector;
REVOKE TRUNCATE ON sales.import_rows FROM stockroom_connector;
REVOKE TRUNCATE ON sales.imports FROM PUBLIC;
REVOKE TRUNCATE ON sales.import_rows FROM PUBLIC;
