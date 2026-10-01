-- All names/target statements are compiled. These functions have no serving/control ACL.
CREATE FUNCTION security.offline_require_batch(batch uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $offline$
#variable_conflict use_variable
BEGIN
 IF NOT pg_has_role(session_user,'nessie_data_owner','MEMBER') OR NOT EXISTS(
  SELECT 1 FROM security.offline_activation_batches WHERE id=batch AND registry_digest=__REGISTRY_DIGEST__
   AND state IN ('snapshot','preview','applied')) THEN
  RAISE EXCEPTION 'Original offline activation batch required' USING ERRCODE='42501'; END IF;
END $offline$;

CREATE FUNCTION security.offline_begin_activation(backup_digest text,drain_digest text) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $offline$
#variable_conflict use_variable
DECLARE result uuid:=gen_random_uuid();
BEGIN
 IF NOT pg_has_role(session_user,'nessie_data_owner','MEMBER') OR backup_digest!~'^[0-9a-f]{64}$'
  OR drain_digest!~'^[0-9a-f]{64}$' THEN
  RAISE EXCEPTION 'Protected backup and drain evidence required' USING ERRCODE='42501'; END IF;
 INSERT INTO security.offline_activation_batches(id,registry_digest,backup_digest,drain_digest)
  VALUES(result,__REGISTRY_DIGEST__,backup_digest,drain_digest);
 RETURN result;
END $offline$;

CREATE FUNCTION security.offline_bind_team(batch uuid,org uuid,team uuid,source_kind text,
 external_org text,external_team text,proof_digest text) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $offline$
#variable_conflict use_variable
DECLARE o record; t record; prior record;
BEGIN
 PERFORM security.offline_require_batch(batch);
 PERFORM 1 FROM security.offline_activation_batches WHERE id=batch AND state='snapshot' FOR UPDATE;
 IF NOT FOUND OR proof_digest!~'^[0-9a-f]{64}$' THEN
  RAISE EXCEPTION 'Frozen original binding evidence required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||org::text||':'||team::text,2300));
 SELECT id,external_org_id INTO o FROM public.organizations WHERE id=org FOR UPDATE;
 SELECT id,organization_id,external_org_id,external_team_id,system_managed INTO t FROM public.teams WHERE id=team FOR UPDATE;
 IF t.id IS NULL OR o.id IS NULL OR t.system_managed OR (t.organization_id IS NOT NULL AND t.organization_id<>org) THEN
  RAISE EXCEPTION 'Real original Team binding refused' USING ERRCODE='23514'; END IF;
 IF source_kind='explicit_local_installation' THEN
  IF NOT security.local_identity_enabled() OR o.external_org_id IS NOT NULL OR t.external_org_id IS NOT NULL
   OR t.external_team_id IS NOT NULL OR external_org IS NOT NULL OR external_team IS NOT NULL THEN
   RAISE EXCEPTION 'Explicit no-IdP binding refused' USING ERRCODE='23514'; END IF;
 ELSIF source_kind='independent_uoa_directory_receipt' THEN
  IF external_org IS NULL OR external_team IS NULL OR o.external_org_id IS DISTINCT FROM external_org
   OR t.external_org_id IS DISTINCT FROM external_org OR t.external_team_id IS DISTINCT FROM external_team THEN
   RAISE EXCEPTION 'Independently verified issuer pair refused' USING ERRCODE='23514'; END IF;
 ELSE RAISE EXCEPTION 'Unknown original binding source' USING ERRCODE='23514'; END IF;
 IF t.organization_id IS NULL AND NOT EXISTS(SELECT 1 FROM security.migration_receipts a
  WHERE a.object_kind='legacy_team_project_anchor' AND a.object_id=team::text
   AND a.evidence->>'projectOrganizationId'=org::text AND a.evidence->>'systemManaged'='false') THEN
  RAISE EXCEPTION 'Original structural org lineage refused' USING ERRCODE='23514'; END IF;
 SELECT * INTO prior FROM security.offline_verified_team_bindings WHERE batch_id=batch AND team_id=team;
 IF FOUND THEN
  RETURN prior.organization_id=org AND prior.source_kind=source_kind AND prior.external_org_id IS NOT DISTINCT FROM external_org
   AND prior.external_team_id IS NOT DISTINCT FROM external_team AND prior.proof_digest=proof_digest;
 END IF;
 UPDATE public.teams SET organization_id=org WHERE id=team AND organization_id IS NULL;
 INSERT INTO security.offline_verified_team_bindings(batch_id,organization_id,team_id,source_kind,
  external_org_id,external_team_id,proof_digest) VALUES(batch,org,team,source_kind,external_org,external_team,proof_digest);
 RETURN true;
END $offline$;

CREATE FUNCTION security.offline_stage_activation_row(batch uuid,snapshot jsonb,decision jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $offline$
#variable_conflict use_variable
DECLARE actual jsonb; component text; allowed text[]:=ARRAY['ROOT_UNPROVEN','OWNER_CONFLICT','SOURCE_MISSING',
 'SOURCE_QUARANTINED','SOURCE_PROVENANCE_UNPROVEN','PARENT_EQUATION_REFUSED',
 'PRIVATE_AUDIENCE_NOT_PRESERVED','PRIVATE_SOURCE_CONFLICT'];
BEGIN
 PERFORM security.offline_require_batch(batch);
 PERFORM 1 FROM security.offline_activation_batches WHERE id=batch AND state='snapshot' FOR UPDATE;
 IF NOT FOUND OR jsonb_typeof(snapshot)<>'object' OR jsonb_typeof(decision)<>'object'
  OR snapshot->>'key' IS DISTINCT FROM decision->>'key'
  OR (SELECT count(*) FROM jsonb_object_keys(decision))<>8
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(decision) k WHERE k<>ALL(ARRAY['key','revisionDigest','component',
   'disposition','owner','privateUserId','reasons','rootProofDigests']))
  OR decision->>'revisionDigest' IS DISTINCT FROM snapshot->>'revisionDigest'
  OR decision->>'disposition' NOT IN ('eligible','quarantine')
  OR jsonb_typeof(decision->'component')<>'array' OR jsonb_array_length(decision->'component') NOT BETWEEN 1 AND 4096
  OR NOT decision->'component' ? (decision->>'key') OR jsonb_typeof(decision->'reasons')<>'array'
  OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(decision->'reasons') r WHERE r<>ALL(allowed))
  OR jsonb_typeof(decision->'rootProofDigests')<>'array' OR jsonb_array_length(decision->'rootProofDigests')>10000
  OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(decision->'rootProofDigests') p WHERE p!~'^[0-9a-f]{64}$') THEN
  RAISE EXCEPTION 'Closed offline decision refused' USING ERRCODE='23514'; END IF;
 actual:=security.offline_read_activation_row(batch,snapshot->>'key');
 IF actual IS NULL OR actual IS DISTINCT FROM snapshot THEN
  RAISE EXCEPTION 'Original snapshot revision changed' USING ERRCODE='40001'; END IF;
 IF decision->>'disposition'='eligible' AND (jsonb_array_length(actual->'refusals')<>0
  OR jsonb_array_length(decision->'reasons')<>0 OR jsonb_typeof(decision->'owner')<>'object'
  OR (actual->>'organizationId' IS NOT NULL AND actual->>'organizationId' IS DISTINCT FROM decision->'owner'->>'organizationId')
  OR (actual->>'teamId' IS NOT NULL AND actual->>'teamId' IS DISTINCT FROM decision->'owner'->>'teamId')
  OR (actual->>'privateUserId' IS NOT NULL AND actual->>'privateUserId' IS DISTINCT FROM decision->>'privateUserId')
  OR NOT EXISTS(SELECT 1 FROM security.offline_verified_team_bindings b WHERE b.batch_id=batch
   AND b.organization_id::text=decision->'owner'->>'organizationId' AND b.team_id::text=decision->'owner'->>'teamId')) THEN
  RAISE EXCEPTION 'Independent original ownership refused' USING ERRCODE='23514'; END IF;
 IF decision->>'disposition'='quarantine' AND (jsonb_array_length(decision->'reasons')=0
  OR decision->'owner'<>'null'::jsonb OR decision->'privateUserId'<>'null'::jsonb) THEN
  RAISE EXCEPTION 'Unproved ownership cannot be assigned' USING ERRCODE='23514'; END IF;
 component:=encode(public.digest((decision->'component')::text,'sha256'),'hex');
 IF EXISTS(SELECT 1 FROM security.offline_activation_rows WHERE batch_id=batch AND row_key=snapshot->>'key') THEN
  RETURN EXISTS(SELECT 1 FROM security.offline_activation_rows r WHERE r.batch_id=batch AND r.row_key=snapshot->>'key'
   AND r.snapshot=snapshot AND r.decision=decision AND r.component_digest=component);
 END IF;
 INSERT INTO security.offline_activation_rows(batch_id,row_key,snapshot,decision,component_digest)
  VALUES(batch,snapshot->>'key',snapshot,decision,component);
 RETURN true;
