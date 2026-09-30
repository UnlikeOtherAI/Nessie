-- Organisation access configuration is inherited; Team policy content remains
-- in the original Team. No serving connection gains organisation row access.
GRANT EXECUTE ON FUNCTION security.inspect_current_session(),security.session_source_metadata(jsonb),
 security.local_current_roles(),security.credential_source_metadata(jsonb) TO nessie_policy_broker_owner;
GRANT EXECUTE ON FUNCTION security.claim_control_source_metadata(jsonb) TO nessie_policy_broker_owner;

CREATE FUNCTION security.original_policy_source() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $source$
DECLARE control jsonb:=security.current_control(); source jsonb; original jsonb;
BEGIN
 IF control IS NULL OR control->>'operation' NOT IN ('policy_ensure_organization_defaults','policy_get_effective_org_policy')
  OR (control->>'expiresAt')::bigint<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint THEN RETURN NULL; END IF;
 IF control->>'kind'='interactive_session' THEN
  original:=security.inspect_current_session();
  IF original IS NULL THEN RETURN NULL; END IF;
  source:=security.session_source_metadata(original);
 ELSIF control->>'kind'='credential_authority' AND control->>'operation'='policy_get_effective_org_policy' THEN
  source:=security.credential_source_metadata(jsonb_build_object('authorityKind',control->>'issuerId','principalKind','user',
   'principalId',control->>'principalId','subjectVersion',control->>'subjectVersion','organizationId',control->>'organizationId',
   'teamId',control->>'teamId','authorityRef',control->>'authorityRef','authorityFence',control->>'authorityFence',
   'externalOrganizationId',control->>'externalOrganizationId','externalTeamId',control->>'externalTeamId'));
 ELSIF control->>'kind' IN ('job_receipt','sweep_receipt') AND control->>'operation'='policy_get_effective_org_policy' THEN
  original:=security.claim_control_source_metadata(control);
  IF original IS NULL OR original->>'principalKind' NOT IN ('user','agent') THEN RETURN NULL; END IF;
  source:=jsonb_build_object('principal_id',original->>'principalId','subject_version',original->>'subjectVersion',
   'organization_id',original->>'organizationId','team_id',original->>'teamId',
   'external_org_id',original->>'externalOrganizationId','external_team_id',original->>'externalTeamId',
   'uoa_subject',original->>'uoaSubject','uoa_token_version',original->>'uoaTokenVersion');
 ELSE RETURN NULL;
 END IF;
 IF source IS NULL OR source->>'principal_id' IS DISTINCT FROM control->>'principalId'
  OR source->>'subject_version' IS DISTINCT FROM control->>'subjectVersion'
  OR source->>'organization_id' IS DISTINCT FROM control->>'organizationId'
  OR source->>'team_id' IS DISTINCT FROM control->>'teamId'
  OR source->>'external_org_id' IS DISTINCT FROM control->>'externalOrganizationId'
  OR source->>'external_team_id' IS DISTINCT FROM control->>'externalTeamId'
  OR source->>'uoa_subject' IS DISTINCT FROM control->>'uoaSubject'
  OR source->>'uoa_token_version' IS DISTINCT FROM control->>'uoaTokenVersion' THEN RETURN NULL; END IF;
 RETURN source;
EXCEPTION WHEN data_exception OR invalid_text_representation THEN RETURN NULL;
END $source$;
ALTER FUNCTION security.original_policy_source() OWNER TO nessie_policy_broker_owner;
REVOKE ALL ON FUNCTION security.original_policy_source() FROM PUBLIC;

CREATE FUNCTION security.original_policy_administrator() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $admin$
DECLARE source jsonb:=security.original_policy_source();control jsonb:=security.current_control();role text;
BEGIN
 IF source IS NULL OR control->>'kind' IS DISTINCT FROM 'interactive_session' THEN RETURN false; END IF;
 role:=CASE WHEN source->>'uoa_subject' IS NULL THEN security.local_current_roles()->>'organizationRole'
  ELSE control->>'uoaOrganizationRole' END;
 RETURN COALESCE(role IN ('owner','admin'),false);
