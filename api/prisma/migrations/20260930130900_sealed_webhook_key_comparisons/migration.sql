-- Equality metadata is authenticated separately from product content. No startup vault crawl.
CREATE TABLE security.product_webhook_key_comparisons (
 secret_id uuid PRIMARY KEY REFERENCES public.product_webhook_secrets(id) ON DELETE CASCADE,
 organization_id uuid NOT NULL,team_id uuid NOT NULL,envelope_digest text NOT NULL,
 encryption_key_version text NOT NULL,comparison_key_version text NOT NULL,
 fingerprint text NOT NULL,row_updated_ms bigint NOT NULL,
 CHECK(envelope_digest~'^[0-9a-f]{64}$' AND fingerprint~'^[0-9a-f]{64}$'),
 CHECK(length(encryption_key_version) BETWEEN 1 AND 64 AND length(comparison_key_version) BETWEEN 1 AND 64)
);
ALTER TABLE security.product_webhook_key_comparisons OWNER TO nessie_data_owner;
ALTER TABLE security.product_webhook_key_comparisons ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.product_webhook_key_comparisons FORCE ROW LEVEL SECURITY;
REVOKE ALL ON security.product_webhook_key_comparisons FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON security.product_webhook_key_comparisons TO nessie_scope_verifier;
CREATE POLICY fixed_comparison ON security.product_webhook_key_comparisons TO nessie_scope_verifier
 USING(true) WITH CHECK(true);
DO $offline$
BEGIN
 EXECUTE format('CREATE POLICY offline_comparison ON security.product_webhook_key_comparisons TO %I USING(true) WITH CHECK(true)',current_user);
END $offline$;
GRANT SELECT(id,organization_id,team_id,product_slug,ciphertext,iv,auth_tag,updated_at,isolation_state)
 ON public.product_webhook_secrets TO nessie_scope_verifier;
CREATE POLICY fixed_key_metadata ON public.product_webhook_secrets FOR SELECT TO nessie_scope_verifier USING(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_class)
 VALUES('security','product_webhook_key_comparisons','table','SECURITY_INTERNAL');