END $offline$;

CREATE FUNCTION security.offline_finish_snapshot(batch uuid,expected_count integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $offline$
#variable_conflict use_variable
DECLARE entry record; snapshot_hash text; preview_hash text; root_proofs jsonb;
BEGIN
 PERFORM security.offline_require_batch(batch);
 PERFORM 1 FROM security.offline_activation_batches WHERE id=batch AND state='snapshot' FOR UPDATE;
 IF NOT FOUND OR expected_count NOT BETWEEN 0 AND 50000
  OR (SELECT count(*) FROM security.offline_activation_rows WHERE batch_id=batch)<>expected_count
  OR (SELECT COALESCE(sum(octet_length(snapshot::text)),0) FROM security.offline_activation_rows WHERE batch_id=batch)>67108864 THEN
  RAISE EXCEPTION 'Complete original snapshot required' USING ERRCODE='23514'; END IF;
 IF NOT security.offline_original_snapshot_complete(batch) THEN
  RAISE EXCEPTION 'An original registered row was omitted from the snapshot' USING ERRCODE='40001'; END IF;
 IF EXISTS(SELECT 1 FROM security.offline_verified_team_bindings b WHERE b.batch_id=batch AND NOT EXISTS(
  SELECT 1 FROM security.offline_activation_batches a JOIN security.audit_v1_checkpoints c ON c.organization_id=b.organization_id
   WHERE a.id=batch AND a.audit_walks->b.organization_id::text->>'checkpointDigest'=c.migration_receipt_digest)) THEN
  RAISE EXCEPTION 'Complete original audit checkpoint required before preview' USING ERRCODE='42501'; END IF;
 FOR entry IN SELECT * FROM security.offline_activation_rows WHERE batch_id=batch ORDER BY row_key LOOP
  IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(entry.decision->'component') member
   LEFT JOIN security.offline_activation_rows p ON p.batch_id=batch AND p.row_key=member
   WHERE p.row_key IS NULL OR p.component_digest<>entry.component_digest)
   OR (SELECT count(*) FROM security.offline_activation_rows p WHERE p.batch_id=batch
    AND p.component_digest=entry.component_digest)<>jsonb_array_length(entry.decision->'component') THEN
   RAISE EXCEPTION 'Original component membership differs' USING ERRCODE='23514'; END IF;
  IF entry.decision->>'disposition'='eligible' THEN
   IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(entry.snapshot->'sources') source
    LEFT JOIN security.offline_activation_rows p ON p.batch_id=batch AND p.row_key=source
    WHERE p.row_key IS NULL OR p.decision->>'disposition'<>'eligible'
     OR p.decision->'owner' IS DISTINCT FROM entry.decision->'owner'
     OR (p.decision->>'privateUserId' IS NOT NULL AND p.decision->>'privateUserId' IS DISTINCT FROM entry.decision->>'privateUserId'))
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(entry.snapshot->'roots') root
     WHERE root->'owner' IS DISTINCT FROM entry.decision->'owner') THEN
    RAISE EXCEPTION 'Every original source must agree' USING ERRCODE='23514'; END IF;
   IF NOT (WITH RECURSIVE lineage(key) AS (SELECT entry.row_key UNION
     SELECT source FROM lineage l JOIN security.offline_activation_rows p ON p.row_key=l.key AND p.batch_id=batch
     CROSS JOIN LATERAL jsonb_array_elements_text(p.snapshot->'sources') source)
    SELECT count(*)<=10000 AND bool_or(jsonb_array_length(p.snapshot->'roots')>0)
     FROM lineage l JOIN security.offline_activation_rows p ON p.row_key=l.key AND p.batch_id=batch) THEN
    RAISE EXCEPTION 'A cycle cannot establish its own root' USING ERRCODE='23514'; END IF;
   WITH RECURSIVE lineage(key) AS (SELECT entry.row_key UNION
    SELECT source FROM lineage l JOIN security.offline_activation_rows p ON p.row_key=l.key AND p.batch_id=batch
    CROSS JOIN LATERAL jsonb_array_elements_text(p.snapshot->'sources') source)
   SELECT COALESCE(jsonb_agg(proof ORDER BY proof),'[]'::jsonb) INTO root_proofs FROM (
    SELECT DISTINCT root->>'proofDigest' AS proof FROM lineage l
    JOIN security.offline_activation_rows p ON p.row_key=l.key AND p.batch_id=batch
    CROSS JOIN LATERAL jsonb_array_elements(p.snapshot->'roots') root) distinct_proofs;
   IF root_proofs IS DISTINCT FROM entry.decision->'rootProofDigests' THEN
    RAISE EXCEPTION 'Exact propagated original root receipts required' USING ERRCODE='23514'; END IF;
  END IF;
 END LOOP;
 SELECT encode(public.digest(COALESCE(jsonb_agg(snapshot ORDER BY row_key),'[]'::jsonb)::text,'sha256'),'hex'),
  encode(public.digest(COALESCE(jsonb_agg(jsonb_build_object('snapshot',snapshot,'decision',decision)
   ORDER BY row_key),'[]'::jsonb)::text,'sha256'),'hex') INTO snapshot_hash,preview_hash
  FROM security.offline_activation_rows WHERE batch_id=batch;
 UPDATE security.offline_activation_batches SET snapshot_digest=snapshot_hash,preview_digest=preview_hash,state='preview' WHERE id=batch;
 RETURN jsonb_build_object('snapshotDigest',snapshot_hash,'previewDigest',preview_hash);
