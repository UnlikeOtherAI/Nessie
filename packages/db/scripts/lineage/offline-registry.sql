-- Offline migration-only state. No serving/control role receives these tables or functions.
CREATE TABLE security.offline_activation_batches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), registry_digest text NOT NULL CHECK(registry_digest~'^[0-9a-f]{64}$'),
 backup_digest text NOT NULL CHECK(backup_digest~'^[0-9a-f]{64}$'),
 drain_digest text NOT NULL CHECK(drain_digest~'^[0-9a-f]{64}$'),
 state text NOT NULL DEFAULT 'snapshot' CHECK(state IN ('snapshot','preview','applied','refused')),
 snapshot_digest text CHECK(snapshot_digest~'^[0-9a-f]{64}$'),
 preview_digest text CHECK(preview_digest~'^[0-9a-f]{64}$'),
 audit_walks jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(audit_walks)='object'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), applied_at timestamptz
);
CREATE TABLE security.offline_activation_permits (
 batch_id uuid NOT NULL REFERENCES security.offline_activation_batches(id), backend_pid integer NOT NULL,
 transaction_id bigint NOT NULL, preview_digest text NOT NULL CHECK(preview_digest~'^[0-9a-f]{64}$'),
 row_key text, PRIMARY KEY(batch_id,backend_pid,transaction_id)
);
CREATE TABLE security.offline_activation_rows (
 batch_id uuid NOT NULL REFERENCES security.offline_activation_batches(id), row_key text NOT NULL,
 snapshot jsonb NOT NULL, decision jsonb NOT NULL, component_digest text NOT NULL CHECK(component_digest~'^[0-9a-f]{64}$'),
 applied_digest text CHECK(applied_digest~'^[0-9a-f]{64}$'), applied_at timestamptz,
 receipt_id uuid REFERENCES security.migration_receipts(id), PRIMARY KEY(batch_id,row_key),
 CHECK(row_key~'^[a-z][a-z0-9_]*:[0-9a-f]{64}$'),
 CHECK(snapshot->>'key'=row_key AND decision->>'key'=row_key),
 CHECK(decision->>'disposition' IN ('eligible','quarantine'))
);
CREATE TABLE security.offline_verified_team_bindings (
 batch_id uuid NOT NULL REFERENCES security.offline_activation_batches(id),
 organization_id uuid NOT NULL REFERENCES public.organizations(id), team_id uuid NOT NULL REFERENCES public.teams(id),
 source_kind text NOT NULL CHECK(source_kind IN ('explicit_local_installation','independent_uoa_directory_receipt')),
 external_org_id text, external_team_id text, proof_digest text NOT NULL CHECK(proof_digest~'^[0-9a-f]{64}$'),
 verified_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(batch_id,organization_id,team_id),
 UNIQUE(batch_id,team_id), CHECK((source_kind='explicit_local_installation' AND external_org_id IS NULL AND external_team_id IS NULL)
  OR (source_kind='independent_uoa_directory_receipt' AND external_org_id IS NOT NULL AND external_team_id IS NOT NULL))
);
DO $offline$
DECLARE target text;
BEGIN
 FOREACH target IN ARRAY ARRAY['offline_activation_batches','offline_verified_team_bindings',
  'offline_activation_rows','offline_activation_permits'] LOOP
  EXECUTE format('ALTER TABLE security.%I OWNER TO nessie_data_owner',target);
  EXECUTE format('ALTER TABLE security.%I ENABLE ROW LEVEL SECURITY',target);
  EXECUTE format('ALTER TABLE security.%I FORCE ROW LEVEL SECURITY',target);
  EXECUTE format('REVOKE ALL ON security.%I FROM PUBLIC',target);
  EXECUTE format('CREATE POLICY offline_migration_only ON security.%I TO nessie_data_owner USING(true) WITH CHECK(true)',target);
  INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
   VALUES('security',target,'table','I');
 END LOOP;
END $offline$;
SELECT security.record_table_contracts('security',ARRAY['offline_activation_batches','offline_verified_team_bindings',
 'offline_activation_rows','offline_activation_permits']);
