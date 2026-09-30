"""Compile fixed metadata selectors and sealed sweep capture operations."""
from collections import defaultdict
from dispatch_selectors import ROOT, compile_selectors, variants, literal, quote

sql, tables = compile_selectors()
grouped = defaultdict(list)
for operation in variants():
    grouped[operation['kind']].append(operation['variant'])
sql.append('''CREATE FUNCTION security.dispatch_variant_names(kind text) RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,security AS $variants$
 SELECT CASE kind ''' + ' '.join('WHEN ' + literal(k) + ' THEN ARRAY['
                                + ','.join(literal(v) for v in values) + ']::text[]'
                                for k, values in sorted(grouped.items())) + ''' ELSE NULL END
$variants$;''')
sql.append('''CREATE FUNCTION security.mechanical_source_capture_permitted(input jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $capture$
DECLARE control jsonb := security.current_control(); candidate jsonb; receipt security.sweep_claim_receipts;
BEGIN
 IF control IS NULL OR control->>'kind'<>'worker_boot' OR control->>'operation'<>'dispatch_claim_sweep_page'
  OR control->>'authorityRef'<>input->>'workerBootId' OR control->>'authorityFence'<>input->>'workerBootGeneration'
  OR control->>'principalId'<>input->>'principalId' THEN RETURN false; END IF;
 SELECT c.* INTO receipt FROM security.sweep_claim_receipts c JOIN security.worker_boot_receipts b ON b.id=c.worker_boot_id
  JOIN security.scope_deployments d ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
  WHERE c.target_id=(input->>'targetId')::uuid AND c.kind=input->>'kind'
   AND c.target_revision=input->>'revision' AND c.organization_id=(input->>'organizationId')::uuid
   AND c.team_id=(input->>'teamId')::uuid AND c.principal_kind='service' AND c.principal_id=control->>'principalId'
   AND c.worker_boot_id=(control->>'authorityRef')::uuid AND c.source_authority_ref IS NULL
   AND c.settled_at IS NULL AND c.lease_expires_at=(input->>'leaseUntil')::timestamptz
   AND c.issued_at=transaction_timestamp() AND b.revoked_at IS NULL AND b.expires_at>statement_timestamp();
 IF receipt.id IS NULL THEN RETURN false; END IF;
 candidate := security.dispatch_candidate_current(receipt.kind,receipt.source_variant,receipt.target_key);
 RETURN candidate IS NOT NULL AND candidate->>'authorityMode'='mechanical'
  AND candidate->>'revision'=receipt.target_revision AND candidate->>'organizationId'=receipt.organization_id::text
  AND candidate->>'teamId'=receipt.team_id::text;
END $capture$;''')
sql.append('''CREATE FUNCTION security.dispatch_claim_sweep_page(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $page$
DECLARE control jsonb := security.require_control(input,'dispatch_claim_sweep_page','nessie_dispatch_control');
 boot security.worker_boot_receipts; target security.sweep_target_refs; receipt security.sweep_claim_receipts;
 candidate jsonb; current_candidate jsonb; source security.source_authority_grants; captured jsonb;
 variants text[]; variant text; nonce text; ttl integer; next_attempt integer; result jsonb := '[]'::jsonb;
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['workerBootId','workerBootToken','kind','ttlSeconds']);
 IF control->>'kind'<>'worker_boot' THEN RAISE EXCEPTION 'Sweep boot required' USING ERRCODE='42501'; END IF;
 boot := security.dispatch_live_boot(control,input); ttl := (input->>'ttlSeconds')::integer;
 variants := security.dispatch_variant_names(input->>'kind');
 IF variants IS NULL OR ttl NOT BETWEEN 3 AND 120 THEN RAISE EXCEPTION 'Uncompiled sweep' USING ERRCODE='42501'; END IF;
 FOREACH variant IN ARRAY variants LOOP
  FOR candidate IN SELECT * FROM security.dispatch_candidate_rows(input->>'kind',variant,NULL,true) LOOP
   EXIT WHEN jsonb_array_length(result)>=100;
   INSERT INTO security.sweep_target_refs(kind,source_variant,target_table,target_key,organization_id,team_id,revision,metadata)
    VALUES(input->>'kind',variant,candidate->>'targetTable',candidate->>'targetKey',
     (candidate->>'organizationId')::uuid,(candidate->>'teamId')::uuid,candidate->>'revision',candidate->'metadata')
    ON CONFLICT(kind,source_variant,target_table,target_key,organization_id,team_id) DO NOTHING;
   SELECT * INTO target FROM security.sweep_target_refs r WHERE r.kind=input->>'kind' AND r.source_variant=variant
    AND r.target_table=candidate->>'targetTable' AND r.target_key=candidate->>'targetKey'
    AND r.organization_id=(candidate->>'organizationId')::uuid AND r.team_id=(candidate->>'teamId')::uuid
    FOR UPDATE SKIP LOCKED;
   IF target.id IS NULL OR EXISTS(SELECT 1 FROM security.sweep_claim_receipts c WHERE c.target_id=target.id
    AND c.settled_at IS NULL AND c.lease_expires_at>statement_timestamp()) THEN CONTINUE; END IF;
   current_candidate := security.dispatch_candidate_current(target.kind,target.source_variant,target.target_key);
   IF current_candidate IS NULL OR current_candidate->>'revision'<>candidate->>'revision'
    OR current_candidate->>'organizationId'<>target.organization_id::text
    OR current_candidate->>'teamId'<>target.team_id::text THEN CONTINUE; END IF;
   IF target.kind='execution_lease_renew' THEN
    IF to_regprocedure('security.dispatch_own_runner(uuid,uuid)') IS NULL THEN CONTINUE; END IF;
    IF NOT security.dispatch_own_runner(boot.id,(candidate->'metadata'->>'runner_id')::uuid) THEN CONTINUE; END IF;
   END IF;
   UPDATE security.sweep_claim_receipts SET settled_at=statement_timestamp() WHERE target_id=target.id AND settled_at IS NULL;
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
    last_claimed_at=statement_timestamp() WHERE id=target.id;
   INSERT INTO security.sweep_claim_receipts(target_id,target_table,target_key,kind,source_variant,organization_id,team_id,
    target_revision,worker_boot_id,attempt,fence,nonce_digest,principal_kind,principal_id,subject_version,
    authorizer_user_id,source_authority_kind,source_authority_ref,source_authority_fence,issued_at,lease_expires_at)
   VALUES(target.id,target.target_table,target.target_key,target.kind,target.source_variant,target.organization_id,target.team_id,
    candidate->>'revision',boot.id,next_attempt,encode(public.gen_random_bytes(32),'hex'),encode(public.digest(nonce,'sha256'),'hex'),
    COALESCE(source.principal_kind,'service'),COALESCE(source.principal_id,control->>'principalId'),
    COALESCE(source.subject_version,0),source.authorizer_user_id,source.source_kind,source.id,source.grant_fence,
    transaction_timestamp(),statement_timestamp()+make_interval(secs=>ttl)) RETURNING * INTO receipt;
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
 RETURN result;
END $page$;''')
names = ['dispatch_candidate_rows', 'dispatch_candidate_current', 'dispatch_variant_names',
         'mechanical_source_capture_permitted', 'dispatch_claim_sweep_page']
