-- Least-privilege connector role for the Worker.
-- Created in SQL with NOBYPASSRLS. A role made in the Neon console or API
-- joins neon_superuser and gets BYPASSRLS, which skips every RLS policy.
-- Password is applied by scripts/migrate.mjs from CONNECTOR_PASSWORD (git-ignored).

-- Defaults already include NOSUPERUSER. Naming SUPERUSER here makes Neon
-- reject the statement: neondb_owner is not a superuser and cannot set it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockroom_connector') THEN
    CREATE ROLE stockroom_connector WITH LOGIN NOBYPASSRLS;
  END IF;
END
$$;

DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO stockroom_connector', current_database());
END
$$;

GRANT USAGE ON SCHEMA sales TO stockroom_connector;
GRANT USAGE ON SCHEMA staging TO stockroom_connector;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA sales TO stockroom_connector;
GRANT SELECT ON ALL TABLES IN SCHEMA staging TO stockroom_connector;

ALTER DEFAULT PRIVILEGES IN SCHEMA sales
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO stockroom_connector;
ALTER DEFAULT PRIVILEGES IN SCHEMA staging
  GRANT SELECT ON TABLES TO stockroom_connector;

-- TRUNCATE is not covered by row-level security. Neither role should hold it.
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA sales FROM PUBLIC;
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA staging FROM PUBLIC;
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA sales FROM stockroom_connector;
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA staging FROM stockroom_connector;

DO $$
BEGIN
  EXECUTE 'REVOKE TRUNCATE ON ALL TABLES IN SCHEMA sales FROM CURRENT_USER';
  EXECUTE 'REVOKE TRUNCATE ON ALL TABLES IN SCHEMA staging FROM CURRENT_USER';
EXCEPTION
  WHEN insufficient_privilege OR invalid_grant_operation THEN
    NULL;
END
$$;
