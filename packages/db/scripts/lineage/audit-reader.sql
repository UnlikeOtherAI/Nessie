-- Original JS codec is the sole hash verifier. SQL seals only the exact byte witness after locks.
CREATE FUNCTION security.offline_read_v1_audit_page(batch uuid,org uuid,after_created timestamp,
 after_id uuid,take integer) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $audit$
BEGIN
 PERFORM security.offline_require_batch(batch);
 IF take NOT BETWEEN 1 AND 256 OR (after_created IS NULL)<>(after_id IS NULL)
  OR NOT EXISTS(SELECT 1 FROM security.offline_verified_team_bindings WHERE batch_id=batch AND organization_id=org) THEN
  RAISE EXCEPTION 'Original audit integrity purpose refused' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT jsonb_build_object('id',a.id,'createdAt',to_char(a.created_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'entryHash',a.entry_hash,'prevHash',a.prev_hash,
  'organizationId',a.organization_id,'teamId',a.team_id,'projectId',a.project_id,'channelId',a.channel_id,
  'actorType',a.actor_type,'actorId',a.actor_id,'action',a.action,'resourceType',a.resource_type,
  'resourceId',a.resource_id,'outcome',a.outcome,'reason',a.reason,'metadata',a.metadata,'requestId',a.request_id,
  'ipAddress',a.ip_address,'userAgent',a.user_agent)
 FROM public.audit_logs a WHERE a.organization_id=org AND a.chain_version=1
  AND (after_created IS NULL OR (a.created_at,a.id)>(after_created,after_id)) ORDER BY a.created_at,a.id LIMIT take;
END $audit$;

CREATE FUNCTION security.offline_v1_audit_walk_digest(batch uuid,org uuid) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $audit$
DECLARE result text;
BEGIN
 PERFORM security.offline_require_batch(batch);
 IF NOT EXISTS(SELECT 1 FROM security.offline_verified_team_bindings WHERE batch_id=batch AND organization_id=org) THEN
  RAISE EXCEPTION 'Original audit integrity purpose refused' USING ERRCODE='42501'; END IF;
 SELECT encode(public.digest(COALESCE(jsonb_agg(jsonb_build_array(a.id,
  encode(public.digest((to_jsonb(a)-'owning_team_id'-'chain_version'-'chain_anchor_digest'-'isolation_state')::text,
   'sha256'),'hex')) ORDER BY a.created_at,a.id),'[]'::jsonb)::text,'sha256'),'hex')
  INTO result FROM public.audit_logs a WHERE a.organization_id=org AND a.chain_version=1;
 RETURN result;
END $audit$;

CREATE FUNCTION security.offline_seal_v1_audit_checkpoint(batch uuid,org uuid,walk_digest text,
 final_digest text,verified_count bigint) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $audit$
#variable_conflict use_variable
DECLARE actual_final text; actual_count bigint; receipt_digest text; previous record;
BEGIN
 PERFORM security.offline_require_batch(batch);
 PERFORM 1 FROM security.offline_activation_batches WHERE id=batch AND state='snapshot' FOR UPDATE;
 IF NOT FOUND OR walk_digest!~'^[0-9a-f]{64}$' OR final_digest!~'^[0-9a-f]{64}$' OR verified_count<0 THEN
  RAISE EXCEPTION 'Complete original audit walk required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.audit.v1.offline-checkpoint:'||org::text,0));
 PERFORM 1 FROM public.organizations WHERE id=org FOR UPDATE;
 PERFORM 1 FROM public.audit_logs WHERE organization_id=org AND chain_version=1 ORDER BY created_at,id FOR UPDATE;
 IF security.offline_v1_audit_walk_digest(batch,org) IS DISTINCT FROM walk_digest THEN
  RAISE EXCEPTION 'Original audit bytes changed after locking' USING ERRCODE='40001'; END IF;
 IF EXISTS(SELECT 1 FROM (SELECT a.prev_hash,lag(a.entry_hash) OVER(ORDER BY a.created_at,a.id) expected
  FROM public.audit_logs a WHERE a.organization_id=org AND a.chain_version=1 AND a.entry_hash IS NOT NULL) q
  WHERE q.prev_hash IS DISTINCT FROM q.expected) THEN
  RAISE EXCEPTION 'Original audit predecessor chain is broken' USING ERRCODE='23514'; END IF;
 SELECT count(*),(array_agg(a.entry_hash ORDER BY a.created_at DESC,a.id DESC))[1] INTO actual_count,actual_final
  FROM public.audit_logs a WHERE a.organization_id=org AND a.chain_version=1 AND a.entry_hash IS NOT NULL;
 actual_final:=COALESCE(actual_final,encode(public.digest('nessie.audit.v1.empty-verified-chain.v1','sha256'),'hex'));
 IF actual_count<>verified_count OR actual_final<>final_digest THEN
  RAISE EXCEPTION 'Original audit checkpoint differs' USING ERRCODE='23514'; END IF;
 SELECT encode(public.digest('nessie.audit.v1.offline-checkpoint.v1:'||b.registry_digest||':'||b.backup_digest||':'
  ||walk_digest||':'||final_digest,'sha256'),'hex') INTO receipt_digest FROM security.offline_activation_batches b WHERE b.id=batch;
 SELECT * INTO previous FROM security.audit_v1_checkpoints WHERE organization_id=org;
 IF FOUND THEN
  IF previous.final_digest<>final_digest OR previous.verified_count<>verified_count THEN
   RAISE EXCEPTION 'A historical checkpoint cannot be reset' USING ERRCODE='23514'; END IF;
  UPDATE security.offline_activation_batches SET audit_walks=audit_walks||jsonb_build_object(org::text,
   jsonb_build_object('walkDigest',walk_digest,'checkpointDigest',previous.migration_receipt_digest)) WHERE id=batch;
  RETURN previous.migration_receipt_digest;
 END IF;
 INSERT INTO security.audit_v1_checkpoints(organization_id,chain_version,final_digest,migration_receipt_digest,verified_count)
  VALUES(org,1,final_digest,receipt_digest,verified_count);
 UPDATE security.offline_activation_batches SET audit_walks=audit_walks||jsonb_build_object(org::text,
  jsonb_build_object('walkDigest',walk_digest,'checkpointDigest',receipt_digest)) WHERE id=batch;
 RETURN receipt_digest;
