-- Discovery exposes only eligibility. A minted address is not erasable until
-- the same subscription lock has irreversibly retired its original reservation.
CREATE FUNCTION security.subscription_mint_erasure_due(credential uuid,reservation uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $due$
 SELECT COALESCE(EXISTS(SELECT 1 FROM security.subscription_credential_origins o
  WHERE o.credential_id=credential AND o.reservation_id=reservation
   AND (o.reservation_state='retired' OR (o.reservation_state='reserved' AND o.reservation_expires_at<=clock_timestamp()))),false)
$due$;

CREATE FUNCTION security.retire_subscription_mint_for_original_erasure() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $retire$
DECLARE receipt security.sweep_claim_receipts:=security.dispatch_maintenance_receipt();
 tombstone record; o security.subscription_credential_origins;
BEGIN
 IF receipt.id IS NULL OR receipt.kind<>'model_subscription_vault_erasure'
  OR security.current_control()->>'operation'<>'dispatch_read_vault_tombstone_erasure' THEN RETURN false; END IF;
 SELECT t.id,t.subscription_id,t.credential_id,t.vault_secret_name,t.mint_reservation_id,t.user_id INTO tombstone
  FROM public.model_subscription_vault_tombstones t WHERE t.id=receipt.target_key::uuid
   AND t.organization_id=receipt.organization_id AND t.team_id=receipt.team_id AND t.isolation_state='active'
   AND t.retirement_captured AND t.deleted_at IS NULL;
 IF tombstone.id IS NULL THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('nessie:model-subscription:'||tombstone.subscription_id::text));
 IF (security.dispatch_maintenance_receipt()).id IS NULL THEN
  RAISE EXCEPTION 'Original erasure lifetime expired' USING ERRCODE='42501'; END IF;
 SELECT * INTO o FROM security.subscription_credential_origins WHERE credential_id=tombstone.credential_id FOR UPDATE;
 IF o.credential_id IS NULL OR o.subscription_id IS DISTINCT FROM tombstone.subscription_id
  OR o.organization_id IS DISTINCT FROM receipt.organization_id OR o.team_id IS DISTINCT FROM receipt.team_id
  OR o.user_id IS DISTINCT FROM tombstone.user_id OR o.vault_secret_name IS DISTINCT FROM tombstone.vault_secret_name
  OR EXISTS(SELECT 1 FROM public.model_subscription_credentials c WHERE c.isolation_state='active'
   AND (c.id=o.credential_id OR c.vault_secret_name=o.vault_secret_name)) THEN RETURN false; END IF;
 IF tombstone.mint_reservation_id IS NOT NULL THEN
  IF o.reservation_id IS DISTINCT FROM tombstone.mint_reservation_id OR o.mint_tombstone_id IS DISTINCT FROM tombstone.id THEN
   RETURN false; END IF;
  IF o.reservation_state='reserved' AND o.reservation_expires_at<=clock_timestamp() THEN
   UPDATE security.subscription_credential_origins SET reservation_state='retired',retired_at=clock_timestamp()
    WHERE credential_id=o.credential_id AND reservation_state='reserved';
  ELSIF o.reservation_state<>'retired' THEN RETURN false; END IF;
 ELSIF o.reservation_state<>'retired' THEN RETURN false;
 END IF;
 IF (security.dispatch_maintenance_receipt()).id IS NULL THEN
  RAISE EXCEPTION 'Original erasure lifetime expired' USING ERRCODE='42501'; END IF;
 RETURN true;
END $retire$;