END $offline$;

CREATE FUNCTION security.offline_apply_component(batch uuid,preview_digest text,component_digest text) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $offline$
#variable_conflict use_variable
DECLARE entry record; target_record record; actual jsonb; next_digest text; receipt uuid; amount integer;
BEGIN
 PERFORM security.offline_require_batch(batch);
 PERFORM 1 FROM security.offline_activation_batches b WHERE b.id=batch AND b.state IN ('preview','applied')
  AND b.preview_digest=preview_digest FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Exact reviewed preview required' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM security.offline_activation_permits p WHERE p.batch_id=batch
  AND p.backend_pid=pg_backend_pid() AND p.transaction_id=txid_current() AND p.preview_digest=preview_digest) THEN
  RAISE EXCEPTION 'Original application transaction permit required' USING ERRCODE='42501'; END IF;
 SELECT count(*) INTO amount FROM security.offline_activation_rows r WHERE r.batch_id=batch AND r.component_digest=component_digest;
 IF amount NOT BETWEEN 1 AND 4096 THEN RAISE EXCEPTION 'Bounded original component required' USING ERRCODE='23514'; END IF;
 FOR entry IN SELECT DISTINCT decision->'owner'->>'organizationId' AS org,decision->'owner'->>'teamId' AS team
  FROM security.offline_activation_rows r WHERE r.batch_id=batch AND r.component_digest=component_digest
   AND r.decision->>'disposition'='eligible' ORDER BY org,team LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||entry.org||':'||entry.team,2300));
  PERFORM 1 FROM security.offline_verified_team_bindings b JOIN public.teams t ON t.id=b.team_id
   JOIN public.organizations o ON o.id=b.organization_id WHERE b.batch_id=batch AND b.organization_id::text=entry.org
    AND b.team_id::text=entry.team AND t.organization_id=b.organization_id AND NOT t.system_managed
    AND (b.source_kind='explicit_local_installation' AND security.local_identity_enabled()
     AND o.external_org_id IS NULL AND t.external_org_id IS NULL AND t.external_team_id IS NULL
     OR b.source_kind='independent_uoa_directory_receipt' AND o.external_org_id=b.external_org_id
      AND t.external_org_id=b.external_org_id AND t.external_team_id=b.external_team_id) FOR UPDATE OF b,t,o;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original root binding changed' USING ERRCODE='40001'; END IF;
 END LOOP;
 -- Locks all compiled original rows and their direct source revisions before any write.
 FOR target_record IN SELECT DISTINCT q.row_key FROM security.offline_activation_rows q WHERE q.batch_id=batch
  AND (q.component_digest=component_digest OR row_key IN (SELECT source FROM security.offline_activation_rows r
   CROSS JOIN LATERAL jsonb_array_elements_text(r.snapshot->'sources') source
   WHERE r.batch_id=batch AND r.component_digest=component_digest)) ORDER BY row_key LOOP
  IF NOT security.offline_lock_activation_row(batch,target_record.row_key) THEN
   RAISE EXCEPTION 'Original source disappeared' USING ERRCODE='40001'; END IF;
  actual:=security.offline_read_activation_row(batch,target_record.row_key);
  IF NOT EXISTS(SELECT 1 FROM security.offline_activation_rows q WHERE q.batch_id=batch AND q.row_key=target_record.row_key
   AND actual->>'revisionDigest'=COALESCE(q.applied_digest,q.snapshot->>'revisionDigest')) THEN
   RAISE EXCEPTION 'Original parent revision changed after locking' USING ERRCODE='40001'; END IF;
 END LOOP;
 FOR entry IN SELECT * FROM security.offline_activation_rows r WHERE r.batch_id=batch AND r.component_digest=component_digest ORDER BY row_key LOOP
  actual:=security.offline_read_activation_row(batch,entry.row_key);
  IF actual->>'revisionDigest' IS DISTINCT FROM COALESCE(entry.applied_digest,entry.snapshot->>'revisionDigest')
   OR actual->>'preservedDigest' IS DISTINCT FROM entry.snapshot->>'preservedDigest'
   OR actual->'sources' IS DISTINCT FROM entry.snapshot->'sources' OR actual->'roots' IS DISTINCT FROM entry.snapshot->'roots' THEN
   RAISE EXCEPTION 'Original row/source revision changed after locking' USING ERRCODE='40001'; END IF;
  IF entry.applied_at IS NOT NULL THEN CONTINUE; END IF;
  IF entry.decision->>'disposition'='eligible' AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(entry.snapshot->'sources') source
   LEFT JOIN security.offline_activation_rows p ON p.batch_id=batch AND p.row_key=source
   WHERE p.row_key IS NULL OR (p.component_digest<>entry.component_digest AND p.applied_at IS NULL)
    OR p.decision->>'disposition'<>'eligible' OR p.decision->'owner'<>entry.decision->'owner') THEN
   RAISE EXCEPTION 'Original parent must be activated first' USING ERRCODE='23514'; END IF;
  UPDATE security.offline_activation_permits p SET row_key=entry.row_key WHERE p.batch_id=batch
   AND p.backend_pid=pg_backend_pid() AND p.transaction_id=txid_current() AND p.preview_digest=preview_digest;
  IF NOT security.offline_stamp_activation_row(batch,entry.row_key) THEN
   RAISE EXCEPTION 'Fixed ownership/state sidecar update refused' USING ERRCODE='23514'; END IF;
  UPDATE security.offline_activation_permits SET row_key=NULL WHERE batch_id=batch
   AND backend_pid=pg_backend_pid() AND transaction_id=txid_current();
 END LOOP;
 -- Explicit current reference and parent checks are required despite migrator trigger exemptions.
 FOR entry IN SELECT * FROM security.offline_activation_rows r WHERE r.batch_id=batch AND r.component_digest=component_digest ORDER BY row_key LOOP
  IF entry.decision->>'disposition'='eligible' AND NOT security.offline_validate_activation_row(batch,entry.row_key) THEN
   RAISE EXCEPTION 'Final original reference/parent equations refused' USING ERRCODE='23514'; END IF;
  actual:=security.offline_read_activation_row(batch,entry.row_key);
  IF actual->>'preservedDigest' IS DISTINCT FROM entry.snapshot->>'preservedDigest' THEN
   RAISE EXCEPTION 'Original bytes changed' USING ERRCODE='40001'; END IF;
  IF entry.applied_at IS NULL THEN
   INSERT INTO security.migration_receipts(object_kind,object_id,evidence,proof_digest,
    destination_organization_id,destination_team_id,verified_at)
   VALUES('offline_historical_assignment_v1',batch::text||':'||entry.row_key,
    jsonb_build_object('registryDigest',__REGISTRY_DIGEST__,'snapshotDigest',entry.snapshot->>'revisionDigest',
     'preservedDigest',entry.snapshot->>'preservedDigest','decision',entry.decision,'previewDigest',preview_digest),
    encode(public.digest(entry.decision::text,'sha256'),'hex'),(entry.decision->'owner'->>'organizationId')::uuid,
    (entry.decision->'owner'->>'teamId')::uuid,clock_timestamp()) RETURNING id INTO receipt;
   IF entry.decision->>'disposition'='quarantine' THEN
    INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code,provenance_digest)
     VALUES(split_part(entry.row_key,':',1),jsonb_build_object('opaqueKey',entry.row_key),entry.decision->'reasons'->>0,
      encode(public.digest(entry.snapshot::text,'sha256'),'hex')) ON CONFLICT(table_name,row_locator) DO NOTHING;
   END IF;
   UPDATE security.offline_activation_rows SET applied_at=clock_timestamp(),applied_digest=actual->>'revisionDigest',receipt_id=receipt
    WHERE batch_id=batch AND row_key=entry.row_key;
  END IF;
 END LOOP;
 UPDATE security.offline_activation_batches SET state='applied',applied_at=clock_timestamp()
  WHERE id=batch AND NOT EXISTS(SELECT 1 FROM security.offline_activation_rows WHERE batch_id=batch AND applied_at IS NULL);
 RETURN true;
END $offline$;
