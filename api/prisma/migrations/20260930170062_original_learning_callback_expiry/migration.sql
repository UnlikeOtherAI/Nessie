-- AUTH220 EXPIRY DRAFT
ALTER FUNCTION security.dispatch_candidate_rows(text,text,text,boolean) RENAME TO dispatch_candidate_rows_before_learning_expiry;
UPDATE security.protected_catalogue SET object_name='dispatch_candidate_rows_before_learning_expiry' WHERE schema_name='security' AND object_name='dispatch_candidate_rows' AND object_kind='function' AND signature='25 25 25 16';
ALTER FUNCTION security.dispatch_variant_names(text) RENAME TO dispatch_variant_names_before_learning_expiry;
UPDATE security.protected_catalogue SET object_name='dispatch_variant_names_before_learning_expiry' WHERE schema_name='security' AND object_name='dispatch_variant_names' AND object_kind='function' AND signature='25';
CREATE FUNCTION security.dispatch_candidate_rows(
 input_kind text,input_variant text,target_key text,eligible boolean
) RETURNS SETOF jsonb LANGUAGE plpgsql SECURITY DEFINER VOLATILE
 SET search_path=pg_catalog,security SET timezone='UTC' AS $candidates$
BEGIN
 IF input_kind<>'learning_callback_expiry' THEN
  RETURN QUERY SELECT * FROM security.dispatch_candidate_rows_before_learning_expiry(input_kind,input_variant,target_key,eligible);
  RETURN;
 END IF;
 IF input_kind='learning_callback_expiry' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "created_at","expires_at","id","isolation_state","organization_id","team_id",(expires_at <= clock_timestamp()) AS due FROM public."learning_source_grants" WHERE "learning_source_grants".isolation_state='active' AND "learning_source_grants".organization_id IS NOT NULL AND "learning_source_grants".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','learning_callback_expiry','sourceVariant','primary','targetTable','learning_source_grants','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('created_at',r."created_at",'expires_at',r."expires_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'team_id',r."team_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='learning_callback_expiry' AND target.source_variant='primary'
     AND target.target_table='learning_source_grants' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 RAISE EXCEPTION 'Uncompiled sweep selector' USING ERRCODE='42501';
END $candidates$;
CREATE OR REPLACE FUNCTION security.dispatch_candidate_current(kind text,variant text,target_key text)
 RETURNS jsonb LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $current$
 SELECT candidate FROM security.dispatch_candidate_rows(kind,variant,target_key,false) candidate LIMIT 1
$current$;
CREATE FUNCTION security.dispatch_variant_names(kind text) RETURNS text[]
 LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,security AS $variants$
 SELECT CASE WHEN $1='learning_callback_expiry' THEN ARRAY['primary']::text[]
  ELSE security.dispatch_variant_names_before_learning_expiry($1) END
$variants$;
ALTER FUNCTION security.dispatch_candidate_rows(text,text,text,boolean) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_candidate_rows(text,text,text,boolean) FROM PUBLIC;
ALTER FUNCTION security.dispatch_candidate_current(text,text,text) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_candidate_current(text,text,text) FROM PUBLIC;
ALTER FUNCTION security.dispatch_variant_names(text) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_variant_names(text) FROM PUBLIC;
GRANT SELECT("created_at","expires_at","id","isolation_state","organization_id","team_id") ON public."learning_source_grants" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."learning_source_grants" FOR SELECT TO nessie_dispatch_broker_owner USING("learning_source_grants".isolation_state='active' AND "learning_source_grants".organization_id IS NOT NULL AND "learning_source_grants".team_id IS NOT NULL);
DO $role$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_learning_erasure_owner') THEN
  CREATE ROLE nessie_learning_erasure_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_learning_erasure_owner'
  AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)) THEN
  RAISE EXCEPTION 'Unsafe fixed learning erasure owner'; END IF;
END $role$;
GRANT USAGE ON SCHEMA public,security TO nessie_learning_erasure_owner;
GRANT EXECUTE ON FUNCTION security.dispatch_maintenance_begin(jsonb,text,text,boolean),
 security.dispatch_maintenance_finish(),security.current_control() TO nessie_learning_erasure_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,created_at,expires_at),UPDATE(id),DELETE
 ON public.learning_source_grants TO nessie_learning_erasure_owner;
GRANT SELECT(jti,grant_id,expires_at),DELETE
 ON public.learning_authority_requests TO nessie_learning_erasure_owner;
GRANT SELECT(grant_id,organization_id,team_id,expires_at),DELETE
 ON security.learning_callback_sources TO nessie_learning_erasure_owner;

