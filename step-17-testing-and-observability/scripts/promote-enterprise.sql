-- Paste your enterprise company's organization.id, then run:
-- npx wrangler d1 execute learn-mcp-step-07-auth --local --command="INSERT OR REPLACE INTO tenant_directory (organizationId, tier, databaseBinding, createdAt) VALUES ('ORG_ID', 'enterprise', 'HYPERDRIVE_ENTERPRISE', datetime('now'));"
-- and the same with --remote after deploy.
-- Never expose a tool that takes this org_id.

INSERT OR REPLACE INTO tenant_directory (organizationId, tier, databaseBinding, createdAt)
VALUES ('REPLACE-WITH-ORG-ID', 'enterprise', 'HYPERDRIVE_ENTERPRISE', datetime('now'));