END $audit$;

CREATE FUNCTION security.offline_install_historical_audit_anchors(batch uuid,reviewed_digest text) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $audit$
DECLARE binding record; anchor text; previous text;
BEGIN
 PERFORM security.offline_require_batch(batch);
 PERFORM 1 FROM security.offline_activation_batches WHERE id=batch AND preview_digest=reviewed_digest AND state='applied' FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM security.offline_activation_permits p WHERE p.batch_id=batch
  AND p.backend_pid=pg_backend_pid() AND p.transaction_id=txid_current() AND p.preview_digest=reviewed_digest) THEN
  RAISE EXCEPTION 'Applied reviewed historical transaction required' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM security.offline_verified_team_bindings b LEFT JOIN security.audit_v1_checkpoints c
  ON c.organization_id=b.organization_id WHERE b.batch_id=batch AND (c.organization_id IS NULL OR NOT EXISTS(
   SELECT 1 FROM security.offline_activation_batches a WHERE a.id=batch
    AND a.audit_walks->b.organization_id::text->>'checkpointDigest'=c.migration_receipt_digest))) THEN
  RAISE EXCEPTION 'Every original org needs its complete audit checkpoint' USING ERRCODE='42501'; END IF;
 FOR binding IN SELECT b.*,c.migration_receipt_digest,c.final_digest FROM security.offline_verified_team_bindings b
  JOIN security.audit_v1_checkpoints c ON c.organization_id=b.organization_id WHERE b.batch_id=batch
  ORDER BY b.organization_id,b.team_id LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('audit_chain:v2:'||binding.organization_id::text||':'||binding.team_id::text,0));
  anchor:=encode(public.digest('nessie.audit.historical-team-genesis.v1:'||binding.organization_id::text||':'
   ||binding.team_id::text||':'||binding.proof_digest||':'||binding.migration_receipt_digest||':'||reviewed_digest,'sha256'),'hex');
  SELECT anchor_digest INTO previous FROM security.audit_v2_anchors WHERE organization_id=binding.organization_id
   AND team_id=binding.team_id AND chain_version=2;
  IF FOUND THEN
   IF previous IS DISTINCT FROM anchor THEN RAISE EXCEPTION 'An existing Team genesis cannot be replaced' USING ERRCODE='23514'; END IF;
  ELSE
   INSERT INTO security.audit_v2_anchors(organization_id,team_id,chain_version,anchor_digest)
    VALUES(binding.organization_id,binding.team_id,2,anchor);
  END IF;
 END LOOP;
 RETURN true;
END $audit$;
