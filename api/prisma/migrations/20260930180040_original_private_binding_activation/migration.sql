-- Same original PID/xid/preview/row permit; native revisions remain unchanged.
-- The generated field is ignored only in the BEFORE-trigger immutable DELTA.
CREATE OR REPLACE FUNCTION security.offline_private_binding_permitted(previous jsonb,proposed jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $private$
DECLARE permit record; original_agent record; home record; binding_key text; owner_id uuid;
BEGIN
 IF NOT pg_has_role(session_user,'nessie_data_owner','MEMBER')
  OR (proposed-ARRAY['organization_id','team_id','isolation_state','active_reference_state'])
   IS DISTINCT FROM (previous-ARRAY['organization_id','team_id','isolation_state','active_reference_state'])
  OR proposed->'active_reference_state' IS DISTINCT FROM 'null'::jsonb THEN RETURN false; END IF;
 binding_key:='agent_bindings:'||encode(public.digest(jsonb_build_array(previous->'id')::text,'sha256'),'hex');
 SELECT p.batch_id,r.snapshot,r.decision INTO permit FROM security.offline_activation_permits p
  JOIN security.offline_activation_rows r ON r.batch_id=p.batch_id AND r.row_key=p.row_key
  JOIN security.offline_activation_batches b ON b.id=p.batch_id AND b.preview_digest=p.preview_digest
  WHERE p.backend_pid=pg_backend_pid() AND p.transaction_id=txid_current() AND p.row_key=binding_key
   AND r.applied_at IS NULL AND b.state='preview';
 IF NOT FOUND OR permit.snapshot->>'revisionDigest' IS DISTINCT FROM encode(public.digest(previous::text,'sha256'),'hex') THEN
  RETURN false; END IF;
 -- Quarantine removes reachability. It cannot assign/change any native owner,
 -- principal, home, parent, reference or content field, even for a migrator.
 IF permit.decision->>'disposition'='quarantine' THEN
  RETURN proposed->>'isolation_state'='sealed'
   AND (proposed-ARRAY['isolation_state','active_reference_state'])
    IS NOT DISTINCT FROM (previous-ARRAY['isolation_state','active_reference_state']);
 END IF;
 IF permit.decision->>'disposition' IS DISTINCT FROM 'eligible'
  OR proposed->>'isolation_state' IS DISTINCT FROM 'active'
  OR proposed->>'organization_id' IS DISTINCT FROM permit.decision->'owner'->>'organizationId'
  OR proposed->>'team_id' IS DISTINCT FROM permit.decision->'owner'->>'teamId' THEN RETURN false; END IF;
 SELECT * INTO original_agent FROM public.agents WHERE id=(proposed->>'agent_id')::uuid FOR UPDATE;
 SELECT * INTO home FROM public.channels WHERE id=(proposed->>'channel_id')::uuid FOR UPDATE;
 owner_id:=original_agent.owner_user_id;
 IF original_agent.id IS NULL OR home.id IS NULL
  OR (original_agent.organization_id IS NOT NULL AND original_agent.organization_id::text<>proposed->>'organization_id')
  OR (home.organization_id IS NOT NULL AND home.organization_id::text<>proposed->>'organization_id')
  OR (original_agent.team_id IS NOT NULL AND original_agent.team_id::text<>proposed->>'team_id')
  OR (home.team_id IS NOT NULL AND home.team_id::text<>proposed->>'team_id')
  OR (SELECT count(*) FROM security.offline_activation_rows r WHERE r.batch_id=permit.batch_id
   AND r.row_key IN ('agents:'||encode(public.digest(jsonb_build_array(original_agent.id)::text,'sha256'),'hex'),
    'channels:'||encode(public.digest(jsonb_build_array(home.id)::text,'sha256'),'hex'))
   AND r.decision->>'disposition'='eligible' AND r.decision->'owner'=permit.decision->'owner')<>2 THEN RETURN false; END IF;
 IF original_agent.visibility<>'private' AND original_agent.agent_kind<>'personal_assistant'
  AND proposed->>'principal_user_id' IS NULL THEN RETURN true; END IF;
 IF owner_id IS NULL
  OR permit.decision->>'privateUserId' IS DISTINCT FROM owner_id::text
  OR home.type<>'dm' OR home.visibility<>'private'
  OR (original_agent.agent_kind='personal_assistant' AND (home.system_channel_type IS DISTINCT FROM 'personal_assistant'
   OR home.dm_key IS DISTINCT FROM 'pa:'||original_agent.organization_id::text||':'||owner_id::text
   OR (proposed->>'principal_user_id' IS NOT NULL AND proposed->>'principal_user_id'<>owner_id::text)))
  OR (original_agent.agent_kind<>'personal_assistant' AND (original_agent.visibility<>'private'
   OR home.system_channel_type IS NOT NULL OR proposed->>'principal_user_id' IS NOT NULL
   OR home.dm_key IS DISTINCT FROM 'agent:'||original_agent.organization_id::text||':'||owner_id::text||':'||original_agent.id::text))
  OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=owner_id)
  OR NOT EXISTS(SELECT 1 FROM security.offline_verified_team_bindings b WHERE b.batch_id=permit.batch_id
   AND b.organization_id::text=proposed->>'organization_id' AND b.team_id::text=proposed->>'team_id')
  OR (SELECT count(*) FROM public.channel_members m WHERE m.channel_id=home.id)<>1
  OR NOT EXISTS(SELECT 1 FROM public.channel_members m JOIN security.offline_activation_rows r
   ON r.batch_id=permit.batch_id AND r.row_key='channel_members:'||encode(public.digest(jsonb_build_array(m.id)::text,'sha256'),'hex')
   WHERE m.channel_id=home.id AND m.user_id=owner_id AND r.decision->>'disposition'='eligible'
    AND r.decision->'owner'=permit.decision->'owner' AND r.decision->>'privateUserId'=owner_id::text)
  OR EXISTS(SELECT 1 FROM security.offline_activation_rows r WHERE r.batch_id=permit.batch_id
   AND r.row_key IN ('agents:'||encode(public.digest(jsonb_build_array(original_agent.id)::text,'sha256'),'hex'),
    'channels:'||encode(public.digest(jsonb_build_array(home.id)::text,'sha256'),'hex'))
   AND (r.decision->>'disposition'<>'eligible' OR r.decision->'owner'<>permit.decision->'owner'
    OR r.decision->>'privateUserId' IS DISTINCT FROM owner_id::text)) THEN RETURN false; END IF;
 RETURN true;
END $private$;

UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('offline_private_binding_permitted') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
