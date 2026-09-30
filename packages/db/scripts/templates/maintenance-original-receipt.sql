-- The only durable handle here is the already-admitted original sweep receipt.
ALTER TABLE security.sweep_claim_receipts ADD COLUMN vault_erasure_handle_digest text,
 ADD COLUMN vault_erasure_read_at timestamptz;

CREATE FUNCTION security.dispatch_maintenance_begin(input jsonb,operation text,kind text,completion boolean DEFAULT false)
RETURNS security.sweep_claim_receipts LANGUAGE plpgsql SECURITY DEFINER VOLATILE
SET search_path=pg_catalog,security AS $begin$
DECLARE control jsonb:=security.require_control(input,operation,'nessie_dispatch_control');
 receipt security.sweep_claim_receipts;
BEGIN
 PERFORM security.dispatch_exact_input(input,ARRAY['kind','receiptId','fence','nonce','workerBootId','workerBootToken']
  || CASE WHEN completion THEN ARRAY['outcome'] ELSE ARRAY[]::text[] END);
 IF completion AND (input->>'outcome' IS NULL OR input->>'outcome' NOT IN ('deleted','deferred')) THEN
  RAISE EXCEPTION 'Closed erasure outcome required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  (control->>'organizationId')||':'||(control->>'teamId'),2300));
 receipt:=security.dispatch_sweep_proof(input);
 IF receipt.kind IS DISTINCT FROM kind OR receipt.principal_kind<>'service'
  OR receipt.source_authority_kind<>'mechanical_target'
  OR NOT security.dispatch_sweep_control_matches(control,receipt)
  OR receipt.admission_digest IS DISTINCT FROM receipt.nonce_digest
  OR receipt.admission_expires_at IS NULL OR receipt.admission_expires_at<=clock_timestamp()
  OR (control->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000
  OR NOT EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=receipt.source_authority_ref
   AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp())
  OR NOT security.source_authority_active(receipt.source_authority_ref,receipt.source_authority_fence,
   receipt.organization_id,receipt.team_id,receipt.principal_kind,receipt.principal_id,receipt.subject_version::text) THEN
  RAISE EXCEPTION 'Original maintenance receipt refused' USING ERRCODE='42501'; END IF;
 UPDATE security.sweep_claim_receipts SET effect_backend_pid=pg_backend_pid(),effect_full_xid=pg_current_xact_id()::text
  WHERE id=receipt.id;
 RETURN receipt;
END $begin$;
ALTER FUNCTION security.dispatch_maintenance_begin(jsonb,text,text,boolean) OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_maintenance_begin(jsonb,text,text,boolean) FROM PUBLIC;

CREATE FUNCTION security.dispatch_maintenance_receipt() RETURNS security.sweep_claim_receipts
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $receipt$
DECLARE control jsonb:=security.current_control(); receipt security.sweep_claim_receipts;
BEGIN
 IF NOT pg_has_role(session_user,'nessie_dispatch_control','MEMBER') OR control IS NULL
  OR (control->>'expiresAt')::bigint<=extract(epoch FROM clock_timestamp())*1000 THEN RETURN NULL; END IF;
 SELECT c.* INTO receipt FROM security.sweep_claim_receipts c JOIN security.worker_boot_receipts b ON b.id=c.worker_boot_id
  JOIN security.scope_deployments d ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
  WHERE c.id=(control->>'authorityRef')::uuid AND security.dispatch_sweep_control_matches(control,c)
   AND c.settled_at IS NULL AND c.lease_expires_at>clock_timestamp()
   AND c.admission_expires_at>clock_timestamp() AND c.admission_digest=c.nonce_digest
   AND c.effect_backend_pid=pg_backend_pid() AND c.effect_full_xid=pg_current_xact_id()::text
   AND c.principal_kind='service' AND c.source_authority_kind='mechanical_target'
   AND b.revoked_at IS NULL AND b.expires_at>clock_timestamp()
   AND EXISTS(SELECT 1 FROM security.source_authority_grants g WHERE g.id=c.source_authority_ref
    AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp())
   AND security.source_authority_active(c.source_authority_ref,c.source_authority_fence,c.organization_id,c.team_id,
    c.principal_kind,c.principal_id,c.subject_version::text);
 RETURN receipt;
END $receipt$;
ALTER FUNCTION security.dispatch_maintenance_receipt() OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_maintenance_receipt() FROM PUBLIC;

CREATE FUNCTION security.dispatch_maintenance_finish() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $finish$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_receipt();
BEGIN
 IF receipt.id IS NULL THEN RAISE EXCEPTION 'Original maintenance lifetime expired' USING ERRCODE='42501'; END IF;
 UPDATE security.sweep_claim_receipts SET effect_terminal=true,settled_at=statement_timestamp() WHERE id=receipt.id;
END $finish$;
ALTER FUNCTION security.dispatch_maintenance_finish() OWNER TO nessie_dispatch_broker_owner;
REVOKE ALL ON FUNCTION security.dispatch_maintenance_finish() FROM PUBLIC;
