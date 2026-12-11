-- Year-end sales reports: one row per Workflow run, plus page snapshots so a
-- retried "page-orders" step does not grow unbounded. Summary JSON is small;
-- raw order rows stay in sales.orders (Workflow step results have size limits).

CREATE TABLE sales.reports (
  org_id uuid NOT NULL,
  report_id uuid NOT NULL,
  year integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  started_by text NOT NULL,
  status text NOT NULL
    CHECK (status IN ('running', 'awaiting_approval', 'published', 'refused', 'failed')),
  current_step text NOT NULL DEFAULT 'queued',
  page_count integer NOT NULL DEFAULT 0 CHECK (page_count >= 0),
  order_count integer NOT NULL DEFAULT 0 CHECK (order_count >= 0),
  summary jsonb,
  approved_by text,
  published_at timestamptz,
  refused_reason text,
  error_text text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, report_id)
);

CREATE TABLE sales.report_pages (
  org_id uuid NOT NULL,
  report_id uuid NOT NULL,
  page_number integer NOT NULL CHECK (page_number > 0),
  order_count integer NOT NULL CHECK (order_count >= 0),
  last_ordered_at date,
  last_order_id uuid,
  PRIMARY KEY (org_id, report_id, page_number),
  FOREIGN KEY (org_id, report_id) REFERENCES sales.reports (org_id, report_id)
);

ALTER TABLE sales.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.reports FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON sales.reports;
CREATE POLICY tenant_isolation ON sales.reports
  FOR ALL
  USING (org_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (org_id::text = current_setting('app.tenant_id', true));

ALTER TABLE sales.report_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.report_pages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON sales.report_pages;
CREATE POLICY tenant_isolation ON sales.report_pages
  FOR ALL
  USING (org_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (org_id::text = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON sales.reports TO stockroom_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON sales.report_pages TO stockroom_connector;
REVOKE TRUNCATE ON sales.reports FROM stockroom_connector;
REVOKE TRUNCATE ON sales.report_pages FROM stockroom_connector;
REVOKE TRUNCATE ON sales.reports FROM PUBLIC;
REVOKE TRUNCATE ON sales.report_pages FROM PUBLIC;
