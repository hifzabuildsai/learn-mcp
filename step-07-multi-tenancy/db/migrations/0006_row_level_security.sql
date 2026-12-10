-- Forced RLS on every business table, for ALL roles (including the table owner).
-- USING hides other companies on read/update/delete.
-- WITH CHECK refuses writing a row for another company.
-- current_setting(..., true) returns null when unset, so a query with no
-- company set matches nothing (fail closed). set_config(..., true) in forTenant
-- lasts only for that transaction, so a pooled connection cannot leak the last tenant.

DO $$
DECLARE
  rel text;
BEGIN
  FOREACH rel IN ARRAY ARRAY[
    'sales.categories',
    'sales.customers',
    'sales.products',
    'sales.orders',
    'sales.order_items',
    'staging.flat_sales',
    'staging.sales_1nf',
    'staging.nf2_products',
    'staging.nf2_orders',
    'staging.nf2_order_items'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', rel);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', rel);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', rel);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %s
         FOR ALL
         USING (org_id::text = current_setting(''app.tenant_id'', true))
         WITH CHECK (org_id::text = current_setting(''app.tenant_id'', true))',
      rel
    );
  END LOOP;
END
$$;