CREATE FUNCTION security.product_webhook_envelope_digest(ciphertext text,iv text,auth_tag text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $digest$
 SELECT encode(public.digest(convert_to(ciphertext,'UTF8')||decode('00','hex')||convert_to(iv,'UTF8')
  ||decode('00','hex')||convert_to(auth_tag,'UTF8'),'sha256'),'hex')
$digest$;
ALTER FUNCTION security.product_webhook_envelope_digest(text,text,text) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.product_webhook_envelope_digest(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.product_webhook_envelope_digest(text,text,text) TO nessie_scope_verifier;

CREATE FUNCTION security.record_product_webhook_key_comparison(wire text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $record$
DECLARE scope jsonb := security.verified_scope(); encoded text; bytes bytea; fields jsonb; key bytea;
 deployment security.scope_deployments; now_ms bigint := floor(extract(epoch FROM statement_timestamp())*1000)::bigint;
 secret record; nonce uuid;
BEGIN
 IF scope IS NULL OR scope->>'principalKind'<>'user' OR wire IS NULL OR length(wire)>4096
  OR wire!~'^[A-Za-z0-9_-]+\.[0-9a-f]{64}$' THEN RETURN false; END IF;
 encoded := translate(split_part(wire,'.',1),'-_','+/');
 bytes := decode(encoded||repeat('=',(4-length(encoded)%4)%4),'base64'); fields := convert_from(bytes,'UTF8')::jsonb;
 IF jsonb_typeof(fields)<>'array' OR jsonb_array_length(fields)<>25
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(fields) f WHERE jsonb_typeof(f)<>'string' OR length(f#>>'{}')>512)
  OR fields->>0<>'1' OR fields->>1<>'nessie.product-webhook-key-attestation.v1' THEN RETURN false; END IF;
 SELECT * INTO deployment FROM security.scope_deployments WHERE singleton AND active;
 SELECT k.key_material INTO key FROM security.scope_signing_keys k WHERE k.key_id=fields->>18
  AND k.revoked_at IS NULL AND k.not_before<=statement_timestamp() AND k.expires_at>statement_timestamp();
 IF key IS NULL OR deployment.audience IS NULL OR encode(public.hmac(bytes,key,'sha256'),'hex')<>split_part(wire,'.',2)
  OR fields->>2<>deployment.audience OR fields->>3<>current_database() OR fields->>3<>deployment.database_name::text
  OR fields->>4<>deployment.database_oid::text OR deployment.database_oid<>(SELECT oid FROM pg_database WHERE datname=current_database())
  OR fields->>5<>pg_backend_pid()::text OR fields->>6<>pg_current_xact_id()::text
  OR fields->>7 IS DISTINCT FROM scope->>'organizationId' OR fields->>8 IS DISTINCT FROM scope->>'teamId'
  OR fields->>12<>fields->>18 OR fields->>10!~'^[0-9a-f]{64}$' OR fields->>13!~'^[0-9a-f]{64}$'
  OR fields->>19 IS DISTINCT FROM scope->>'principalKind' OR fields->>20 IS DISTINCT FROM scope->>'principalId'
  OR fields->>21 IS DISTINCT FROM scope->>'subjectVersion' OR fields->>22 IS DISTINCT FROM scope->>'authorityKind'
  OR fields->>23 IS DISTINCT FROM scope->>'authorityRef' OR fields->>24 IS DISTINCT FROM scope->>'authorityFence'
  OR (fields->>15)::bigint>now_ms+1000 OR (fields->>15)::bigint<now_ms-30000
  OR (fields->>16)::bigint<=now_ms OR (fields->>16)::bigint<=(fields->>15)::bigint
  OR (fields->>16)::bigint-(fields->>15)::bigint>30000 OR (fields->>16)::bigint>(scope->>'expiresAt')::bigint THEN RETURN false; END IF;
 nonce := (fields->>17)::uuid;
 SELECT p.id,p.organization_id,p.team_id,p.product_slug,p.ciphertext,p.iv,p.auth_tag,p.updated_at,p.isolation_state
 INTO secret FROM public.product_webhook_secrets p WHERE p.id=(fields->>9)::uuid
  AND p.organization_id=(scope->>'organizationId')::uuid AND p.team_id=(scope->>'teamId')::uuid
  AND p.product_slug='deepsignal' AND p.isolation_state='active';
 IF secret.id IS NULL OR fields->>10<>security.product_webhook_envelope_digest(secret.ciphertext,secret.iv,secret.auth_tag)
  OR split_part(secret.ciphertext,'.',1)<>'nsk1' OR split_part(secret.ciphertext,'.',2)<>fields->>11
  OR split_part(secret.ciphertext,'.',3)<>encode(convert_to('product.webhook','UTF8'),'base64')
  OR (fields->>14)::bigint<>floor(extract(epoch FROM secret.updated_at)*1000)::bigint THEN RETURN false; END IF;
 INSERT INTO security.product_webhook_key_comparisons VALUES(secret.id,secret.organization_id,secret.team_id,
  fields->>10,fields->>11,fields->>12,fields->>13,(fields->>14)::bigint)
 ON CONFLICT ON CONSTRAINT product_webhook_key_comparisons_pkey DO UPDATE SET organization_id=EXCLUDED.organization_id,team_id=EXCLUDED.team_id,
  envelope_digest=EXCLUDED.envelope_digest,encryption_key_version=EXCLUDED.encryption_key_version,
  comparison_key_version=EXCLUDED.comparison_key_version,fingerprint=EXCLUDED.fingerprint,row_updated_ms=EXCLUDED.row_updated_ms;
 RETURN true;
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN false;
END $record$;
ALTER FUNCTION security.record_product_webhook_key_comparison(text) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.record_product_webhook_key_comparison(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.record_product_webhook_key_comparison(text) TO nessie_runtime;

-- Offline verified owner lineage only, invoked by the privileged migrator; no serving EXECUTE.
CREATE FUNCTION security.install_product_webhook_key_comparison(secret_id uuid,comparison_key_version text,fingerprint text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER VOLATILE SET search_path=pg_catalog,security AS $install$
DECLARE secret public.product_webhook_secrets;
BEGIN
 IF fingerprint!~'^[0-9a-f]{64}$' OR NOT EXISTS(SELECT 1 FROM security.scope_signing_keys k
  WHERE k.key_id=install_product_webhook_key_comparison.comparison_key_version AND k.revoked_at IS NULL AND k.not_before<=statement_timestamp()
   AND k.expires_at>statement_timestamp()) THEN RAISE EXCEPTION 'Private comparison metadata required'; END IF;
 SELECT p.* INTO secret FROM public.product_webhook_secrets p JOIN public.teams t ON t.id=p.team_id
  AND t.organization_id=p.organization_id AND NOT t.system_managed JOIN public.organizations o ON o.id=t.organization_id
  WHERE p.id=install_product_webhook_key_comparison.secret_id AND p.product_slug='deepsignal' AND p.isolation_state='active'
   AND o.external_org_id IS NOT DISTINCT FROM t.external_org_id
   AND ((o.external_org_id IS NULL AND t.external_team_id IS NULL)
     OR (o.external_org_id IS NOT NULL AND t.external_team_id IS NOT NULL)) FOR UPDATE OF p;
 IF secret.id IS NULL OR split_part(secret.ciphertext,'.',1)<>'nsk1'
  OR split_part(secret.ciphertext,'.',3)<>encode(convert_to('product.webhook','UTF8'),'base64') THEN
  RAISE EXCEPTION 'Verified active encrypted Team pointer required'; END IF;
 INSERT INTO security.product_webhook_key_comparisons VALUES(secret.id,secret.organization_id,secret.team_id,
  encode(public.digest(convert_to(secret.ciphertext,'UTF8')||decode('00','hex')||convert_to(secret.iv,'UTF8')
    ||decode('00','hex')||convert_to(secret.auth_tag,'UTF8'),'sha256'),'hex'),split_part(secret.ciphertext,'.',2),
  comparison_key_version,fingerprint,floor(extract(epoch FROM secret.updated_at)*1000)::bigint)
 ON CONFLICT ON CONSTRAINT product_webhook_key_comparisons_pkey DO UPDATE SET organization_id=EXCLUDED.organization_id,team_id=EXCLUDED.team_id,
  envelope_digest=EXCLUDED.envelope_digest,encryption_key_version=EXCLUDED.encryption_key_version,
  comparison_key_version=EXCLUDED.comparison_key_version,fingerprint=EXCLUDED.fingerprint,row_updated_ms=EXCLUDED.row_updated_ms;
END $install$;
REVOKE ALL ON FUNCTION security.install_product_webhook_key_comparison(uuid,text,text) FROM PUBLIC;

-- Only the private AUTH purpose dispatcher reaches this Boolean. No IDs, counts or ciphertexts leave it.
CREATE FUNCTION security.product_webhook_key_separation(comparison_key_version text,app_key_fingerprint text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $separate$
DECLARE control jsonb := security.current_control();
BEGIN
 IF control IS NULL OR control->>'kind'<>'worker_boot' OR control->>'operation'<>'auth_begin_purpose_capability'
  OR app_key_fingerprint!~'^[0-9a-f]{64}$' OR NOT EXISTS(SELECT 1 FROM security.scope_signing_keys k
   WHERE k.key_id=product_webhook_key_separation.comparison_key_version AND k.revoked_at IS NULL AND k.not_before<=statement_timestamp()
    AND k.expires_at>statement_timestamp()) THEN RETURN false; END IF;
 RETURN NOT EXISTS(SELECT 1 FROM public.product_webhook_secrets p LEFT JOIN security.product_webhook_key_comparisons a
  ON a.secret_id=p.id WHERE p.product_slug='deepsignal' AND p.isolation_state='active' AND (
   a.secret_id IS NULL OR a.organization_id<>p.organization_id OR a.team_id IS DISTINCT FROM p.team_id
   OR a.envelope_digest<>security.product_webhook_envelope_digest(p.ciphertext,p.iv,p.auth_tag)
   OR a.encryption_key_version<>split_part(p.ciphertext,'.',2)
   OR a.comparison_key_version<>product_webhook_key_separation.comparison_key_version
   OR a.row_updated_ms<>floor(extract(epoch FROM p.updated_at)*1000)::bigint
   OR a.fingerprint=product_webhook_key_separation.app_key_fingerprint));
END $separate$;
ALTER FUNCTION security.product_webhook_key_separation(text,text) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.product_webhook_key_separation(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.product_webhook_key_separation(text,text) TO nessie_auth_broker_owner;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 ('product_webhook_envelope_digest','record_product_webhook_key_comparison','install_product_webhook_key_comparison',
  'product_webhook_key_separation');
SELECT security.record_table_contracts('security',ARRAY['product_webhook_key_comparisons']);
SELECT security.record_table_contracts('public',ARRAY['product_webhook_secrets']);
