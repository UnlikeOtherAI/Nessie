CREATE FUNCTION security.offline_begin_reviewed_application(batch uuid,reviewed_digest text) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $locks$
DECLARE record_ record; original_walks jsonb;
BEGIN
 PERFORM security.offline_require_batch(batch);
 SELECT audit_walks INTO original_walks FROM security.offline_activation_batches WHERE id=batch
  AND preview_digest=reviewed_digest AND state IN ('preview','applied') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Exact reviewed original application required' USING ERRCODE='42501'; END IF;
 -- Bindings and original audit bytes cannot change until the same application commits.
 FOR record_ IN SELECT b.organization_id,b.team_id FROM security.offline_verified_team_bindings b
  WHERE b.batch_id=batch ORDER BY b.organization_id,b.team_id LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||record_.organization_id::text
   ||':'||record_.team_id::text,2300));
  PERFORM 1 FROM public.organizations WHERE id=record_.organization_id FOR UPDATE;
  PERFORM 1 FROM public.teams WHERE id=record_.team_id FOR UPDATE;
 END LOOP;
 FOR record_ IN SELECT key,value FROM jsonb_each(original_walks) ORDER BY key LOOP
  PERFORM 1 FROM public.audit_logs WHERE organization_id=record_.key::uuid AND chain_version=1 ORDER BY created_at,id FOR UPDATE;
  IF security.offline_v1_audit_walk_digest(batch,record_.key::uuid) IS DISTINCT FROM record_.value->>'walkDigest'
   OR NOT EXISTS(SELECT 1 FROM security.audit_v1_checkpoints c WHERE c.organization_id=record_.key::uuid
    AND c.migration_receipt_digest=record_.value->>'checkpointDigest') THEN
   RAISE EXCEPTION 'Original audit checkpoint changed after locking' USING ERRCODE='40001'; END IF;
 END LOOP;
 INSERT INTO security.offline_activation_permits(batch_id,backend_pid,transaction_id,preview_digest)
  VALUES(batch,pg_backend_pid(),txid_current(),reviewed_digest)
  ON CONFLICT(batch_id,backend_pid,transaction_id) DO NOTHING;
 RETURN true;
END $locks$;

CREATE FUNCTION security.offline_check_application_commit() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $commit$
DECLARE original_walks jsonb; record_ record;
BEGIN
 IF NEW.backend_pid<>pg_backend_pid() OR NEW.transaction_id<>txid_current() OR NOT EXISTS(
  SELECT 1 FROM security.offline_activation_batches WHERE id=NEW.batch_id AND preview_digest=NEW.preview_digest)
  OR EXISTS(SELECT 1 FROM security.offline_activation_permits p WHERE p.batch_id=NEW.batch_id
   AND p.backend_pid=pg_backend_pid() AND p.transaction_id=txid_current() AND p.row_key IS NOT NULL) THEN
  RAISE EXCEPTION 'Original offline transaction permit changed' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM security.offline_verified_team_bindings b JOIN public.teams t ON t.id=b.team_id
  JOIN public.organizations o ON o.id=b.organization_id WHERE b.batch_id=NEW.batch_id
   AND (t.organization_id IS DISTINCT FROM b.organization_id OR t.system_managed
    OR (b.source_kind='explicit_local_installation' AND (NOT security.local_identity_enabled()
     OR o.external_org_id IS NOT NULL OR t.external_org_id IS NOT NULL OR t.external_team_id IS NOT NULL))
    OR (b.source_kind='independent_uoa_directory_receipt' AND (o.external_org_id IS DISTINCT FROM b.external_org_id
     OR t.external_org_id IS DISTINCT FROM b.external_org_id OR t.external_team_id IS DISTINCT FROM b.external_team_id)))) THEN
  RAISE EXCEPTION 'An original Team binding changed before commit' USING ERRCODE='40001'; END IF;
 FOR record_ IN SELECT * FROM security.offline_activation_rows WHERE batch_id=NEW.batch_id AND applied_at IS NOT NULL LOOP
  IF (security.offline_read_activation_row(NEW.batch_id,record_.row_key))->>'revisionDigest'
   IS DISTINCT FROM record_.applied_digest THEN
   RAISE EXCEPTION 'An original applied source changed before commit' USING ERRCODE='40001'; END IF;
 END LOOP;
 SELECT audit_walks INTO original_walks FROM security.offline_activation_batches WHERE id=NEW.batch_id;
 FOR record_ IN SELECT key,value FROM jsonb_each(original_walks) ORDER BY key LOOP
  IF security.offline_v1_audit_walk_digest(NEW.batch_id,record_.key::uuid) IS DISTINCT FROM record_.value->>'walkDigest' THEN
   RAISE EXCEPTION 'Original audit bytes changed before commit' USING ERRCODE='40001'; END IF;
 END LOOP;
 DELETE FROM security.offline_activation_permits WHERE batch_id=NEW.batch_id AND backend_pid=NEW.backend_pid
  AND transaction_id=NEW.transaction_id;
 RETURN NEW;
END $commit$;
CREATE CONSTRAINT TRIGGER offline_original_commit AFTER INSERT ON security.offline_activation_permits
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.offline_check_application_commit();
SELECT security.record_table_contracts('security',ARRAY['offline_activation_permits']);
