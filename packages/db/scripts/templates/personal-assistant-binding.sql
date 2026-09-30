-- Personal Assistant homes have their own existing exact key and system type.
CREATE OR REPLACE FUNCTION public.reject_private_agent_binding() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,security AS $binding$
DECLARE a record; c record; s jsonb:=security.verified_scope(); private_personal boolean;
BEGIN
 SELECT id,agent_kind,organization_id,team_id,owner_user_id,visibility INTO a FROM public.agents WHERE id=NEW.agent_id;
 IF NOT FOUND OR s IS NULL THEN RAISE EXCEPTION 'The private binding was refused' USING ERRCODE='23514'; END IF;
 SELECT id,organization_id,team_id,type,visibility,system_channel_type,dm_key INTO c FROM public.channels WHERE id=NEW.channel_id;
 IF NOT FOUND OR c.organization_id IS DISTINCT FROM a.organization_id OR c.team_id IS DISTINCT FROM a.team_id
  OR c.organization_id::text IS DISTINCT FROM s->>'organizationId' OR c.team_id::text IS DISTINCT FROM s->>'teamId' THEN
  RAISE EXCEPTION 'The private binding was refused' USING ERRCODE='23514'; END IF;
 private_personal:=a.agent_kind='personal_assistant';
 IF NEW.principal_user_id IS NOT NULL OR private_personal THEN
  IF NOT private_personal OR s->>'principalKind' IS DISTINCT FROM 'user'
   OR NEW.principal_user_id::text IS DISTINCT FROM s->>'principalId'
   OR a.owner_user_id IS DISTINCT FROM NEW.principal_user_id
   OR c.system_channel_type IS DISTINCT FROM 'personal_assistant'
   OR c.dm_key IS DISTINCT FROM 'pa:'||a.organization_id::text||':'||a.owner_user_id::text THEN
   RAISE EXCEPTION 'The private binding was refused' USING ERRCODE='23514'; END IF;
 END IF;
 IF a.visibility='private' OR private_personal THEN
  IF s->>'principalKind' IS DISTINCT FROM 'user' OR a.owner_user_id::text IS DISTINCT FROM s->>'principalId'
   OR c.type<>'dm' OR c.visibility<>'private'
   OR (NOT private_personal AND (c.system_channel_type IS NOT NULL
     OR c.dm_key IS DISTINCT FROM 'agent:'||a.organization_id::text||':'||a.owner_user_id::text||':'||a.id::text))
   OR (SELECT count(*) FROM public.channel_members m WHERE m.channel_id=c.id AND m.organization_id=c.organization_id
     AND m.team_id=c.team_id AND m.isolation_state='active')<>1
   OR NOT EXISTS(SELECT 1 FROM public.channel_members m WHERE m.channel_id=c.id AND m.user_id=a.owner_user_id
     AND m.organization_id=c.organization_id AND m.team_id=c.team_id AND m.isolation_state='active') THEN
   RAISE EXCEPTION 'The private binding was refused' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $binding$;
