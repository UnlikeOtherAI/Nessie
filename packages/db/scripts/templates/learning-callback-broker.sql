-- Callback replay and budget are private service metadata, never runtime ORM writes.
ALTER TABLE public.learning_authority_requests ADD COLUMN grant_id uuid,
 ADD COLUMN grant_epoch uuid, ADD COLUMN callback_hash text, ADD COLUMN binding_hash text,
 ADD COLUMN subject text, ADD COLUMN confirmed_until timestamptz;
ALTER TABLE public.learning_authority_requests ADD CONSTRAINT learning_callback_original_epoch
 FOREIGN KEY(grant_id,grant_epoch) REFERENCES security.learning_callback_sources(grant_id,grant_epoch);
ALTER TABLE public.learning_authority_requests ADD CONSTRAINT learning_callback_proof_floor CHECK(
 grant_id IS NULL AND grant_epoch IS NULL AND callback_hash IS NULL AND binding_hash IS NULL AND subject IS NULL
 OR grant_id IS NOT NULL AND grant_epoch IS NOT NULL AND callback_hash~'^[0-9a-f]{64}$'
 AND binding_hash~'^[0-9a-f]{64}$' AND callback_hash IS NOT NULL AND binding_hash IS NOT NULL AND subject IS NOT NULL);

CREATE FUNCTION security.learning_callback_request(input jsonb,operation text) RETURNS security.learning_callback_sources
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $request$
DECLARE c jsonb:=security.require_control(input,operation,'nessie_auth_control'); source security.learning_callback_sources;
BEGIN
 IF input-ARRAY['_controlAssertion','grantId','bindingHash','subject','requestHash','jti','expiresAt']<>'{}'::jsonb
  OR NOT input ?& ARRAY['grantId','bindingHash','subject','requestHash','jti','expiresAt']
  OR c->>'kind'<>'remember_source_request' OR c->>'issuerId'<>'nessie.remember.source-request.v1'
  OR c->>'authorityRef' IS DISTINCT FROM input->>'grantId' OR c->>'authorityFence' IS DISTINCT FROM input->>'jti'
  OR c->>'evidenceDigest' IS DISTINCT FROM input->>'requestHash'
  OR (input->>'expiresAt')::bigint<>(c->>'expiresAt')::bigint
  OR length(input->>'subject') NOT BETWEEN 1 AND 200 OR length(input->>'jti') NOT BETWEEN 1 AND 200
  OR input->>'bindingHash' !~ '^[0-9a-f]{64}$' THEN
  RAISE EXCEPTION 'Original learning service proof refused' USING ERRCODE='42501'; END IF;
 SELECT * INTO source FROM security.learning_callback_sources WHERE grant_id=(input->>'grantId')::uuid FOR UPDATE;
 IF source.grant_id IS NULL OR source.binding_hash IS DISTINCT FROM input->>'bindingHash'
  OR source.uoa_subject IS DISTINCT FROM input->>'subject'
  OR to_timestamp((input->>'expiresAt')::numeric/1000)<=clock_timestamp()
  OR security.learning_original_callback_record(source) IS NULL THEN
  RAISE EXCEPTION 'Original learning continuation refused' USING ERRCODE='42501'; END IF;
 RETURN source;
END $request$;
ALTER FUNCTION security.learning_callback_request(jsonb,text) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.learning_callback_request(jsonb,text) FROM PUBLIC;

