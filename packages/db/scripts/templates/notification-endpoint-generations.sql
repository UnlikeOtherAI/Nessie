-- One globally ordered issuance belongs permanently to one actual original SID/generation.
CREATE TABLE security.notification_session_generations (
 session_id uuid NOT NULL,scope_generation bigint NOT NULL,organization_id uuid NOT NULL,team_id uuid NOT NULL,
 user_id uuid NOT NULL,subject_version bigint NOT NULL,push_generation bigint NOT NULL UNIQUE CHECK(push_generation>0),
 external_org_id text,external_team_id text,uoa_subject text,uoa_token_version bigint,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(session_id,scope_generation),
 CHECK(scope_generation>=0),CHECK((external_org_id IS NULL AND external_team_id IS NULL
  AND uoa_subject IS NULL AND uoa_token_version IS NULL) OR (external_org_id IS NOT NULL
   AND external_team_id IS NOT NULL AND uoa_subject IS NOT NULL AND uoa_token_version>=0))
);
-- @GENERATION_TABLE@

CREATE FUNCTION security.next_notification_push_generation() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $generation$
DECLARE c jsonb:=security.current_control();result bigint;
BEGIN
 IF c->>'kind' IS DISTINCT FROM 'interactive_session'
  OR c->>'operation' NOT IN ('auth_get_directory_binding','auth_bind_notification_endpoint','auth_retire_notification_endpoint')
  OR security.notification_request_active(c) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original push issuance refused' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:notification-push-generation',0));
 INSERT INTO public.push_registration_generations(id,value) VALUES(1,1)
  ON CONFLICT(id) DO UPDATE SET value=push_registration_generations.value+1
  WHERE push_registration_generations.value>=0 AND push_registration_generations.value<9223372036854775807
  RETURNING value INTO result;
 IF result IS NULL THEN RAISE EXCEPTION 'Original push generation exhausted' USING ERRCODE='42501'; END IF;
 RETURN result;
END $generation$;
ALTER FUNCTION security.next_notification_push_generation() OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.next_notification_push_generation() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.next_notification_push_generation() TO nessie_notification_commit_owner;

CREATE FUNCTION security.original_session_push_generation() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $session$
DECLARE c jsonb:=security.current_control();b jsonb;original security.notification_session_generations;result bigint;
BEGIN
 IF c->>'kind' IS DISTINCT FROM 'interactive_session' OR security.notification_request_active(c) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Original push session refused' USING ERRCODE='42501'; END IF;
 b:=security.notification_recipient_binding((c->>'authorityRef')::uuid,(c->>'authorityFence')::bigint,
  (c->>'organizationId')::uuid,(c->>'teamId')::uuid,(c->>'principalId')::uuid);
 IF b IS NULL OR b->>'subject_version' IS DISTINCT FROM c->>'subjectVersion'
  OR b->>'external_org_id' IS DISTINCT FROM c->>'externalOrganizationId'
  OR b->>'external_team_id' IS DISTINCT FROM c->>'externalTeamId'
  OR b->>'uoa_subject' IS DISTINCT FROM c->>'uoaSubject' OR b->>'uoa_token_version' IS DISTINCT FROM c->>'uoaTokenVersion' THEN
  RAISE EXCEPTION 'Original push session retired' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:notification-session:'||(c->>'authorityRef')||':'||(c->>'authorityFence'),0));
 SELECT x.* INTO original FROM security.notification_session_generations x WHERE x.session_id=(c->>'authorityRef')::uuid
  AND x.scope_generation=(c->>'authorityFence')::bigint;
 IF original.session_id IS NOT NULL THEN
  IF original.organization_id::text IS DISTINCT FROM c->>'organizationId' OR original.team_id::text IS DISTINCT FROM c->>'teamId'
   OR original.user_id::text IS DISTINCT FROM c->>'principalId' OR original.subject_version::text IS DISTINCT FROM c->>'subjectVersion'
   OR original.external_org_id IS DISTINCT FROM c->>'externalOrganizationId'
   OR original.external_team_id IS DISTINCT FROM c->>'externalTeamId' OR original.uoa_subject IS DISTINCT FROM c->>'uoaSubject'
   OR original.uoa_token_version::text IS DISTINCT FROM c->>'uoaTokenVersion' THEN
   RAISE EXCEPTION 'Original push issuance cannot be replaced' USING ERRCODE='42501'; END IF;
  RETURN original.push_generation;
 END IF;
 IF c->>'operation' IS DISTINCT FROM 'auth_get_directory_binding' THEN
  RAISE EXCEPTION 'An original session issuance is required' USING ERRCODE='42501'; END IF;
 result:=security.next_notification_push_generation();
 INSERT INTO security.notification_session_generations(session_id,scope_generation,organization_id,team_id,user_id,
  subject_version,push_generation,external_org_id,external_team_id,uoa_subject,uoa_token_version)
 VALUES((c->>'authorityRef')::uuid,(c->>'authorityFence')::bigint,(c->>'organizationId')::uuid,(c->>'teamId')::uuid,
  (c->>'principalId')::uuid,(c->>'subjectVersion')::bigint,result,c->>'externalOrganizationId',c->>'externalTeamId',
  c->>'uoaSubject',(c->>'uoaTokenVersion')::bigint);
 PERFORM security.lock_notification_author_control(c);
 RETURN result;
