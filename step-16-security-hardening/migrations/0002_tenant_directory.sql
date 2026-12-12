-- Maps each Better Auth organization to an isolation tier and Hyperdrive binding.
-- Lives in D1 next to membership so the router can choose a database before
-- opening Neon. New companies default to shared. Enterprise is set by hand
-- (scripts/promote-enterprise.sql), never by a tool that takes an org_id.

CREATE TABLE tenant_directory (
  organizationId TEXT PRIMARY KEY REFERENCES organization(id) ON DELETE CASCADE,
  tier TEXT NOT NULL DEFAULT 'shared' CHECK (tier IN ('shared', 'enterprise')),
  databaseBinding TEXT NOT NULL DEFAULT 'HYPERDRIVE',
  createdAt TEXT NOT NULL
);

CREATE INDEX tenant_directory_tier_idx ON tenant_directory (tier);
