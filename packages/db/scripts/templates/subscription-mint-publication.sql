CREATE FUNCTION security.reserve_model_subscription_credential_mint(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $reserve$
DECLARE s jsonb:=security.subscription_original_mint_scope(); subscription record; prior record;
 reservation uuid:=gen_random_uuid(); credential uuid:=gen_random_uuid(); tombstone uuid:=gen_random_uuid();
 name text; deadline timestamptz;
BEGIN
 IF jsonb_typeof(input)<>'object' OR NOT input ?& ARRAY['subscriptionId','expectedEpoch']
  OR input-ARRAY['subscriptionId','expectedEpoch']<>'{}'::jsonb OR jsonb_typeof(input->'expectedEpoch')<>'number'
  OR (input->>'expectedEpoch') !~ '^[0-9]+$' OR (input->>'expectedEpoch')::bigint NOT BETWEEN 0 AND 2147483646 THEN
  RAISE EXCEPTION 'Closed original mint input required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  (s->>'organizationId')||':'||(s->>'teamId'),2300));
 PERFORM pg_advisory_xact_lock(hashtext('nessie:model-subscription:'||(input->>'subscriptionId')));
 s:=security.subscription_original_mint_scope();
 SELECT t.id,t.organization_id,t.team_id,t.user_id,t.credential_epoch INTO subscription FROM public.model_subscriptions t
  WHERE t.id=(input->>'subscriptionId')::uuid AND t.organization_id=(s->>'organizationId')::uuid
   AND t.team_id=(s->>'teamId')::uuid AND t.user_id::text=s->>'principalId' AND t.isolation_state='active' FOR UPDATE;
 IF subscription.id IS NULL OR subscription.credential_epoch<>(input->>'expectedEpoch')::integer THEN
  RAISE EXCEPTION 'Original subscription generation refused' USING ERRCODE='42501'; END IF;
 -- Immutable pointer writes already take this original Team metadata lock;
 -- no extra credential UPDATE grant is needed to acquire a row lock here.
 SELECT c.id,c.vault_secret_name,c.vault_reference INTO prior FROM public.model_subscription_credentials c
  WHERE c.subscription_id=subscription.id AND c.organization_id=subscription.organization_id
   AND c.team_id=subscription.team_id AND c.isolation_state='active';
 IF prior.id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM security.subscription_credential_origins o
  WHERE o.credential_id=prior.id AND o.subscription_id=subscription.id AND o.organization_id=subscription.organization_id
   AND o.team_id=subscription.team_id AND o.user_id=subscription.user_id AND o.vault_secret_name=prior.vault_secret_name
   AND prior.vault_reference='vault://model-subscriptions/'||o.vault_secret_name AND o.reservation_state='published') THEN
  RAISE EXCEPTION 'Original prior pointer is unproven' USING ERRCODE='42501'; END IF;
 name:='model-subscription-'||subscription.id::text||'-'||credential::text;
 deadline:=clock_timestamp()+interval '5 minutes';
 INSERT INTO security.subscription_credential_origins(credential_id,subscription_id,organization_id,team_id,user_id,
  vault_secret_name,authority_kind,authority_ref,authority_fence,subject_version,reservation_id,reservation_state,
  reservation_expires_at,expected_epoch,prior_credential_id,prior_vault_secret_name,prior_vault_reference,
  mint_tombstone_id,effect_backend_pid,effect_full_xid)
 VALUES(credential,subscription.id,subscription.organization_id,subscription.team_id,subscription.user_id,name,
  s->>'authorityKind',s->>'authorityRef',s->>'authorityFence',(s->>'subjectVersion')::bigint,reservation,'reserved',
  deadline,subscription.credential_epoch,prior.id,prior.vault_secret_name,prior.vault_reference,
  tombstone,pg_backend_pid(),pg_current_xact_id()::text);
 INSERT INTO public.model_subscription_vault_tombstones(id,organization_id,team_id,isolation_state,user_id,
  subscription_id,credential_id,vault_secret_name,mint_reservation_id,updated_at)
 VALUES(tombstone,subscription.organization_id,subscription.team_id,'active',subscription.user_id,
  subscription.id,credential,name,reservation,statement_timestamp());
 PERFORM security.subscription_original_mint_scope();
 RETURN jsonb_build_object('reservationId',reservation,'credentialId',credential,'vaultSecretName',name,
  'vaultReference','vault://model-subscriptions/'||name,'reservationExpiresAt',deadline);
END $reserve$;