CREATE FUNCTION security.auth_begin_learning_callback(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $begin$
DECLARE source security.learning_callback_sources; original jsonb;
BEGIN
 source:=security.learning_callback_request(input,'auth_begin_learning_callback');
 IF source.checks_remaining<=0 THEN RAISE EXCEPTION 'Original learning budget exhausted' USING ERRCODE='42501'; END IF;
 INSERT INTO public.learning_authority_requests(jti,expires_at,grant_id,grant_epoch,callback_hash,binding_hash,subject)
 VALUES(input->>'jti',LEAST(source.expires_at,to_timestamp((input->>'expiresAt')::numeric/1000)),
  source.grant_id,source.grant_epoch,input->>'requestHash',source.binding_hash,source.uoa_subject);
 UPDATE security.learning_callback_sources SET checks_remaining=checks_remaining-1,last_checked_at=clock_timestamp()
 WHERE grant_id=source.grant_id AND grant_epoch=source.grant_epoch;
 original:=security.learning_original_callback_record(source);
 IF original IS NULL THEN RAISE EXCEPTION 'Original learning source expired' USING ERRCODE='42501'; END IF;
 RETURN original||jsonb_build_object('expiresAt',LEAST((original->>'expiresAt')::bigint,(input->>'expiresAt')::bigint));
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Original learning replay refused' USING ERRCODE='42501';
END $begin$;

CREATE FUNCTION security.auth_inspect_learning_callback(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $inspect$
DECLARE source security.learning_callback_sources; original jsonb; replay public.learning_authority_requests;
BEGIN
 source:=security.learning_callback_request(input,'auth_inspect_learning_callback');
 SELECT * INTO replay FROM public.learning_authority_requests WHERE jti=input->>'jti' AND grant_id=source.grant_id
  AND grant_epoch=source.grant_epoch AND callback_hash=input->>'requestHash' AND binding_hash=source.binding_hash
  AND subject=source.uoa_subject AND expires_at>clock_timestamp() FOR SHARE;
 IF replay.jti IS NULL THEN RAISE EXCEPTION 'Original learning replay binding refused' USING ERRCODE='42501'; END IF;
 original:=security.learning_original_callback_record(source);
 RETURN original||jsonb_build_object('expiresAt',LEAST((original->>'expiresAt')::bigint,
  floor(extract(epoch FROM replay.expires_at)*1000)::bigint));
END $inspect$;

CREATE FUNCTION security.auth_confirm_learning_callback(input jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $confirm$
DECLARE c jsonb:=security.require_control(input,'auth_confirm_learning_callback','nessie_auth_control');
 source security.learning_callback_sources; original jsonb; replay public.learning_authority_requests;
BEGIN
 IF input-ARRAY['_controlAssertion','grantId','jti','requestHash']<>'{}'::jsonb
  OR NOT input ?& ARRAY['grantId','jti','requestHash'] THEN
  RAISE EXCEPTION 'Original learning confirmation refused' USING ERRCODE='42501'; END IF;
 SELECT * INTO source FROM security.learning_callback_sources WHERE grant_id=(input->>'grantId')::uuid FOR UPDATE;
 original:=security.learning_original_callback_record(source);
 IF original IS NULL OR c->>'kind' IS DISTINCT FROM (CASE source.authority_kind
   WHEN 'human_session' THEN 'interactive_session' WHEN 'job_claim' THEN 'job_receipt' END)
  OR EXISTS(SELECT 1 FROM unnest(ARRAY['organizationId','teamId','principalId','subjectVersion','authorityRef',
   'authorityFence','externalOrganizationId','externalTeamId','uoaSubject','evidenceDigest']) k
   WHERE c->>k IS DISTINCT FROM original->>k)
  OR c->>'uoaTokenVersion' IS DISTINCT FROM original->>'uoaTokenVersion'
  OR (c->>'expiresAt')::bigint>(original->>'expiresAt')::bigint THEN
  RAISE EXCEPTION 'Original learning live confirmation refused' USING ERRCODE='42501'; END IF;
 SELECT * INTO replay FROM public.learning_authority_requests WHERE jti=input->>'jti' AND grant_id=source.grant_id
  AND grant_epoch=source.grant_epoch AND callback_hash=input->>'requestHash' AND expires_at>clock_timestamp() FOR UPDATE;
 IF replay.jti IS NULL THEN RAISE EXCEPTION 'Original learning confirmation binding refused' USING ERRCODE='42501'; END IF;
 UPDATE public.learning_authority_requests SET confirmed_until=LEAST(replay.expires_at,
  to_timestamp((c->>'expiresAt')::numeric/1000)) WHERE jti=replay.jti;
 RETURN true;
END $confirm$;

DO $fixed$ DECLARE name text; BEGIN
 FOREACH name IN ARRAY ARRAY['auth_begin_learning_callback','auth_inspect_learning_callback','auth_confirm_learning_callback'] LOOP
  EXECUTE format('ALTER FUNCTION security.%I(jsonb) OWNER TO nessie_auth_broker_owner',name);
  EXECUTE format('REVOKE ALL ON FUNCTION security.%I(jsonb) FROM PUBLIC',name);
  EXECUTE format('GRANT EXECUTE ON FUNCTION security.%I(jsonb) TO nessie_auth_control',name);
 END LOOP;
END $fixed$;

-- Run after lock waits and again at commit; a queued trigger cannot extend original expiry.
CREATE FUNCTION security.recheck_learning_callback_commit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $commit$
DECLARE source security.learning_callback_sources; c jsonb; s jsonb;
BEGIN
 SELECT * INTO source FROM security.learning_callback_sources WHERE grant_id=NEW.grant_id;
 IF security.learning_original_callback_record(source) IS NULL THEN
  RAISE EXCEPTION 'Original learning source expired before commit' USING ERRCODE='42501'; END IF;
 IF TG_TABLE_SCHEMA='public' THEN
  c:=security.current_control();
  IF c IS NULL OR to_timestamp((c->>'expiresAt')::numeric/1000)<=clock_timestamp()
   OR NEW.expires_at<=clock_timestamp() OR NEW.grant_epoch IS DISTINCT FROM source.grant_epoch THEN
   RAISE EXCEPTION 'Original learning proof expired before commit' USING ERRCODE='42501'; END IF;
 ELSIF TG_OP='INSERT' THEN
  s:=security.require_team_scope();
  IF s->>'authorityRef' IS DISTINCT FROM source.authority_ref::text
   OR s->>'authorityFence' IS DISTINCT FROM source.authority_fence
   OR to_timestamp((s->>'expiresAt')::numeric/1000)<=clock_timestamp() THEN
   RAISE EXCEPTION 'Original learning capture expired before commit' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NULL;
END $commit$;
ALTER FUNCTION security.recheck_learning_callback_commit() OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.recheck_learning_callback_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER original_learning_capture_commit AFTER INSERT OR UPDATE ON security.learning_callback_sources
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_learning_callback_commit();
CREATE CONSTRAINT TRIGGER original_learning_replay_commit AFTER INSERT OR UPDATE ON public.learning_authority_requests
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_learning_callback_commit();
