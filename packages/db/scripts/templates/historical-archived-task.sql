 -- Archived content stays frozen; only this actual reviewed native row permit
 -- can stamp its original ownership/state sidecars during offline activation.
 IF TG_OP='UPDATE' AND TG_TABLE_SCHEMA='public' AND TG_TABLE_NAME='tasks'
  AND pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN
  previous_row:=to_jsonb(OLD); proposed_row:=to_jsonb(NEW);
  IF proposed_row->'active_reference_state'='null'::jsonb
   AND (proposed_row-ARRAY['organization_id','team_id','isolation_state','active_reference_state'])
    IS NOT DISTINCT FROM (previous_row-ARRAY['organization_id','team_id','isolation_state','active_reference_state']) THEN
   SELECT r.snapshot,r.decision INTO activation FROM security.offline_activation_permits p
    JOIN security.offline_activation_rows r ON r.batch_id=p.batch_id AND r.row_key=p.row_key
    JOIN security.offline_activation_batches b ON b.id=p.batch_id AND b.preview_digest=p.preview_digest
    WHERE p.backend_pid=pg_backend_pid() AND p.transaction_id=txid_current()
     AND p.row_key='tasks:'||encode(public.digest(jsonb_build_array(OLD.id)::text,'sha256'),'hex')
     AND r.applied_at IS NULL AND b.state='preview' FOR SHARE OF p,r,b;
   IF FOUND AND activation.snapshot->>'revisionDigest'
    =encode(public.digest(previous_row::text,'sha256'),'hex') THEN
    IF activation.decision->>'disposition'='quarantine'
     AND proposed_row->>'isolation_state'='sealed'
     AND (proposed_row-ARRAY['isolation_state','active_reference_state'])
      IS NOT DISTINCT FROM (previous_row-ARRAY['isolation_state','active_reference_state']) THEN RETURN NEW; END IF;
    IF activation.decision->>'disposition'='eligible' AND proposed_row->>'isolation_state'='active'
     AND proposed_row->>'organization_id'=activation.decision->'owner'->>'organizationId'
     AND proposed_row->>'team_id'=activation.decision->'owner'->>'teamId'
     AND (previous_row->>'organization_id' IS NULL
      OR previous_row->'organization_id' IS NOT DISTINCT FROM proposed_row->'organization_id')
     AND (previous_row->>'team_id' IS NULL
      OR previous_row->'team_id' IS NOT DISTINCT FROM proposed_row->'team_id') THEN RETURN NEW; END IF;
   END IF;
  END IF;
 END IF;