END $session$;
ALTER FUNCTION security.original_session_push_generation() OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.original_session_push_generation() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.original_session_push_generation() TO nessie_notification_commit_owner;

ALTER FUNCTION security.auth_get_directory_binding(jsonb) RENAME TO auth_directory_before_notification_generation;
REVOKE ALL ON FUNCTION security.auth_directory_before_notification_generation(jsonb) FROM nessie_auth_control;
UPDATE security.protected_catalogue SET object_name='auth_directory_before_notification_generation'
 WHERE schema_name='security' AND object_kind='function' AND object_name='auth_get_directory_binding' AND signature='3802';
CREATE FUNCTION security.auth_get_directory_binding(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $protocol$
DECLARE result jsonb;generation bigint;
BEGIN
 result:=security.auth_directory_before_notification_generation(input);
 IF input->>'purpose' IS DISTINCT FROM 'own_session_protocol' THEN RETURN result; END IF;
 IF result IS NULL THEN RAISE EXCEPTION 'Original notification protocol refused' USING ERRCODE='42501'; END IF;
 generation:=security.original_session_push_generation();
 RETURN result||jsonb_build_object('pushRegistrationVersion',generation::text);
END $protocol$;
ALTER FUNCTION security.auth_get_directory_binding(jsonb) OWNER TO nessie_auth_broker_owner;
REVOKE ALL ON FUNCTION security.auth_get_directory_binding(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.auth_get_directory_binding(jsonb) TO nessie_auth_control;

CREATE FUNCTION security.retire_original_notification_endpoint(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $retire$
DECLARE c jsonb;endpoint uuid;prior security.push_registration_bindings;generation bigint;issued bigint;
 selection text;handoff bigint;org uuid;actor uuid;route security.notification_endpoint_routes;actual_route text;actual_version bigint;
BEGIN
 c:=security.notification_transaction_control(input,'auth_retire_notification_endpoint');
 IF c->>'kind'<>'interactive_session' OR input->>'endpointKind' NOT IN ('native','web')
  OR NOT input ?& ARRAY['endpointKind','endpointId','_controlAssertion']
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(input) k WHERE k NOT IN ('endpointKind','endpointId','_controlAssertion')) THEN
  RAISE EXCEPTION 'Original endpoint retirement refused' USING ERRCODE='42501'; END IF;
 endpoint:=(input->>'endpointId')::uuid;org:=(c->>'organizationId')::uuid;actor:=(c->>'principalId')::uuid;
 issued:=security.original_session_push_generation();
 -- Registration already owns its successful public-row write. Retirement
 -- follows that same public row -> route advisory -> private route -> binding order.
 IF input->>'endpointKind'='native' THEN
  SELECT x.registration_version INTO actual_version FROM public.device_tokens x
   WHERE x.id=endpoint AND x.organization_id=org AND x.user_id=actor AND x.inactive_at IS NULL FOR UPDATE;
 ELSE
  PERFORM 1 FROM public.web_push_subscriptions x WHERE x.id=endpoint AND x.organization_id=org AND x.user_id=actor FOR UPDATE;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original endpoint is not current' USING ERRCODE='42501'; END IF;
 actual_route:=security.notification_endpoint_route(input->>'endpointKind',endpoint,org,actor);
 PERFORM pg_advisory_xact_lock(hashtextextended('nessie:notification-route:'||(input->>'endpointKind')||':'||actual_route,0));
 SELECT x.* INTO route FROM security.notification_endpoint_routes x WHERE x.endpoint_kind=input->>'endpointKind'
  AND x.endpoint_id=endpoint FOR UPDATE;
 SELECT x.* INTO prior FROM security.push_registration_bindings x WHERE x.endpoint_kind=input->>'endpointKind'
  AND x.endpoint_id=endpoint FOR UPDATE;
 IF prior.endpoint_id IS NULL OR prior.organization_id<>org OR prior.team_id::text IS DISTINCT FROM c->>'teamId'
  OR prior.user_id<>actor OR route.endpoint_id IS NULL OR route.organization_id<>org OR route.user_id<>actor
  OR route.team_id IS DISTINCT FROM prior.team_id OR route.session_id IS DISTINCT FROM prior.session_id
  OR route.scope_generation IS DISTINCT FROM prior.scope_generation THEN
  RAISE EXCEPTION 'An actual own original registration is required' USING ERRCODE='42501'; END IF;
 IF actual_route IS DISTINCT FROM route.route_digest
  OR (input->>'endpointKind'='native' AND actual_version IS DISTINCT FROM route.push_generation) THEN
  RAISE EXCEPTION 'Original endpoint route replaced' USING ERRCODE='42501'; END IF;
 generation:=security.next_notification_push_generation();
 IF generation<=GREATEST(issued,route.push_generation) THEN
  RAISE EXCEPTION 'Original endpoint clock refused' USING ERRCODE='42501'; END IF;
 INSERT INTO security.notification_route_tombstones(endpoint_kind,route_digest,push_generation)
 VALUES(input->>'endpointKind',actual_route,generation) ON CONFLICT(endpoint_kind,route_digest)
 DO UPDATE SET push_generation=EXCLUDED.push_generation WHERE notification_route_tombstones.push_generation<EXCLUDED.push_generation;
 IF input->>'endpointKind'='native' THEN
  UPDATE public.device_tokens SET inactive_at=clock_timestamp(),registration_version=generation
   WHERE id=endpoint AND organization_id=org AND user_id=actor AND registration_version=route.push_generation;
 ELSE DELETE FROM public.web_push_subscriptions WHERE id=endpoint AND organization_id=org AND user_id=actor; END IF;
 selection:=encode(public.gen_random_bytes(32),'hex');handoff:=prior.handoff_generation+1;
 UPDATE security.push_registration_bindings SET revoked_at=clock_timestamp(),selection_generation=selection,
  handoff_generation=handoff WHERE endpoint_kind=prior.endpoint_kind AND endpoint_id=prior.endpoint_id;
 INSERT INTO security.notification_endpoint_commits(endpoint_kind,endpoint_id,selection_generation,handoff_generation,
  author_control,backend_pid,full_xid,expires_at,operation,push_generation,route_digest)
 VALUES(input->>'endpointKind',endpoint,selection,handoff,c,pg_backend_pid(),pg_current_xact_id()::text,
  to_timestamp((c->>'expiresAt')::numeric/1000),'retire',generation,actual_route);
 PERFORM security.lock_notification_author_control(c);
 RETURN jsonb_build_object('retired',true,'endpointKind',input->>'endpointKind','endpointId',endpoint,
  'pushRegistrationVersion',generation::text,'selectionGeneration',selection,'handoffGeneration',handoff::text);
END $retire$;
ALTER FUNCTION security.retire_original_notification_endpoint(jsonb) OWNER TO nessie_notification_commit_owner;
REVOKE ALL ON FUNCTION security.retire_original_notification_endpoint(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.retire_original_notification_endpoint(jsonb) TO nessie_runtime;
