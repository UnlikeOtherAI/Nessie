-- Success records this exact attempt, never settlement of an external writer.
CREATE OR REPLACE FUNCTION security.dispatch_complete_vault_tombstone_erasure(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $complete$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_complete_vault_tombstone_erasure','model_subscription_vault_erasure',true);
 completed boolean; stamp timestamp(3):=clock_timestamp();
BEGIN
 IF receipt.vault_erasure_read_at IS NULL OR receipt.vault_erasure_handle_digest IS NULL THEN
  RAISE EXCEPTION 'Original erasure read receipt required' USING ERRCODE='42501'; END IF;
 UPDATE public.model_subscription_vault_tombstones t SET deleted_at=NULL,attempts=attempts+1,
  last_erased_at=CASE WHEN input->>'outcome'='deleted' THEN stamp ELSE last_erased_at END,
  next_erasure_at=stamp+interval '10 minutes',
  last_error=CASE WHEN input->>'outcome'='deferred' THEN 'Vault erasure deferred' ELSE NULL END,updated_at=stamp
  WHERE t.id=receipt.target_key::uuid AND t.organization_id=receipt.organization_id AND t.team_id=receipt.team_id
   AND t.isolation_state='active' AND t.retirement_captured AND t.deleted_at IS NULL
   AND encode(public.digest(t.vault_secret_name,'sha256'),'hex')=receipt.vault_erasure_handle_digest
   AND EXISTS(SELECT 1 FROM security.subscription_credential_origins o WHERE o.credential_id=t.credential_id
    AND o.subscription_id=t.subscription_id AND o.organization_id=t.organization_id AND o.team_id=t.team_id
    AND o.user_id=t.user_id AND o.vault_secret_name=t.vault_secret_name AND o.reservation_state='retired')
   AND NOT EXISTS(SELECT 1 FROM public.model_subscription_credentials c WHERE c.isolation_state='active'
    AND (c.id=t.credential_id OR c.vault_secret_name=t.vault_secret_name));
 completed:=FOUND AND input->>'outcome'='deleted'; PERFORM security.dispatch_maintenance_finish();
 RETURN jsonb_build_object('completed',completed);
END $complete$;