END $admin$;
ALTER FUNCTION security.original_policy_administrator() OWNER TO nessie_policy_broker_owner;
REVOKE ALL ON FUNCTION security.original_policy_administrator() FROM PUBLIC;

CREATE FUNCTION security.default_access_rule_manifest() RETURNS TABLE(seed_key text,resource_type text,
 action text,effect text,actor_id text,priority integer,new_only boolean)
LANGUAGE sql SECURITY DEFINER IMMUTABLE SET search_path=pg_catalog,security AS $manifest$
 SELECT 'default:'||r||':'||a||':'||e||':'||actor,r,a,e,actor,p,n FROM (VALUES
 ('knowledge_space','view','allow','*',100,false),('knowledge_space','create','allow','*',100,false),
 ('knowledge_space','edit','allow','*',100,false),('knowledge_page','view','allow','*',100,false),
 ('knowledge_page','create','allow','*',100,false),('knowledge_page','edit','allow','*',100,false),
 ('knowledge_page','read','allow','*',100,false),('knowledge_page','search','allow','*',100,false),
 ('knowledge_page','approve','allow','owner',10,false),('agent','bind','deny','member',50,false),
 ('agent','bind','allow','owner',10,false),('channel','view','allow','*',100,true),
 ('admin','admin','deny','member',50,true),('admin','admin','allow','owner',10,true),
 ('agent','view','allow','*',100,true),('agent','invoke','allow','*',100,true),
 ('tool','view','allow','*',100,true)) AS manifest(r,a,e,actor,p,n)
$manifest$;
ALTER FUNCTION security.default_access_rule_manifest() OWNER TO nessie_policy_broker_owner;
REVOKE ALL ON FUNCTION security.default_access_rule_manifest() FROM PUBLIC;

