CREATE FUNCTION security.dispatch_reduce_import_staging_expiry(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $import$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_reduce_import_staging_expiry','import_staging_expiry'); changed boolean;
BEGIN
 UPDATE public.comms_customer_import_batches SET staging_ciphertext=NULL,staging_present=false,
  lease_token=NULL,lease_until=NULL,state='expired',updated_at=statement_timestamp()
  WHERE id=receipt.target_key::uuid AND organization_id=receipt.organization_id AND team_id=receipt.team_id
   AND isolation_state='active' AND staging_present AND expires_at<=statement_timestamp()
   AND (lease_until IS NULL OR lease_until<=statement_timestamp());
 changed:=FOUND; PERFORM security.dispatch_maintenance_finish(); RETURN jsonb_build_object('changed',changed);
END $import$;

CREATE FUNCTION security.dispatch_read_vault_tombstone_erasure(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $read$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_read_vault_tombstone_erasure','model_subscription_vault_erasure'); handle text;
BEGIN
 SELECT t.vault_secret_name INTO handle FROM public.model_subscription_vault_tombstones t
  JOIN security.subscription_credential_origins o ON o.credential_id=t.credential_id AND o.subscription_id=t.subscription_id
   AND o.user_id=t.user_id AND o.organization_id=t.organization_id AND o.team_id=t.team_id
   AND o.vault_secret_name=t.vault_secret_name
  WHERE t.id=receipt.target_key::uuid AND t.organization_id=receipt.organization_id AND t.team_id=receipt.team_id
   AND t.isolation_state='active' AND t.retirement_captured AND t.deleted_at IS NULL
   AND NOT EXISTS(SELECT 1 FROM public.model_subscription_credentials c WHERE c.isolation_state='active'
    AND (c.id=t.credential_id OR c.vault_secret_name=t.vault_secret_name));
 IF handle IS NULL THEN RETURN 'null'::jsonb; END IF;
 UPDATE security.sweep_claim_receipts SET vault_erasure_handle_digest=encode(public.digest(handle,'sha256'),'hex'),
  vault_erasure_read_at=statement_timestamp() WHERE id=receipt.id;
 IF (security.dispatch_maintenance_receipt()).id IS NULL THEN
  RAISE EXCEPTION 'Original erasure lifetime expired' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('vaultSecretName',handle);
END $read$;

CREATE FUNCTION security.dispatch_complete_vault_tombstone_erasure(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $complete$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_begin(input,
 'dispatch_complete_vault_tombstone_erasure','model_subscription_vault_erasure',true); completed boolean;
BEGIN
 IF receipt.vault_erasure_read_at IS NULL OR receipt.vault_erasure_handle_digest IS NULL THEN
  RAISE EXCEPTION 'Original erasure read receipt required' USING ERRCODE='42501'; END IF;
 UPDATE public.model_subscription_vault_tombstones t SET
  deleted_at=CASE WHEN input->>'outcome'='deleted' THEN statement_timestamp() ELSE NULL END,
  attempts=CASE WHEN input->>'outcome'='deferred' THEN attempts+1 ELSE attempts END,
  last_error=CASE WHEN input->>'outcome'='deferred' THEN 'Vault erasure deferred' ELSE NULL END,
  updated_at=statement_timestamp()
  WHERE t.id=receipt.target_key::uuid AND t.organization_id=receipt.organization_id AND t.team_id=receipt.team_id
   AND t.isolation_state='active' AND t.retirement_captured AND t.deleted_at IS NULL
   AND encode(public.digest(t.vault_secret_name,'sha256'),'hex')=receipt.vault_erasure_handle_digest
   AND EXISTS(SELECT 1 FROM security.subscription_credential_origins o WHERE o.credential_id=t.credential_id
    AND o.subscription_id=t.subscription_id AND o.organization_id=t.organization_id AND o.team_id=t.team_id
    AND o.user_id=t.user_id AND o.vault_secret_name=t.vault_secret_name)
   AND NOT EXISTS(SELECT 1 FROM public.model_subscription_credentials c WHERE c.isolation_state='active'
    AND (c.id=t.credential_id OR c.vault_secret_name=t.vault_secret_name));
 completed:=FOUND AND input->>'outcome'='deleted'; PERFORM security.dispatch_maintenance_finish();
 RETURN jsonb_build_object('completed',completed);
END $complete$;