-- The terminal receipt is the same original claim, settled in this transaction.
-- Its source and BOOT remain live; deletion never substitutes another target.
CREATE FUNCTION security.learning_expiry_receipt(terminal boolean DEFAULT false)
 RETURNS security.sweep_claim_receipts LANGUAGE plpgsql SECURITY DEFINER VOLATILE
 SET search_path=pg_catalog,security AS $receipt$
DECLARE control jsonb:=security.current_control(); receipt security.sweep_claim_receipts;
BEGIN
 IF NOT pg_has_role(session_user,'nessie_dispatch_control','MEMBER') OR control IS NULL
  OR control->>'operation' IS DISTINCT FROM 'dispatch_prune_original_learning_callback'
  OR (control->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000 THEN RETURN NULL; END IF;
 SELECT c.* INTO receipt FROM security.sweep_claim_receipts c
  JOIN security.worker_boot_receipts b ON b.id=c.worker_boot_id
  JOIN security.scope_deployments d ON d.singleton AND d.active
   AND d.audience=b.deployment_audience AND d.generation=b.generation
  JOIN security.source_authority_grants g ON g.id=c.source_authority_ref
  WHERE c.id=(control->>'authorityRef')::uuid AND security.dispatch_sweep_control_matches(control,c)
   AND c.kind='learning_callback_expiry' AND c.source_variant='primary'
   AND c.target_table='learning_source_grants' AND c.principal_kind='service'
   AND c.source_authority_kind='mechanical_target' AND c.lease_expires_at>clock_timestamp()
   AND c.admission_expires_at>clock_timestamp() AND c.admission_digest=c.nonce_digest
   AND c.effect_backend_pid=pg_backend_pid() AND c.effect_full_xid=pg_current_xact_id()::text
   AND ((terminal AND c.effect_terminal AND c.settled_at IS NOT NULL)
    OR (NOT terminal AND NOT c.effect_terminal AND c.settled_at IS NULL))
   AND b.revoked_at IS NULL AND b.expires_at>clock_timestamp()
   AND g.grant_fence=c.source_authority_fence AND g.mode='mechanical'
   AND g.organization_id=c.organization_id AND g.team_id=c.team_id
   AND g.principal_kind=c.principal_kind AND g.principal_id=c.principal_id
   AND g.subject_version=c.subject_version AND g.source_kind='mechanical_target'
   AND g.source_ref=c.target_id AND g.issuing_authority_ref=b.id
   AND g.issuing_authority_fence=b.generation::text
   AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp()
  FOR SHARE OF b,g;
 RETURN receipt;
END $receipt$;
ALTER FUNCTION security.learning_expiry_receipt(boolean) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.learning_expiry_receipt(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.learning_expiry_receipt(boolean) TO nessie_learning_erasure_owner;

CREATE FUNCTION security.learning_expiry_row_permitted(grant_id uuid,org uuid,team uuid,expires timestamp,
 created timestamp DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE
 SET search_path=pg_catalog,security SET timezone='UTC' AS $row$
DECLARE receipt security.sweep_claim_receipts:=security.learning_expiry_receipt(false);
BEGIN
 IF receipt.id IS NULL OR receipt.target_key IS DISTINCT FROM grant_id::text
  OR receipt.organization_id IS DISTINCT FROM org OR receipt.team_id IS DISTINCT FROM team
  OR expires IS NULL OR expires>clock_timestamp() THEN RETURN false; END IF;
 RETURN created IS NULL OR receipt.target_revision=encode(public.digest(jsonb_build_object(
  'created_at',created,'expires_at',expires,'id',grant_id,'isolation_state','active',
  'organization_id',org,'team_id',team)::text,'sha256'),'hex');
END $row$;
ALTER FUNCTION security.learning_expiry_row_permitted(uuid,uuid,uuid,timestamp,timestamp)
 OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.learning_expiry_row_permitted(uuid,uuid,uuid,timestamp,timestamp) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.learning_expiry_row_permitted(uuid,uuid,uuid,timestamp,timestamp)
 TO nessie_learning_erasure_owner;
CREATE FUNCTION security.learning_expiry_replay_permitted(grant_id uuid,expires timestamp) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security SET timezone='UTC' AS $replay$
DECLARE receipt security.sweep_claim_receipts:=security.learning_expiry_receipt(false);
BEGIN
 RETURN receipt.id IS NOT NULL AND receipt.target_key=grant_id::text AND expires<=clock_timestamp()
  AND EXISTS(SELECT 1 FROM security.learning_callback_sources s WHERE s.grant_id=learning_expiry_replay_permitted.grant_id
   AND s.organization_id=receipt.organization_id AND s.team_id=receipt.team_id AND s.expires_at<=clock_timestamp());
END $replay$;
ALTER FUNCTION security.learning_expiry_replay_permitted(uuid,timestamp) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.learning_expiry_replay_permitted(uuid,timestamp) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.learning_expiry_replay_permitted(uuid,timestamp) TO nessie_learning_erasure_owner;
CREATE POLICY original_learning_erasure ON public.learning_source_grants TO nessie_learning_erasure_owner
 USING(isolation_state='active' AND security.learning_expiry_row_permitted(id,organization_id,team_id,expires_at,created_at))
 WITH CHECK(false);
CREATE POLICY original_learning_erasure ON public.learning_authority_requests TO nessie_learning_erasure_owner
 USING(security.learning_expiry_replay_permitted(grant_id,expires_at)) WITH CHECK(false);
CREATE POLICY original_learning_erasure ON security.learning_callback_sources TO nessie_learning_erasure_owner
 USING(security.learning_expiry_row_permitted(grant_id,organization_id,team_id,expires_at AT TIME ZONE 'UTC')) WITH CHECK(false);

CREATE FUNCTION security.dispatch_prune_original_learning_callback(input jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security SET timezone='UTC' AS $delete$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_prune_original_learning_callback','learning_callback_expiry'); changed boolean;
BEGIN
 PERFORM id FROM public.learning_source_grants WHERE id=receipt.target_key::uuid FOR UPDATE;
 IF NOT FOUND OR (security.learning_expiry_receipt(false)).id IS NULL THEN
  RAISE EXCEPTION 'Original learning expiry target refused' USING ERRCODE='42501'; END IF;
 DELETE FROM public.learning_authority_requests WHERE grant_id=receipt.target_key::uuid;
 DELETE FROM security.learning_callback_sources WHERE grant_id=receipt.target_key::uuid
  AND organization_id=receipt.organization_id AND team_id=receipt.team_id;
 DELETE FROM public.learning_source_grants WHERE id=receipt.target_key::uuid
  AND organization_id=receipt.organization_id AND team_id=receipt.team_id;
 changed:=FOUND;
 IF NOT changed OR (security.learning_expiry_receipt(false)).id IS NULL THEN
  RAISE EXCEPTION 'Original learning expiry lifetime ended' USING ERRCODE='42501'; END IF;
 PERFORM security.dispatch_maintenance_finish();
 RETURN jsonb_build_object('changed',changed);
END $delete$;
ALTER FUNCTION security.dispatch_prune_original_learning_callback(jsonb) OWNER TO nessie_learning_erasure_owner;
REVOKE ALL ON FUNCTION security.dispatch_prune_original_learning_callback(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_prune_original_learning_callback(jsonb) TO nessie_dispatch_control;

CREATE FUNCTION security.recheck_learning_expiry_commit() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security SET timezone='UTC' AS $commit$
DECLARE receipt security.sweep_claim_receipts; target uuid;
BEGIN
 -- The offline migrator is never a serving login; catalogue installation checks that separation.
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=session_user AND rolsuper) THEN
  RETURN NULL; END IF;
 receipt:=security.learning_expiry_receipt(true);
 IF TG_TABLE_NAME='learning_source_grants' THEN target:=OLD.id; ELSE target:=OLD.grant_id; END IF;
 IF receipt.id IS NULL OR receipt.target_key IS DISTINCT FROM target::text OR OLD.expires_at>clock_timestamp() THEN
  RAISE EXCEPTION 'Original learning expiry expired before commit' USING ERRCODE='42501'; END IF;
 IF TG_TABLE_NAME<>'learning_authority_requests' THEN
  IF receipt.organization_id IS DISTINCT FROM OLD.organization_id OR receipt.team_id IS DISTINCT FROM OLD.team_id THEN
   RAISE EXCEPTION 'Original learning expiry owner changed' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NULL;
END $commit$;
ALTER FUNCTION security.recheck_learning_expiry_commit() OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.recheck_learning_expiry_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER original_learning_expiry_commit AFTER DELETE ON public.learning_source_grants
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_learning_expiry_commit();
CREATE CONSTRAINT TRIGGER original_learning_expiry_commit AFTER DELETE ON public.learning_authority_requests
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_learning_expiry_commit();
CREATE CONSTRAINT TRIGGER original_learning_expiry_commit AFTER DELETE ON security.learning_callback_sources
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_learning_expiry_commit();

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('dispatch_candidate_rows','dispatch_variant_names','learning_expiry_receipt','learning_expiry_row_permitted','learning_expiry_replay_permitted','dispatch_prune_original_learning_callback','recheck_learning_expiry_commit');
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('dispatch_candidate_rows_before_learning_expiry','dispatch_variant_names_before_learning_expiry','dispatch_candidate_current','dispatch_maintenance_begin','dispatch_maintenance_finish','current_control') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
SELECT security.record_table_contracts('public',ARRAY['learning_source_grants','learning_authority_requests']);
SELECT security.record_table_contracts('security',ARRAY['learning_callback_sources']);