sql.append('''DO $closure$
DECLARE f record;
BEGIN
 FOR f IN SELECT p.oid::regprocedure signature,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='security' AND p.proname IN (''' + ','.join(literal(n) for n in names) + ''') LOOP
  EXECUTE format('ALTER FUNCTION %s OWNER TO nessie_dispatch_broker_owner',f.signature);
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f.signature);
  IF f.proname='dispatch_claim_sweep_page' THEN
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_dispatch_control',f.signature);
  ELSIF f.proname='mechanical_source_capture_permitted' THEN
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_auth_broker_owner,nessie_scope_verifier',f.signature);
  END IF;
 END LOOP;
END $closure$;''')
sql.append('''INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 (''' + ','.join(literal(n) for n in names) + ''');''')
sql.append("SELECT security.record_table_contracts('public',ARRAY[" + ','.join(literal(t) for t in tables) + ']);')
out = ROOT / 'api/prisma/migrations/20260930130300_compiled_exact_sweep_selectors/migration.sql'
out.parent.mkdir(exist_ok=True)
compiled = '\n'.join(sql) + '\n'
if out.exists():
    assert out.read_text() == compiled, 'Published migration is immutable; add a new migration.'
else:
    out.write_text(compiled)
print(f'Compiled {len(list(variants()))} exact selectors and {len(tables)} column-limited metadata tables.')
