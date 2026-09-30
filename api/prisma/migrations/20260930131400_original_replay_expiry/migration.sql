-- Reuse the fixed control cadence; no caller supplies a retention window.
ALTER FUNCTION security.dispatch_tick_cadence(text) RENAME TO dispatch_tick_cadence_before_replay;
UPDATE security.protected_catalogue SET object_name='dispatch_tick_cadence_before_replay'
 WHERE schema_name='security' AND object_name='dispatch_tick_cadence' AND object_kind='function' AND signature='25';
CREATE FUNCTION security.dispatch_tick_cadence(kind text) RETURNS integer
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,security AS $cadence$
 SELECT CASE WHEN $1='realtime_replay_prune' THEN 60 ELSE security.dispatch_tick_cadence_before_replay($1) END
$cadence$;
ALTER FUNCTION security.dispatch_tick_cadence(text) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_tick_cadence(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_tick_cadence(text) TO nessie_dispatch_control;

ALTER TABLE security.sweep_claim_receipts ADD COLUMN replay_tick_receipt_id uuid,
 ADD COLUMN replay_tick_fence text, ADD COLUMN replay_tick_nonce_digest text;
ALTER TABLE security.sweep_claim_receipts ADD CONSTRAINT original_replay_tick_tuple
 CHECK((replay_tick_receipt_id IS NULL AND replay_tick_fence IS NULL AND replay_tick_nonce_digest IS NULL)
  OR (kind='realtime_replay_prune' AND replay_tick_receipt_id IS NOT NULL
   AND replay_tick_fence IS NOT NULL AND replay_tick_nonce_digest IS NOT NULL
   AND replay_tick_fence ~ '^[0-9a-f]{64}$' AND replay_tick_nonce_digest ~ '^[0-9a-f]{64}$'));
ALTER TABLE security.sweep_claim_receipts ADD CONSTRAINT original_replay_tick
 FOREIGN KEY(replay_tick_receipt_id) REFERENCES security.control_tick_claims(id) ON DELETE RESTRICT;

CREATE FUNCTION security.dispatch_replay_tick_live(receipt security.sweep_claim_receipts) RETURNS boolean
LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $live$
 SELECT receipt.kind='realtime_replay_prune' AND receipt.source_variant IN ('primary','thread_stream_event')
  AND receipt.replay_tick_receipt_id IS NOT NULL AND EXISTS(
   SELECT 1 FROM security.control_tick_claims t JOIN security.worker_boot_receipts b ON b.id=t.worker_boot_id
    JOIN security.scope_deployments d ON d.singleton AND d.active
     AND d.audience=b.deployment_audience AND d.generation=b.generation
   WHERE t.id=receipt.replay_tick_receipt_id AND t.fence=receipt.replay_tick_fence
    AND t.nonce_digest=receipt.replay_tick_nonce_digest AND t.tick_kind='realtime_replay_prune'
    AND t.worker_boot_id=receipt.worker_boot_id AND t.settled_at IS NULL AND t.lease_expires_at>clock_timestamp()
    AND b.revoked_at IS NULL AND b.expires_at>clock_timestamp())
$live$;
ALTER FUNCTION security.dispatch_replay_tick_live(security.sweep_claim_receipts) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_replay_tick_live(security.sweep_claim_receipts) FROM PUBLIC;

ALTER FUNCTION security.dispatch_sweep_proof(jsonb) RENAME TO dispatch_sweep_proof_before_replay;
UPDATE security.protected_catalogue SET object_name='dispatch_sweep_proof_before_replay'
 WHERE schema_name='security' AND object_name='dispatch_sweep_proof' AND object_kind='function' AND signature='3802';
CREATE FUNCTION security.dispatch_sweep_proof(input jsonb) RETURNS security.sweep_claim_receipts
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $proof$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_sweep_proof_before_replay(input);
BEGIN
 IF receipt.kind='realtime_replay_prune' AND NOT security.dispatch_replay_tick_live(receipt) THEN
  RAISE EXCEPTION 'Original replay tick expired' USING ERRCODE='42501'; END IF;
 RETURN receipt;
END $proof$;
ALTER FUNCTION security.dispatch_sweep_proof(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_sweep_proof(jsonb) FROM PUBLIC;

-- Preserve every older selector and source branch; only this kind is corrected.
ALTER FUNCTION security.dispatch_candidate_rows(text,text,text,boolean) RENAME TO dispatch_candidate_rows_before_replay;
UPDATE security.protected_catalogue SET object_name='dispatch_candidate_rows_before_replay'
 WHERE schema_name='security' AND object_name='dispatch_candidate_rows' AND object_kind='function'
  AND signature='25 25 25 16';
ALTER FUNCTION security.dispatch_variant_names(text) RENAME TO dispatch_variant_names_before_replay;
UPDATE security.protected_catalogue SET object_name='dispatch_variant_names_before_replay'
 WHERE schema_name='security' AND object_name='dispatch_variant_names' AND object_kind='function' AND signature='25';
CREATE FUNCTION security.dispatch_variant_names(kind text) RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,security AS $variants$
 SELECT CASE WHEN $1='realtime_replay_prune' THEN ARRAY['primary','thread_stream_event']::text[]
  ELSE security.dispatch_variant_names_before_replay($1) END
$variants$;
ALTER FUNCTION security.dispatch_variant_names(text) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_variant_names(text) FROM PUBLIC;

-- The old compiled RPC still serves all other kinds. Replay needs its original
-- tick-bound batch and cannot borrow the unrestricted sweep-page entry.
ALTER FUNCTION security.dispatch_claim_sweep_page(jsonb) RENAME TO dispatch_claim_sweep_page_before_replay;
REVOKE EXECUTE ON FUNCTION security.dispatch_claim_sweep_page_before_replay(jsonb) FROM nessie_dispatch_control;
UPDATE security.protected_catalogue SET object_name='dispatch_claim_sweep_page_before_replay'
 WHERE schema_name='security' AND object_name='dispatch_claim_sweep_page' AND object_kind='function' AND signature='3802';
CREATE FUNCTION security.dispatch_claim_sweep_page(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $page$
BEGIN
 PERFORM security.require_control(input,'dispatch_claim_sweep_page','nessie_dispatch_control');
 IF input->>'kind'='realtime_replay_prune' THEN
  RAISE EXCEPTION 'Original replay tick required' USING ERRCODE='42501'; END IF;
 RETURN security.dispatch_claim_sweep_page_before_replay(input);
END $page$;
ALTER FUNCTION security.dispatch_claim_sweep_page(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_claim_sweep_page(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_claim_sweep_page(jsonb) TO nessie_dispatch_control;

CREATE FUNCTION security.dispatch_candidate_rows(
 input_kind text,input_variant text,target_key text,eligible boolean
) RETURNS SETOF jsonb LANGUAGE plpgsql SECURITY DEFINER VOLATILE
 SET search_path=pg_catalog,security SET timezone='UTC' AS $candidates$
BEGIN
 IF input_kind<>'realtime_replay_prune' THEN
  RETURN QUERY SELECT * FROM security.dispatch_candidate_rows_before_replay(input_kind,input_variant,target_key,eligible);
  RETURN;
 END IF;
 IF input_kind='realtime_replay_prune' AND input_variant='primary' THEN
  RETURN QUERY WITH root AS (SELECT "created_at","delivery_kind","expires_at","id","isolation_state","organization_id","replayable","team_id",(expires_at <= clock_timestamp() OR (expires_at IS NULL AND created_at <= clock_timestamp()-interval '24 hours')) AS due FROM public."realtime_events" WHERE "realtime_events".isolation_state='active' AND "realtime_events".organization_id IS NOT NULL AND "realtime_events".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','realtime_replay_prune','sourceVariant','primary','targetTable','realtime_events','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('created_at',r."created_at",'delivery_kind',r."delivery_kind",'expires_at',r."expires_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'replayable',r."replayable",'team_id',r."team_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='realtime_replay_prune' AND target.source_variant='primary'
     AND target.target_table='realtime_events' AND target.target_key=r."id"::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE true AND (NOT eligible OR ((r.due) AND NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())))
   ORDER BY target.last_claimed_at NULLS FIRST,r."id" LIMIT 20)
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;
 IF input_kind='realtime_replay_prune' AND input_variant='thread_stream_event' THEN
  RETURN QUERY WITH root AS (SELECT "created_at","id","isolation_state","organization_id","team_id",(created_at <= clock_timestamp()-interval '24 hours') AS due FROM public."thread_stream_events" WHERE "thread_stream_events".isolation_state='active' AND "thread_stream_events".organization_id IS NOT NULL AND "thread_stream_events".team_id IS NOT NULL AND (target_key IS NULL OR "id"::text=target_key)), selected AS (
   SELECT jsonb_build_object('kind','realtime_replay_prune','sourceVariant','thread_stream_event','targetTable','thread_stream_events','targetKey',r."id"::text,'organizationId',r.organization_id,'teamId',r.team_id,'authorityMode','mechanical','sourceAuthorityRef',NULL::uuid,'sourceAuthorityFence',NULL::text,'metadata',(jsonb_build_object('created_at',r."created_at",'id',r."id",'isolation_state',r."isolation_state",'organization_id',r."organization_id",'team_id',r."team_id"))) AS data FROM root r LEFT JOIN security.sweep_target_refs target
    ON target.kind='realtime_replay_prune' AND target.source_variant='thread_stream_event'
     AND target.target_table='thread_stream_events' AND target.target_key=r."id"::text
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
ALTER FUNCTION security.dispatch_candidate_rows(text,text,text,boolean) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_candidate_rows(text,text,text,boolean) FROM PUBLIC;
ALTER FUNCTION security.dispatch_candidate_current(text,text,text) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_candidate_current(text,text,text) FROM PUBLIC;
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."realtime_events";
DROP POLICY IF EXISTS fixed_sweep_metadata ON public."thread_stream_events";
GRANT SELECT("created_at","delivery_kind","expires_at","id","isolation_state","organization_id","replayable","team_id") ON public."realtime_events" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."realtime_events" FOR SELECT TO nessie_dispatch_broker_owner USING("realtime_events".isolation_state='active' AND "realtime_events".organization_id IS NOT NULL AND "realtime_events".team_id IS NOT NULL);
GRANT SELECT("created_at","id","isolation_state","organization_id","team_id") ON public."thread_stream_events" TO nessie_dispatch_broker_owner;
CREATE POLICY fixed_sweep_metadata ON public."thread_stream_events" FOR SELECT TO nessie_dispatch_broker_owner USING("thread_stream_events".isolation_state='active' AND "thread_stream_events".organization_id IS NOT NULL AND "thread_stream_events".team_id IS NOT NULL);
CREATE FUNCTION security.dispatch_claim_replay_expiry_batch(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $page$
DECLARE control jsonb := security.require_control(input,'dispatch_claim_replay_expiry_batch','nessie_dispatch_control');
 boot security.worker_boot_receipts; target security.sweep_target_refs; receipt security.sweep_claim_receipts;
 candidate jsonb; current_candidate jsonb; source security.source_authority_grants; captured jsonb;
 variants text[]; variant text; nonce text; ttl integer; next_attempt integer; result jsonb := '[]'::jsonb;
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['workerBootId','workerBootToken','receiptId','fence','nonce','tickKind']);
 IF control->>'kind'<>'worker_boot' THEN RAISE EXCEPTION 'Sweep boot required' USING ERRCODE='42501'; END IF;
 boot := security.dispatch_live_boot(control,input); ttl := 120;
 IF NOT security.control_tick_proof_active(input,'realtime_replay_prune') THEN
  RAISE EXCEPTION 'Original replay tick required' USING ERRCODE='42501'; END IF;
 variants := security.dispatch_variant_names('realtime_replay_prune');
 IF variants IS NULL OR ttl NOT BETWEEN 3 AND 120 THEN RAISE EXCEPTION 'Uncompiled sweep' USING ERRCODE='42501'; END IF;
 FOREACH variant IN ARRAY variants LOOP
  FOR candidate IN SELECT * FROM security.dispatch_candidate_rows('realtime_replay_prune',variant,NULL,true) LOOP
   EXIT WHEN jsonb_array_length(result)>=100;
   INSERT INTO security.sweep_target_refs(kind,source_variant,target_table,target_key,organization_id,team_id,revision,metadata)
    VALUES('realtime_replay_prune',variant,candidate->>'targetTable',candidate->>'targetKey',
     (candidate->>'organizationId')::uuid,(candidate->>'teamId')::uuid,candidate->>'revision',candidate->'metadata')
    ON CONFLICT(kind,source_variant,target_table,target_key,organization_id,team_id) DO NOTHING;
   SELECT * INTO target FROM security.sweep_target_refs r WHERE r.kind='realtime_replay_prune' AND r.source_variant=variant
    AND r.target_table=candidate->>'targetTable' AND r.target_key=candidate->>'targetKey'
    AND r.organization_id=(candidate->>'organizationId')::uuid AND r.team_id=(candidate->>'teamId')::uuid
    FOR UPDATE SKIP LOCKED;
   IF target.id IS NULL OR EXISTS(SELECT 1 FROM security.sweep_claim_receipts c WHERE c.target_id=target.id
    AND c.settled_at IS NULL AND c.lease_expires_at>clock_timestamp()) THEN CONTINUE; END IF;
   current_candidate := security.dispatch_candidate_current(target.kind,target.source_variant,target.target_key);
   IF current_candidate IS NULL OR current_candidate->>'revision'<>candidate->>'revision'
    OR current_candidate->>'organizationId'<>target.organization_id::text
    OR current_candidate->>'teamId'<>target.team_id::text THEN CONTINUE; END IF;
   IF target.kind='execution_lease_renew' THEN
    IF to_regprocedure('security.dispatch_own_runner(uuid,uuid)') IS NULL THEN CONTINUE; END IF;
    IF NOT security.dispatch_own_runner(boot.id,(candidate->'metadata'->>'runner_id')::uuid) THEN CONTINUE; END IF;
   END IF;
   UPDATE security.sweep_claim_receipts SET settled_at=clock_timestamp() WHERE target_id=target.id AND settled_at IS NULL;
   SELECT COALESCE(max(c.attempt),0)+1 INTO next_attempt FROM security.sweep_claim_receipts c WHERE c.target_id=target.id;
   nonce := encode(public.gen_random_bytes(32),'hex');
   IF candidate->>'authorityMode'='configured_human' THEN
    SELECT * INTO source FROM security.source_authority_grants g WHERE g.id=(candidate->>'sourceAuthorityRef')::uuid
     AND g.grant_fence=candidate->>'sourceAuthorityFence' AND g.principal_kind='user'
     AND security.source_authority_active(g.id,g.grant_fence,target.organization_id,target.team_id,
      g.principal_kind,g.principal_id,g.subject_version::text);
    IF source.id IS NULL THEN CONTINUE; END IF;
   ELSE source := NULL; END IF;
   UPDATE security.sweep_target_refs SET revision=candidate->>'revision',metadata=candidate->'metadata',
    last_claimed_at=clock_timestamp() WHERE id=target.id;
   INSERT INTO security.sweep_claim_receipts(target_id,target_table,target_key,kind,source_variant,organization_id,team_id,
    target_revision,worker_boot_id,attempt,fence,nonce_digest,principal_kind,principal_id,subject_version,
    authorizer_user_id,source_authority_kind,source_authority_ref,source_authority_fence,issued_at,lease_expires_at)
   VALUES(target.id,target.target_table,target.target_key,target.kind,target.source_variant,target.organization_id,target.team_id,
    candidate->>'revision',boot.id,next_attempt,encode(public.gen_random_bytes(32),'hex'),encode(public.digest(nonce,'sha256'),'hex'),
    COALESCE(source.principal_kind,'service'),COALESCE(source.principal_id,control->>'principalId'),
    COALESCE(source.subject_version,0),source.authorizer_user_id,source.source_kind,source.id,source.grant_fence,
    transaction_timestamp(),clock_timestamp()+make_interval(secs=>ttl)) RETURNING * INTO receipt;
   UPDATE security.sweep_claim_receipts SET replay_tick_receipt_id=(input->>'receiptId')::uuid,
    replay_tick_fence=input->>'fence',replay_tick_nonce_digest=encode(public.digest(input->>'nonce','sha256'),'hex')
    WHERE id=receipt.id RETURNING * INTO receipt;
   IF NOT security.control_tick_proof_active(input,'realtime_replay_prune') THEN
    RAISE EXCEPTION 'Original replay tick expired' USING ERRCODE='42501'; END IF;
   IF candidate->>'authorityMode'='mechanical' THEN
    captured := security.capture_mechanical_source_authority(jsonb_build_object('mode','mechanical','kind',target.kind,
     'targetId',target.id::text,'revision',receipt.target_revision,'organizationId',target.organization_id::text,
     'teamId',target.team_id::text,'principalId',control->>'principalId','workerBootId',boot.id::text,
     'workerBootGeneration',boot.generation::text,'leaseUntil',receipt.lease_expires_at::text));
    IF captured IS NULL THEN RAISE EXCEPTION 'Exact mechanical capture refused' USING ERRCODE='42501'; END IF;
    UPDATE security.sweep_claim_receipts SET source_authority_kind=captured->>'kind',
     source_authority_ref=(captured->>'id')::uuid,source_authority_fence=captured->>'fence'
     WHERE id=receipt.id;
   END IF;
   result := result || jsonb_build_array(jsonb_build_object('id',target.id,'organizationId',target.organization_id,
    'teamId',target.team_id,'revision',receipt.target_revision,'receiptId',receipt.id,'sourceVariant',target.source_variant,
    'fence',receipt.fence,'nonce',nonce,'workerBootId',boot.id));
  END LOOP;
 END LOOP;
 IF NOT security.control_tick_proof_active(input,'realtime_replay_prune') THEN
  RAISE EXCEPTION 'Original replay tick expired' USING ERRCODE='42501'; END IF;
 RETURN result;
END $page$;
ALTER FUNCTION security.dispatch_claim_replay_expiry_batch(jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_claim_replay_expiry_batch(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_claim_replay_expiry_batch(jsonb) TO nessie_dispatch_control;
CREATE OR REPLACE FUNCTION security.mechanical_target_binding(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $binding$
DECLARE control jsonb := security.current_control(); result jsonb;
BEGIN
  IF control IS NULL OR control->>'kind'<>'worker_boot' OR (control->>'operation' NOT IN ('dispatch_claim_sweep_page','dispatch_claim_replay_expiry_batch') OR (control->>'operation'='dispatch_claim_replay_expiry_batch' AND input->>'kind' IS DISTINCT FROM 'realtime_replay_prune'))
    OR jsonb_typeof(input) IS DISTINCT FROM 'object'
    OR input-ARRAY['mode','kind','targetId','revision','organizationId','teamId','principalId',
      'workerBootId','workerBootGeneration','leaseUntil']<>'{}'::jsonb
    OR (SELECT count(*) FROM jsonb_object_keys(input))<>10
    OR EXISTS(SELECT 1 FROM jsonb_each(input) p WHERE jsonb_typeof(p.value) IS DISTINCT FROM 'string')
    OR input->>'mode'<>'mechanical' OR input->>'principalId'<>control->>'principalId'
    OR input->>'workerBootId'<>control->>'authorityRef' OR input->>'workerBootGeneration'<>control->>'authorityFence'
    OR to_regprocedure('security.mechanical_source_capture_permitted(jsonb)') IS NULL
    OR NOT security.mechanical_source_capture_permitted(input) THEN RETURN NULL; END IF;
  SELECT jsonb_build_object('externalOrganizationId',o.external_org_id,'externalTeamId',t.external_team_id) INTO result
    FROM public.teams t JOIN public.organizations o ON o.id=t.organization_id
    WHERE t.id=(input->>'teamId')::uuid AND t.organization_id=(input->>'organizationId')::uuid AND NOT t.system_managed
    AND ((o.external_org_id IS NULL AND t.external_team_id IS NULL) OR (o.external_org_id IS NOT NULL
      AND t.external_team_id IS NOT NULL AND t.external_org_id=o.external_org_id));
  RETURN result;
END $binding$;
CREATE OR REPLACE FUNCTION security.capture_mechanical_source_authority(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $mechanical$
DECLARE control jsonb := security.current_control(); grant_row security.source_authority_grants;
  binding jsonb;
BEGIN
  IF control IS NULL OR control->>'kind'<>'worker_boot' OR (control->>'operation' NOT IN ('dispatch_claim_sweep_page','dispatch_claim_replay_expiry_batch') OR (control->>'operation'='dispatch_claim_replay_expiry_batch' AND input->>'kind' IS DISTINCT FROM 'realtime_replay_prune'))
    OR jsonb_typeof(input) IS DISTINCT FROM 'object'
    OR input-ARRAY['mode','kind','targetId','revision','organizationId','teamId','principalId',
      'workerBootId','workerBootGeneration','leaseUntil']<>'{}'::jsonb
    OR (SELECT count(*) FROM jsonb_object_keys(input))<>10
    OR EXISTS(SELECT 1 FROM jsonb_each(input) p WHERE jsonb_typeof(p.value) IS DISTINCT FROM 'string')
    OR NOT pg_has_role(session_user,'nessie_dispatch_control','MEMBER')
    OR input->>'principalId'<>control->>'principalId' OR input->>'workerBootId'<>control->>'authorityRef'
    OR input->>'workerBootGeneration'<>control->>'authorityFence' OR input->>'mode'<>'mechanical'
    OR input->>'kind' IS NULL OR input->>'targetId' IS NULL OR input->>'revision' IS NULL
    OR (input->>'leaseUntil')::timestamptz<=clock_timestamp()
    OR (input->>'leaseUntil')::timestamptz>clock_timestamp()+interval '15 minutes' THEN
    RAISE EXCEPTION 'Mechanical source capture refused' USING ERRCODE='42501'; END IF;
  IF to_regprocedure('security.mechanical_source_capture_permitted(jsonb)') IS NULL
    OR NOT security.mechanical_source_capture_permitted(input) THEN
    RAISE EXCEPTION 'Mechanical target provenance refused' USING ERRCODE='42501'; END IF;
  binding := security.mechanical_target_binding(input);
  IF binding IS NULL THEN RAISE EXCEPTION 'Mechanical target owner refused' USING ERRCODE='42501'; END IF;
  INSERT INTO security.source_authority_grants(organization_id,team_id,mode,principal_kind,principal_id,subject_version,
    source_kind,source_ref,source_generation,issuing_authority_kind,issuing_authority_ref,issuing_authority_fence,
    external_org_id,external_team_id,expires_at)
  VALUES((input->>'organizationId')::uuid,(input->>'teamId')::uuid,'mechanical','service',control->>'principalId',0,
    'mechanical_target',(input->>'targetId')::uuid,NULL,'mechanical_target',(control->>'authorityRef')::uuid,
    control->>'authorityFence',binding->>'externalOrganizationId',binding->>'externalTeamId',
    (input->>'leaseUntil')::timestamptz) RETURNING * INTO grant_row;
  RETURN jsonb_build_object('id',grant_row.id,'kind',grant_row.source_kind,'fence',grant_row.grant_fence,'authorizerUserId',NULL);
END $mechanical$;
CREATE OR REPLACE FUNCTION security.mechanical_source_capture_permitted(input jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE control jsonb := security.current_control(); candidate jsonb; receipt security.sweep_claim_receipts;
BEGIN
 IF control IS NULL OR control->>'kind'<>'worker_boot' OR (control->>'operation' NOT IN ('dispatch_claim_sweep_page','dispatch_claim_replay_expiry_batch') OR (control->>'operation'='dispatch_claim_replay_expiry_batch' AND input->>'kind' IS DISTINCT FROM 'realtime_replay_prune'))
  OR control->>'authorityRef'<>input->>'workerBootId' OR control->>'authorityFence'<>input->>'workerBootGeneration'
  OR control->>'principalId'<>input->>'principalId' THEN RETURN false; END IF;
 SELECT c.* INTO receipt FROM security.sweep_claim_receipts c JOIN security.worker_boot_receipts b ON b.id=c.worker_boot_id
  JOIN security.scope_deployments d ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
  WHERE c.target_id=(input->>'targetId')::uuid AND c.kind=input->>'kind'
   AND c.target_revision=input->>'revision' AND c.organization_id=(input->>'organizationId')::uuid
   AND c.team_id=(input->>'teamId')::uuid AND c.principal_kind='service' AND c.principal_id=control->>'principalId'
   AND c.worker_boot_id=(control->>'authorityRef')::uuid AND c.source_authority_ref IS NULL
   AND c.settled_at IS NULL AND c.lease_expires_at=(input->>'leaseUntil')::timestamptz
   AND c.issued_at=transaction_timestamp() AND b.revoked_at IS NULL AND b.expires_at>clock_timestamp();
 IF control->>'operation'='dispatch_claim_replay_expiry_batch'
  AND NOT security.dispatch_replay_tick_live(receipt) THEN RETURN false; END IF;
 IF receipt.id IS NULL THEN RETURN false; END IF;
 candidate := security.dispatch_candidate_current(receipt.kind,receipt.source_variant,receipt.target_key);
 RETURN candidate IS NOT NULL AND candidate->>'authorityMode'='mechanical'
  AND candidate->>'revision'=receipt.target_revision AND candidate->>'organizationId'=receipt.organization_id::text
  AND candidate->>'teamId'=receipt.team_id::text;
END $capture$;
DO $role$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_replay_erasure_owner') THEN
  CREATE ROLE nessie_replay_erasure_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_replay_erasure_owner'
  AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)) THEN
  RAISE EXCEPTION 'Unsafe fixed replay erasure owner'; END IF;
END $role$;
GRANT USAGE ON SCHEMA public,security TO nessie_replay_erasure_owner;
GRANT EXECUTE ON FUNCTION security.dispatch_maintenance_begin(jsonb,text,text,boolean),
 security.dispatch_maintenance_receipt(),security.dispatch_maintenance_finish(),
 security.dispatch_replay_tick_live(security.sweep_claim_receipts),security.current_control()
 TO nessie_replay_erasure_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,created_at,expires_at,delivery_kind,replayable),DELETE
 ON public.realtime_events TO nessie_replay_erasure_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,created_at),DELETE
 ON public.thread_stream_events TO nessie_replay_erasure_owner;

CREATE FUNCTION security.replay_erasure_row_permitted(target_table text,row_id text,org uuid,team uuid,
 created timestamptz,expires timestamptz,delivery_kind text,replayable boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security SET timezone='UTC' AS $row$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_receipt(); control jsonb:=security.current_control();
BEGIN
 IF control->>'operation' IS DISTINCT FROM 'dispatch_delete_claimed_expired_event' OR receipt.id IS NULL
  OR NOT security.dispatch_replay_tick_live(receipt) OR receipt.target_table IS DISTINCT FROM target_table
  OR receipt.target_key IS DISTINCT FROM row_id OR receipt.organization_id IS DISTINCT FROM org
  OR receipt.team_id IS DISTINCT FROM team THEN RETURN false; END IF;
 IF target_table='realtime_events' AND receipt.source_variant='primary' THEN
  RETURN (expires IS NOT NULL AND expires<=clock_timestamp()
    OR expires IS NULL AND created<=clock_timestamp()-interval '24 hours')
   AND receipt.target_revision=encode(public.digest(jsonb_build_object('created_at',created,'delivery_kind',delivery_kind,
    'expires_at',expires,'id',row_id::bigint,'isolation_state','active','organization_id',org,
    'replayable',replayable,'team_id',team)::text,'sha256'),'hex');
 ELSIF target_table='thread_stream_events' AND receipt.source_variant='thread_stream_event' THEN
  RETURN created<=clock_timestamp()-interval '24 hours'
   AND receipt.target_revision=encode(public.digest(jsonb_build_object('created_at',created,'id',row_id::bigint,
    'isolation_state','active','organization_id',org,'team_id',team)::text,'sha256'),'hex');
 END IF;
 RETURN false;
EXCEPTION WHEN data_exception THEN RETURN false;
END $row$;
ALTER FUNCTION security.replay_erasure_row_permitted(text,text,uuid,uuid,timestamptz,timestamptz,text,boolean)
 OWNER TO nessie_replay_erasure_owner;
REVOKE ALL ON FUNCTION security.replay_erasure_row_permitted(text,text,uuid,uuid,timestamptz,timestamptz,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.replay_erasure_row_permitted(text,text,uuid,uuid,timestamptz,timestamptz,text,boolean)
 TO nessie_dispatch_broker_owner;
CREATE POLICY original_replay_erasure ON public.realtime_events TO nessie_replay_erasure_owner
 USING(isolation_state='active' AND security.replay_erasure_row_permitted('realtime_events',id::text,
  organization_id,team_id,created_at,expires_at,delivery_kind,replayable));
CREATE POLICY original_replay_erasure ON public.thread_stream_events TO nessie_replay_erasure_owner
 USING(isolation_state='active' AND security.replay_erasure_row_permitted('thread_stream_events',id::text,
  organization_id,team_id,created_at,NULL,NULL,NULL));

ALTER FUNCTION security.dispatch_maintenance_write_permitted(text,text,jsonb,jsonb)
 RENAME TO dispatch_maintenance_write_before_replay;
UPDATE security.protected_catalogue SET object_name='dispatch_maintenance_write_before_replay'
 WHERE schema_name='security' AND object_name='dispatch_maintenance_write_permitted' AND object_kind='function'
  AND signature='25 25 3802 3802';
CREATE FUNCTION security.dispatch_maintenance_write_permitted(target_table text,verb text,old_row jsonb,new_row jsonb)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $write$
BEGIN
 IF target_table IN ('realtime_events','thread_stream_events')
  AND security.current_control()->>'operation'='dispatch_delete_claimed_expired_event' THEN
  RETURN verb='delete' AND old_row->>'isolation_state'='active'
   AND security.replay_erasure_row_permitted(target_table,old_row->>'id',(old_row->>'organization_id')::uuid,
    (old_row->>'team_id')::uuid,(old_row->>'created_at')::timestamptz,(old_row->>'expires_at')::timestamptz,
    old_row->>'delivery_kind',(old_row->>'replayable')::boolean);
 END IF;
 RETURN security.dispatch_maintenance_write_before_replay(target_table,verb,old_row,new_row);
END $write$;
ALTER FUNCTION security.dispatch_maintenance_write_permitted(text,text,jsonb,jsonb) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_maintenance_write_permitted(text,text,jsonb,jsonb) FROM PUBLIC;

CREATE FUNCTION security.dispatch_delete_claimed_expired_event(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $delete$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_delete_claimed_expired_event','realtime_replay_prune'); changed boolean;
BEGIN
 IF NOT security.dispatch_replay_tick_live(receipt) THEN
  RAISE EXCEPTION 'Original replay tick expired' USING ERRCODE='42501'; END IF;
 IF receipt.target_table='realtime_events' AND receipt.source_variant='primary' THEN
  DELETE FROM public.realtime_events WHERE id=receipt.target_key::bigint
   AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active';
 ELSIF receipt.target_table='thread_stream_events' AND receipt.source_variant='thread_stream_event' THEN
  DELETE FROM public.thread_stream_events WHERE id=receipt.target_key::bigint
   AND organization_id=receipt.organization_id AND team_id=receipt.team_id AND isolation_state='active';
 ELSE RAISE EXCEPTION 'Uncompiled replay lane' USING ERRCODE='42501'; END IF;
 changed:=FOUND;
 -- A row-lock wait can outlive a tick or source without changing the row. The
 -- post-delete check is in this same transaction, so expiry rolls deletion back.
 IF NOT security.dispatch_replay_tick_live(receipt) THEN
  RAISE EXCEPTION 'Original replay tick expired' USING ERRCODE='42501'; END IF;
 PERFORM security.dispatch_maintenance_finish();
 RETURN jsonb_build_object('changed',changed);
END $delete$;
ALTER FUNCTION security.dispatch_delete_claimed_expired_event(jsonb) OWNER TO nessie_replay_erasure_owner;
REVOKE ALL ON FUNCTION security.dispatch_delete_claimed_expired_event(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.dispatch_delete_claimed_expired_event(jsonb) TO nessie_dispatch_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('dispatch_tick_cadence','dispatch_variant_names','dispatch_candidate_rows','dispatch_claim_sweep_page','dispatch_replay_tick_live','dispatch_claim_replay_expiry_batch','replay_erasure_row_permitted','dispatch_maintenance_write_permitted','dispatch_delete_claimed_expired_event','dispatch_sweep_proof');
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('dispatch_candidate_current','capture_mechanical_source_authority','mechanical_target_binding','mechanical_source_capture_permitted','dispatch_claim_sweep_page_before_replay','dispatch_maintenance_begin','dispatch_maintenance_receipt','dispatch_maintenance_finish','dispatch_candidate_rows_before_replay','dispatch_variant_names_before_replay','dispatch_tick_cadence_before_replay','dispatch_sweep_proof_before_replay','dispatch_maintenance_write_before_replay') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
SELECT security.record_table_contracts('public',ARRAY['realtime_events','thread_stream_events']);
SELECT security.record_table_contracts('security',ARRAY['sweep_claim_receipts','control_tick_claims']);
