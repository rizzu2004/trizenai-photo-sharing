-- Supabase's Data API roles (anon, authenticated) receive TRUNCATE, REFERENCES,
-- TRIGGER and MAINTAIN on every new table in `public` through default
-- privileges. Row-level security hides every row from them, but TRUNCATE is not
-- subject to row-level security, and this app never uses the Data API. Remove
-- all of their privileges on this schema's tables, and stop tables created by
-- later migrations from receiving them again.
--
-- The roles only exist on Supabase. Elsewhere (CI, plain Postgres) this is a no-op.
DO $$
DECLARE
  data_api_role text;
BEGIN
  FOREACH data_api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = data_api_role) THEN
      EXECUTE format(
        'REVOKE ALL ON ALL TABLES IN SCHEMA %I FROM %I',
        current_schema(), data_api_role
      );
      EXECUTE format(
        'ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL ON TABLES FROM %I',
        current_schema(), data_api_role
      );
    END IF;
  END LOOP;
END
$$;
