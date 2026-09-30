-- Closed role classes. Credentials are provisioned separately; this migration never rotates a LOGIN.
DO $roles$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['nessie_data_owner','nessie_scope_verifier','nessie_runtime',
    'nessie_auth_control','nessie_policy_control','nessie_dispatch_control','nessie_descriptor_control',
    'nessie_budget_predicate_owner','nessie_directory_asset_owner','nessie_audit_integrity',
    'nessie_auth_broker_owner','nessie_policy_broker_owner','nessie_dispatch_broker_owner',
    'nessie_descriptor_broker_owner','nessie_catalogue_guard','nessie_audit_anchor_owner'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=role_name) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION',role_name);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=role_name AND
      (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
      RAISE EXCEPTION 'Unsafe existing isolation role class';
    END IF;
  END LOOP;
END $roles$;

CREATE SCHEMA security AUTHORIZATION nessie_data_owner;
REVOKE ALL ON SCHEMA security FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public,security TO nessie_runtime,nessie_scope_verifier,nessie_auth_control,
  nessie_policy_control,nessie_dispatch_control,nessie_descriptor_control,nessie_directory_asset_owner,
  nessie_budget_predicate_owner,nessie_audit_integrity,nessie_auth_broker_owner,nessie_policy_broker_owner,
  nessie_dispatch_broker_owner,nessie_descriptor_broker_owner,nessie_catalogue_guard,nessie_audit_anchor_owner;
ALTER DEFAULT PRIVILEGES IN SCHEMA security REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

CREATE TABLE security.scope_signing_keys (
  key_id text PRIMARY KEY CHECK(key_id ~ '^[A-Za-z0-9_.-]{1,64}$'),
  key_material bytea NOT NULL CHECK(octet_length(key_material)=32),
  not_before timestamptz NOT NULL, expires_at timestamptz NOT NULL,
  revoked_at timestamptz, CHECK(expires_at>not_before)
);
CREATE TABLE security.scope_deployments (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  audience text NOT NULL CHECK(length(audience) BETWEEN 1 AND 200),
  database_name name NOT NULL, database_oid oid NOT NULL,
  generation bigint NOT NULL DEFAULT 1 CHECK(generation>0), active boolean NOT NULL DEFAULT true
);
CREATE TABLE security.worker_boot_receipts (
  id uuid PRIMARY KEY, deployment_audience text NOT NULL, worker_identity_digest text NOT NULL,
  boot_digest text NOT NULL CHECK(boot_digest ~ '^[0-9a-f]{64}$'),
  purpose text NOT NULL CHECK(purpose='nessie.worker.boot.v1'), generation bigint NOT NULL CHECK(generation>0),
  issued_at timestamptz NOT NULL, expires_at timestamptz NOT NULL, revoked_at timestamptz,
  CHECK(expires_at>issued_at)
);
CREATE TABLE security.job_claim_receipts (
  id uuid PRIMARY KEY, queue_job_id uuid NOT NULL, organization_id uuid NOT NULL, team_id uuid NOT NULL,
  job_kind text NOT NULL, worker_boot_id uuid NOT NULL REFERENCES security.worker_boot_receipts(id),
  attempt integer NOT NULL CHECK(attempt>0), fence text NOT NULL CHECK(length(fence) BETWEEN 1 AND 200),
  nonce_digest text NOT NULL CHECK(nonce_digest ~ '^[0-9a-f]{64}$'),
  principal_kind text NOT NULL CHECK(principal_kind IN ('user','agent','service')),
  principal_id text NOT NULL, subject_version bigint NOT NULL,
  source_authority_kind text NOT NULL, source_authority_ref uuid NOT NULL, source_authority_fence text NOT NULL,
  admission_digest text NOT NULL CHECK(admission_digest ~ '^[0-9a-f]{64}$'),
  issued_at timestamptz NOT NULL, lease_expires_at timestamptz NOT NULL, settled_at timestamptz,
  CHECK(lease_expires_at>issued_at), UNIQUE(queue_job_id,attempt,fence)
);
CREATE TABLE security.control_tick_claims (
  id uuid PRIMARY KEY, tick_kind text NOT NULL, time_bucket timestamptz NOT NULL,
  worker_boot_id uuid NOT NULL REFERENCES security.worker_boot_receipts(id),
  fence text NOT NULL, nonce_digest text NOT NULL CHECK(nonce_digest ~ '^[0-9a-f]{64}$'),
  issued_at timestamptz NOT NULL, lease_expires_at timestamptz NOT NULL, settled_at timestamptz,
  CHECK(lease_expires_at>issued_at), UNIQUE(tick_kind,time_bucket)
);
CREATE TABLE security.migration_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), object_kind text NOT NULL, object_id text NOT NULL,
  evidence jsonb NOT NULL, proof_digest text, destination_organization_id uuid, destination_team_id uuid,
  verified_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(object_kind,object_id)
);
CREATE TABLE security.quarantine_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), table_name name NOT NULL, row_locator jsonb NOT NULL,
  reason_code text NOT NULL, provenance_digest text, sealed_at timestamptz NOT NULL DEFAULT now(),
  resolved_receipt_id uuid REFERENCES security.migration_receipts(id), UNIQUE(table_name,row_locator)
);
CREATE TABLE security.audit_v1_checkpoints (
  organization_id uuid PRIMARY KEY, chain_version integer NOT NULL CHECK(chain_version=1),
  final_digest text NOT NULL, migration_receipt_digest text NOT NULL, verified_count bigint NOT NULL,
  sealed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE security.audit_v2_anchors (
  organization_id uuid NOT NULL, team_id uuid NOT NULL, chain_version integer NOT NULL CHECK(chain_version=2),
  anchor_digest text NOT NULL CHECK(anchor_digest ~ '^[0-9a-f]{64}$'), created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(organization_id,team_id,chain_version)
);
CREATE TABLE security.protected_catalogue (
  schema_name name NOT NULL, object_name text NOT NULL, object_kind text NOT NULL, signature text NOT NULL DEFAULT '',
  model_name text, model_class text, org_column name, team_column name, definition_digest text,
  PRIMARY KEY(schema_name,object_name,object_kind,signature)
);

-- Migrator-only installer: fixed inputs, no SQL minting and no runtime SELECT of the key.
CREATE FUNCTION security.install_scope_deployment(
  audience text, key_id text, key_material bytea, not_before timestamptz, expires_at timestamptz
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $install$
BEGIN
  IF length(audience) NOT BETWEEN 1 AND 200 OR key_id !~ '^[A-Za-z0-9_.-]{1,64}$'
    OR octet_length(key_material)<>32 OR expires_at<=not_before THEN
    RAISE EXCEPTION 'Invalid deployment key metadata';
  END IF;
  IF EXISTS(SELECT 1 FROM security.scope_signing_keys k WHERE k.key_id=install_scope_deployment.key_id
    AND k.key_material<>install_scope_deployment.key_material) THEN
    RAISE EXCEPTION 'A key identifier cannot be reused with different material';
  END IF;
  INSERT INTO security.scope_signing_keys VALUES(key_id,key_material,not_before,expires_at,NULL)
    ON CONFLICT ON CONSTRAINT scope_signing_keys_pkey DO UPDATE SET not_before=excluded.not_before,expires_at=excluded.expires_at;
  INSERT INTO security.scope_deployments(singleton,audience,database_name,database_oid)
    SELECT true,audience,current_database(),oid FROM pg_catalog.pg_database WHERE datname=current_database()
    ON CONFLICT(singleton) DO UPDATE SET audience=excluded.audience,database_name=excluded.database_name,
      database_oid=excluded.database_oid,generation=scope_deployments.generation+1,active=true;
END $install$;
REVOKE ALL ON FUNCTION security.install_scope_deployment(text,text,bytea,timestamptz,timestamptz) FROM PUBLIC;

CREATE FUNCTION security.enroll_serving_login(login_name name,role_class name) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $enroll$
DECLARE other_class text;
BEGIN
  IF role_class NOT IN ('nessie_runtime','nessie_auth_control','nessie_policy_control',
    'nessie_dispatch_control','nessie_descriptor_control') THEN RAISE EXCEPTION 'Unknown serving role class'; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=login_name AND rolcanlogin AND NOT rolsuper
    AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication) THEN
    RAISE EXCEPTION 'Unsafe serving login attributes';
  END IF;
  IF EXISTS(SELECT 1 FROM pg_class WHERE relowner=(SELECT oid FROM pg_roles WHERE rolname=login_name))
    OR EXISTS(SELECT 1 FROM pg_namespace WHERE nspowner=(SELECT oid FROM pg_roles WHERE rolname=login_name))
    OR EXISTS(SELECT 1 FROM pg_proc WHERE proowner=(SELECT oid FROM pg_roles WHERE rolname=login_name)) THEN
    RAISE EXCEPTION 'Serving login owns database objects';
  END IF;
  FOR other_class IN SELECT rolname FROM pg_roles WHERE rolname<>login_name LOOP
    IF other_class<>role_class AND pg_has_role(login_name,other_class,'MEMBER') THEN
      RAISE EXCEPTION 'Serving login has an incompatible role membership';
    END IF;
  END LOOP;
  EXECUTE format('GRANT %I TO %I',role_class,login_name);
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I',current_database(),login_name);
END $enroll$;
REVOKE ALL ON FUNCTION security.enroll_serving_login(name,name) FROM PUBLIC;

CREATE FUNCTION security.provision_serving_login(login_name name,login_password text,role_class name) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $provision$
BEGIN
  IF length(login_name::text) NOT BETWEEN 1 AND 63 OR login_name::text !~ '^[a-zA-Z][a-zA-Z0-9_]+$'
    OR length(login_password)<24 OR login_name::text IN ('nessie_runtime','nessie_auth_control',
      'nessie_policy_control','nessie_dispatch_control','nessie_descriptor_control','nessie_data_owner',
      'nessie_scope_verifier','nessie_budget_predicate_owner','nessie_directory_asset_owner','nessie_audit_integrity') THEN
    RAISE EXCEPTION 'Invalid dedicated serving login';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=login_name) THEN
    EXECUTE format('CREATE ROLE %I LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD %L',login_name,login_password);
  END IF;
  PERFORM security.enroll_serving_login(login_name,role_class);
END $provision$;
REVOKE ALL ON FUNCTION security.provision_serving_login(name,text,name) FROM PUBLIC;

-- Internal tables have an explicit fixed registry and FORCE even for their NOLOGIN owner.
DO $private_tables$
DECLARE object_name name;
BEGIN
  FOR object_name IN SELECT tablename FROM pg_tables WHERE schemaname='security' LOOP
    EXECUTE format('ALTER TABLE security.%I ENABLE ROW LEVEL SECURITY',object_name);
    EXECUTE format('ALTER TABLE security.%I FORCE ROW LEVEL SECURITY',object_name);
    EXECUTE format('ALTER TABLE security.%I OWNER TO nessie_data_owner',object_name);
    EXECUTE format('CREATE POLICY migrator_only ON security.%I TO %I USING(true) WITH CHECK(true)',object_name,current_user);
    INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
      VALUES('security',object_name,'table','SECURITY_INTERNAL');
  END LOOP;
END $private_tables$;