-- Only this literal installer can write the compiled organisation defaults.
CREATE FUNCTION security.policy_control_write_permitted(table_name text,operation text,previous jsonb,row_data jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $write$
DECLARE control jsonb:=security.current_control();rule record;
BEGIN
 IF operation<>'INSERT' OR previous<>'{}'::jsonb OR NOT security.original_policy_administrator()
  OR control->>'operation' IS DISTINCT FROM 'policy_ensure_organization_defaults'
  OR row_data->>'organization_id' IS DISTINCT FROM control->>'organizationId' OR row_data->>'team_id' IS NOT NULL
  OR row_data->>'control_provenance_digest' IS DISTINCT FROM encode(public.digest(control::text,'sha256'),'hex') THEN
  RETURN false; END IF;
 IF table_name='policy_rules' THEN
  RETURN row_data->>'data_kind'='ORG_ACCESS_POLICY' AND row_data->>'scope'='organization'
   AND row_data->>'scope_id'=control->>'organizationId' AND row_data->>'created_by'=control->>'principalId'
   AND (row_data->'conditions' IS NULL OR row_data->'conditions'='null'::jsonb)
   AND EXISTS(SELECT 1 FROM security.default_access_rule_manifest() m WHERE m.seed_key=row_data->>'seed_key'
    AND m.resource_type=row_data->>'resource_type' AND m.action=row_data->>'action'
    AND m.effect=row_data->>'effect' AND m.priority=(row_data->>'priority')::integer);
 ELSIF table_name='policy_bindings' THEN
  SELECT p.id,p.seed_key INTO rule FROM public.policy_rules p WHERE p.id=(row_data->>'policy_rule_id')::uuid
   AND p.organization_id=(control->>'organizationId')::uuid AND p.team_id IS NULL
   AND p.data_kind='ORG_ACCESS_POLICY' AND p.isolation_state='active';
  RETURN rule.id IS NOT NULL AND row_data->>'data_kind'='ORG_ACCESS_BINDING'
   AND row_data->>'actor_type'='role' AND EXISTS(SELECT 1 FROM security.default_access_rule_manifest() m
    WHERE m.seed_key=rule.seed_key AND (m.actor_id=row_data->>'actor_id'
     OR (m.actor_id='*' AND row_data->>'actor_id' IN ('owner','admin','member'))));
 END IF;
 RETURN false;
END $write$;
ALTER FUNCTION security.policy_control_write_permitted(text,text,jsonb,jsonb) OWNER TO nessie_policy_broker_owner;
REVOKE ALL ON FUNCTION security.policy_control_write_permitted(text,text,jsonb,jsonb) FROM PUBLIC;

GRANT SELECT(id,organization_id,team_id,isolation_state,data_kind,scope,scope_id,seed_key,
 resource_type,action,effect,priority,conditions,created_by) ON public.policy_rules TO nessie_policy_broker_owner;
GRANT SELECT(id,organization_id,team_id,isolation_state,data_kind,policy_rule_id,actor_type,actor_id)
 ON public.policy_bindings TO nessie_policy_broker_owner;
GRANT INSERT(id,organization_id,team_id,isolation_state,data_kind,control_provenance_digest,scope,scope_id,
 resource_type,action,effect,priority,seed_key,created_by,updated_at) ON public.policy_rules TO nessie_policy_broker_owner;
GRANT INSERT(id,organization_id,team_id,isolation_state,data_kind,control_provenance_digest,
 policy_rule_id,actor_type,actor_id) ON public.policy_bindings TO nessie_policy_broker_owner;
CREATE POLICY original_org_policy_read ON public.policy_rules FOR SELECT TO nessie_policy_broker_owner
 USING(organization_id::text=security.current_control()->>'organizationId' AND security.original_policy_source() IS NOT NULL);
CREATE POLICY original_org_binding_read ON public.policy_bindings FOR SELECT TO nessie_policy_broker_owner
 USING(organization_id::text=security.current_control()->>'organizationId' AND team_id IS NULL
  AND data_kind='ORG_ACCESS_BINDING' AND isolation_state='active' AND security.original_policy_source() IS NOT NULL);
CREATE POLICY compiled_org_policy_install ON public.policy_rules FOR INSERT TO nessie_policy_broker_owner
 WITH CHECK(organization_id::text=security.current_control()->>'organizationId' AND team_id IS NULL
  AND data_kind='ORG_ACCESS_POLICY' AND isolation_state='active' AND security.original_policy_administrator());
CREATE POLICY compiled_org_binding_install ON public.policy_bindings FOR INSERT TO nessie_policy_broker_owner
 WITH CHECK(organization_id::text=security.current_control()->>'organizationId' AND team_id IS NULL
  AND data_kind='ORG_ACCESS_BINDING' AND isolation_state='active' AND security.original_policy_administrator());
GRANT SELECT(id,user_id,scope_generation,revoked_at) ON public.auth_sessions TO nessie_policy_broker_owner;
GRANT UPDATE(revoked_at) ON public.auth_sessions TO nessie_policy_broker_owner;
CREATE POLICY original_policy_session_lock ON public.auth_sessions TO nessie_policy_broker_owner
 USING(security.current_control()->>'operation'='policy_ensure_organization_defaults'
  AND id::text=security.current_control()->>'authorityRef' AND user_id::text=security.current_control()->>'principalId'
  AND scope_generation::text=security.current_control()->>'authorityFence' AND revoked_at IS NULL)
 WITH CHECK(false);

CREATE FUNCTION security.policy_ensure_organization_defaults(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $install$
DECLARE control jsonb:=security.require_control(input,'policy_ensure_organization_defaults','nessie_policy_control');
 original jsonb;brand_new boolean;rule_id uuid;manifest record;binding_actor text;rules_created integer:=0;bindings_created integer:=0;changed integer;
BEGIN
 IF input-'_controlAssertion'<>'{}'::jsonb OR NOT security.original_policy_administrator() THEN
  RAISE EXCEPTION 'Original policy administrator required' USING ERRCODE='42501'; END IF;
 original:=security.original_policy_source();
 PERFORM pg_advisory_xact_lock(hashtextextended('policy-seed:'||(control->>'organizationId'),0));
 PERFORM 1 FROM public.auth_sessions s WHERE s.id=(control->>'authorityRef')::uuid
  AND s.user_id=(control->>'principalId')::uuid AND s.scope_generation=(control->>'authorityFence')::bigint
  AND s.revoked_at IS NULL FOR SHARE;
 IF NOT FOUND OR NOT security.original_policy_administrator() THEN
  RAISE EXCEPTION 'Original policy administrator retired under lock' USING ERRCODE='42501'; END IF;
 SELECT NOT EXISTS(SELECT 1 FROM public.policy_rules p WHERE p.organization_id=(control->>'organizationId')::uuid
  AND p.isolation_state='active') INTO brand_new;
 FOR manifest IN SELECT * FROM security.default_access_rule_manifest() m WHERE brand_new OR NOT m.new_only LOOP
  INSERT INTO public.policy_rules(id,organization_id,team_id,isolation_state,data_kind,control_provenance_digest,
   scope,scope_id,resource_type,action,effect,priority,seed_key,created_by,updated_at)
   VALUES(gen_random_uuid(),(control->>'organizationId')::uuid,NULL,'active','ORG_ACCESS_POLICY',
    encode(public.digest(control::text,'sha256'),'hex'),'organization',control->>'organizationId',
    manifest.resource_type::public."PolicyResourceType",manifest.action::public."PolicyAction",
    manifest.effect::public."PolicyEffect",manifest.priority,manifest.seed_key,control->>'principalId',clock_timestamp())
   ON CONFLICT(organization_id,seed_key) WHERE isolation_state='active'
    AND seed_key IS NOT NULL AND data_kind='ORG_ACCESS_POLICY' DO NOTHING;
  GET DIAGNOSTICS changed=ROW_COUNT;rules_created:=rules_created+changed;
  SELECT p.id INTO rule_id FROM public.policy_rules p WHERE p.organization_id=(control->>'organizationId')::uuid
   AND p.seed_key=manifest.seed_key AND p.team_id IS NULL AND p.data_kind='ORG_ACCESS_POLICY' AND p.isolation_state='active';
  IF rule_id IS NULL THEN RAISE EXCEPTION 'Compiled policy key collision' USING ERRCODE='42501'; END IF;
  FOR binding_actor IN SELECT unnest(CASE WHEN manifest.actor_id='*' THEN ARRAY['owner','admin','member']
   ELSE ARRAY[manifest.actor_id] END) LOOP
   INSERT INTO public.policy_bindings(id,organization_id,team_id,isolation_state,data_kind,control_provenance_digest,
    policy_rule_id,actor_type,actor_id) VALUES(gen_random_uuid(),(control->>'organizationId')::uuid,NULL,'active',
     'ORG_ACCESS_BINDING',encode(public.digest(control::text,'sha256'),'hex'),rule_id,'role',binding_actor)
    ON CONFLICT(policy_rule_id,actor_type,actor_id) DO NOTHING;
   GET DIAGNOSTICS changed=ROW_COUNT;bindings_created:=bindings_created+changed;
  END LOOP;
 END LOOP;
 IF security.original_policy_source() IS DISTINCT FROM original OR NOT security.original_policy_administrator() THEN
  RAISE EXCEPTION 'Original policy installer retired before return' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('rulesCreated',rules_created,'bindingsCreated',bindings_created);
END $install$;
ALTER FUNCTION security.policy_ensure_organization_defaults(jsonb) OWNER TO nessie_policy_broker_owner;
REVOKE ALL ON FUNCTION security.policy_ensure_organization_defaults(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.policy_ensure_organization_defaults(jsonb) TO nessie_policy_control;

CREATE FUNCTION security.policy_get_effective_org_policy(input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $read$
DECLARE control jsonb:=security.require_control(input,'policy_get_effective_org_policy','nessie_policy_control');
 original jsonb;decisions jsonb:='[]'::jsonb;baseline boolean;check_ record;rule record;conditions jsonb;window_ jsonb;
 role text;verdict text;approval_type text;review_mode text;hour_ integer;day_ integer;start_ integer;end_ integer;
BEGIN
 IF input-'_controlAssertion'-ARRAY['purpose','resourceTypes','actions']<>'{}'::jsonb
  OR input->>'purpose' IS DISTINCT FROM 'access_decisions' OR jsonb_typeof(input->'resourceTypes') IS DISTINCT FROM 'array'
  OR jsonb_typeof(input->'actions') IS DISTINCT FROM 'array' OR jsonb_array_length(input->'resourceTypes') NOT BETWEEN 1 AND 32
  OR jsonb_array_length(input->'actions') NOT BETWEEN 1 AND 32
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(input->'resourceTypes') v WHERE jsonb_typeof(v)<>'string')
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(input->'actions') v WHERE jsonb_typeof(v)<>'string') THEN
  RAISE EXCEPTION 'Original organization policy input refused' USING ERRCODE='42501'; END IF;
 original:=security.original_policy_source();
 IF original IS NULL THEN RAISE EXCEPTION 'Original organization policy authority refused' USING ERRCODE='42501'; END IF;
 role:=CASE WHEN original->>'uoa_subject' IS NULL THEN security.local_current_roles()->>'organizationRole'
  ELSE control->>'uoaOrganizationRole' END;
 IF role NOT IN ('owner','admin','member') OR role IS NULL THEN
  RAISE EXCEPTION 'Original modeled organization role required' USING ERRCODE='42501'; END IF;
 FOR check_ IN SELECT DISTINCT r::public."PolicyResourceType"::text AS resource_type,a::public."PolicyAction"::text AS action
  FROM jsonb_array_elements_text(input->'resourceTypes') r CROSS JOIN jsonb_array_elements_text(input->'actions') a LOOP
  verdict:='no_match';approval_type:=NULL;review_mode:=NULL;
  FOR rule IN SELECT p.effect,p.conditions FROM public.policy_rules p JOIN public.policy_bindings b ON b.policy_rule_id=p.id
   WHERE p.organization_id=(control->>'organizationId')::uuid AND p.team_id IS NULL AND p.scope='organization'
    AND p.scope_id=control->>'organizationId' AND p.data_kind='ORG_ACCESS_POLICY' AND p.isolation_state='active'
    AND b.organization_id=p.organization_id AND b.team_id IS NULL AND b.data_kind='ORG_ACCESS_BINDING' AND b.isolation_state='active'
    AND p.resource_type::text=check_.resource_type AND p.action::text=check_.action
    AND ((b.actor_type='role' AND (b.actor_id=role OR (b.actor_id IN ('owner','admin') AND role IN ('owner','admin'))))
     OR (b.actor_type='user' AND b.actor_id=control->>'principalId')) ORDER BY p.priority,p.id,b.id LOOP
   conditions:=COALESCE(NULLIF(rule.conditions,'null'::jsonb),'{}'::jsonb);
   IF jsonb_typeof(conditions)<>'object' OR conditions-ARRAY['timeWindow','requiresApproval','approvalActionType','reviewMode']<>'{}'::jsonb
    OR (conditions ? 'requiresApproval' AND jsonb_typeof(conditions->'requiresApproval')<>'boolean')
    OR (conditions ? 'reviewMode' AND conditions->>'reviewMode' IS DISTINCT FROM 'auto')
    OR (conditions ? 'approvalActionType' AND (jsonb_typeof(conditions->'approvalActionType')<>'string'
     OR conditions->>'approvalActionType' NOT IN
      ('agent.todo_template.publish','knowledge.page.publish','tool.invoke','deepcrm.tool.continue'))) THEN
    RAISE EXCEPTION 'Organization policy condition is not supported' USING ERRCODE='42501'; END IF;
   IF conditions ? 'timeWindow' THEN
    window_:=conditions->'timeWindow';
    IF jsonb_typeof(window_)<>'object' OR window_-ARRAY['startHour','endHour','daysOfWeek']<>'{}'::jsonb
     OR (SELECT count(*) FROM jsonb_object_keys(window_))<>3 OR jsonb_typeof(window_->'daysOfWeek')<>'array'
     OR jsonb_typeof(window_->'startHour')<>'number' OR jsonb_typeof(window_->'endHour')<>'number'
     OR window_->>'startHour' !~ '^(0|[1-9]|1[0-9]|2[0-3])$' OR window_->>'endHour' !~ '^(0|[1-9]|1[0-9]|2[0-3])$'
     OR EXISTS(SELECT 1 FROM jsonb_array_elements(window_->'daysOfWeek') d WHERE jsonb_typeof(d)<>'number' OR d::text !~ '^[0-6]$') THEN
     RAISE EXCEPTION 'Organization policy time condition is not supported' USING ERRCODE='42501'; END IF;
    hour_:=extract(hour FROM clock_timestamp() AT TIME ZONE 'UTC')::integer;
    day_:=extract(dow FROM clock_timestamp() AT TIME ZONE 'UTC')::integer;
    start_:=(window_->>'startHour')::integer;end_:=(window_->>'endHour')::integer;
    IF NOT (window_->'daysOfWeek' @> to_jsonb(ARRAY[day_]))
     OR (start_<=end_ AND (hour_<start_ OR hour_>=end_)) OR (start_>end_ AND hour_<start_ AND hour_>=end_) THEN CONTINUE; END IF;
   END IF;
   IF rule.effect='deny' THEN verdict:='deny';approval_type:=NULL;review_mode:=NULL;EXIT; END IF;
   IF rule.effect='allow' THEN
    IF conditions->>'requiresApproval'='true' THEN
     IF approval_type IS NOT NULL AND approval_type IS DISTINCT FROM conditions->>'approvalActionType' THEN
      RAISE EXCEPTION 'Organization approval conditions disagree' USING ERRCODE='42501'; END IF;
     verdict:='approval_required';approval_type:=conditions->>'approvalActionType';
    ELSIF verdict='no_match' THEN verdict:='allow'; END IF;
    IF conditions->>'reviewMode'='auto' THEN review_mode:='auto'; END IF;
   END IF;
  END LOOP;
  decisions:=decisions||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('resourceType',check_.resource_type,
   'action',check_.action,'verdict',verdict,'approvalActionType',approval_type,'reviewMode',review_mode)));
 END LOOP;
 SELECT NOT EXISTS(SELECT 1 FROM public.policy_rules p WHERE p.organization_id=(control->>'organizationId')::uuid
  AND p.isolation_state='active') INTO baseline;
 IF security.original_policy_source() IS DISTINCT FROM original THEN
  RAISE EXCEPTION 'Original organization policy source retired before return' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('decisions',decisions,'baseline',baseline);
END $read$;
ALTER FUNCTION security.policy_get_effective_org_policy(jsonb) OWNER TO nessie_policy_broker_owner;
REVOKE ALL ON FUNCTION security.policy_get_effective_org_policy(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.policy_get_effective_org_policy(jsonb) TO nessie_policy_control;

INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
  encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
  AND p.proname IN ('original_policy_source','original_policy_administrator','default_access_rule_manifest',
   'policy_control_write_permitted','policy_ensure_organization_defaults','policy_get_effective_org_policy',
   'inspect_current_session','session_source_metadata','local_current_roles','credential_source_metadata','claim_control_source_metadata')
 ON CONFLICT(schema_name,object_name,object_kind,signature) DO UPDATE
  SET definition_digest=EXCLUDED.definition_digest,privilege_digest=EXCLUDED.privilege_digest;
SELECT security.record_table_contracts('public',ARRAY['policy_rules','policy_bindings','auth_sessions']);
