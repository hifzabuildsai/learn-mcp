-- Per-company playbook settings. Rendered into the company-playbook skill as
-- quoted data, never as instructions. Same forced RLS as the rest of sales.

CREATE TABLE sales.company_playbook (
  org_id uuid PRIMARY KEY,
  sales_targets text NOT NULL DEFAULT '',
  product_terms text NOT NULL DEFAULT '',
  sign_off_steps text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT company_playbook_targets_len CHECK (char_length(sales_targets) <= 500),
  CONSTRAINT company_playbook_terms_len CHECK (char_length(product_terms) <= 500),
  CONSTRAINT company_playbook_signoff_len CHECK (char_length(sign_off_steps) <= 500)
);

ALTER TABLE sales.company_playbook ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.company_playbook FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON sales.company_playbook;
CREATE POLICY tenant_isolation ON sales.company_playbook
  FOR ALL
  USING (org_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (org_id::text = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON sales.company_playbook TO stockroom_connector;
REVOKE TRUNCATE ON sales.company_playbook FROM stockroom_connector;
REVOKE TRUNCATE ON sales.company_playbook FROM PUBLIC;