CREATE FUNCTION security.publish_model_subscription_credential_mint(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $publish$
DECLARE s jsonb:=security.subscription_original_mint_scope(); o security.subscription_credential_origins;
 subscription record; prior record; expiry timestamp;
BEGIN
 IF jsonb_typeof(input)<>'object' OR NOT input ?& ARRAY['reservationId','expiresAt']
  OR input-ARRAY['reservationId','expiresAt']<>'{}'::jsonb
  OR jsonb_typeof(input->'expiresAt') NOT IN ('string','null') THEN
  RAISE EXCEPTION 'Closed original publication input required' USING ERRCODE='42501'; END IF;
 expiry:=(input->>'expiresAt')::timestamptz AT TIME ZONE 'UTC';
 SELECT * INTO o FROM security.subscription_credential_origins WHERE reservation_id=(input->>'reservationId')::uuid;
 IF o.credential_id IS NULL OR o.organization_id::text IS DISTINCT FROM s->>'organizationId'
  OR o.team_id::text IS DISTINCT FROM s->>'teamId' OR o.user_id::text IS DISTINCT FROM s->>'principalId' THEN
  RAISE EXCEPTION 'Original mint reservation refused' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie.parent.metadata.v1:'||
  o.organization_id::text||':'||o.team_id::text,2300));
 PERFORM pg_advisory_xact_lock(hashtext('nessie:model-subscription:'||o.subscription_id::text));
 SELECT * INTO o FROM security.subscription_credential_origins WHERE reservation_id=(input->>'reservationId')::uuid FOR UPDATE;
 s:=security.subscription_original_mint_scope();
 IF o.reservation_state<>'reserved' OR o.reservation_expires_at<=clock_timestamp()
  OR o.authority_kind IS DISTINCT FROM s->>'authorityKind' OR o.authority_ref IS DISTINCT FROM s->>'authorityRef'
  OR o.authority_fence IS DISTINCT FROM s->>'authorityFence' OR o.subject_version::text IS DISTINCT FROM s->>'subjectVersion'
  OR o.organization_id::text IS DISTINCT FROM s->>'organizationId' OR o.team_id::text IS DISTINCT FROM s->>'teamId'
  OR o.user_id::text IS DISTINCT FROM s->>'principalId' THEN
  RAISE EXCEPTION 'Original mint intent expired or changed' USING ERRCODE='42501'; END IF;
 SELECT t.id,t.credential_epoch INTO subscription FROM public.model_subscriptions t
  WHERE t.id=o.subscription_id AND t.organization_id=o.organization_id AND t.team_id=o.team_id
   AND t.user_id=o.user_id AND t.isolation_state='active' FOR UPDATE;
 SELECT c.id,c.vault_secret_name,c.vault_reference INTO prior FROM public.model_subscription_credentials c
  WHERE c.subscription_id=o.subscription_id AND c.organization_id=o.organization_id AND c.team_id=o.team_id
   AND c.isolation_state='active';
 IF subscription.id IS NULL OR subscription.credential_epoch IS DISTINCT FROM o.expected_epoch
  OR prior.id IS DISTINCT FROM o.prior_credential_id OR prior.vault_secret_name IS DISTINCT FROM o.prior_vault_secret_name
  OR prior.vault_reference IS DISTINCT FROM o.prior_vault_reference OR NOT EXISTS(
   SELECT 1 FROM public.model_subscription_vault_tombstones t WHERE t.id=o.mint_tombstone_id
    AND t.mint_reservation_id=o.reservation_id AND t.credential_id=o.credential_id AND t.subscription_id=o.subscription_id
    AND t.organization_id=o.organization_id AND t.team_id=o.team_id AND t.user_id=o.user_id
    AND t.vault_secret_name=o.vault_secret_name AND t.retirement_captured AND t.deleted_at IS NULL
    AND t.isolation_state='active') THEN
  RAISE EXCEPTION 'Original mint source no longer matches' USING ERRCODE='42501'; END IF;
 IF prior.id IS NOT NULL THEN
  INSERT INTO public.model_subscription_vault_tombstones(id,organization_id,team_id,isolation_state,user_id,
   subscription_id,credential_id,vault_secret_name,updated_at)
  VALUES(gen_random_uuid(),o.organization_id,o.team_id,'active',o.user_id,o.subscription_id,prior.id,prior.vault_secret_name,statement_timestamp());
  DELETE FROM public.model_subscription_credentials WHERE id=prior.id AND subscription_id=o.subscription_id
   AND organization_id=o.organization_id AND team_id=o.team_id AND vault_secret_name=prior.vault_secret_name;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original prior pointer changed' USING ERRCODE='42501'; END IF;
 END IF;
 -- Only this fixed original publication transaction can insert the reserved pointer
 -- and remove its still-pending mint journal. The permanent address row remains.
 UPDATE security.subscription_credential_origins SET reservation_state='published',
  effect_backend_pid=pg_backend_pid(),effect_full_xid=pg_current_xact_id()::text WHERE credential_id=o.credential_id;
 INSERT INTO public.model_subscription_credentials(id,subscription_id,organization_id,team_id,isolation_state,
  vault_secret_name,vault_reference,expires_at,updated_at)
 VALUES(o.credential_id,o.subscription_id,o.organization_id,o.team_id,'active',o.vault_secret_name,
  'vault://model-subscriptions/'||o.vault_secret_name,expiry,statement_timestamp());
 DELETE FROM public.model_subscription_vault_tombstones WHERE id=o.mint_tombstone_id AND mint_reservation_id=o.reservation_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original mint journal changed' USING ERRCODE='42501'; END IF;
 UPDATE public.model_subscriptions SET credential_epoch=credential_epoch+1,updated_at=statement_timestamp()
  WHERE id=o.subscription_id AND organization_id=o.organization_id AND team_id=o.team_id AND user_id=o.user_id
   AND credential_epoch=o.expected_epoch AND isolation_state='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'Original publication epoch changed' USING ERRCODE='42501'; END IF;
 PERFORM security.subscription_original_mint_scope();
 IF o.reservation_expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'Original mint intent expired' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('subscriptionId',o.subscription_id,'credentialId',o.credential_id,
  'credentialEpoch',o.expected_epoch+1,'vaultSecretName',o.vault_secret_name,
  'vaultReference','vault://model-subscriptions/'||o.vault_secret_name,'expiresAt',expiry AT TIME ZONE 'UTC');
END $publish$;
