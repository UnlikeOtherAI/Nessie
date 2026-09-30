-- Main's120000/123000 producers add private built-in inventories after core32.
-- Preserve their personal doorway while closing typed Team/subject lineage.
CREATE OR REPLACE FUNCTION public.assert_agent_todo_principal_scope() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $todo$
DECLARE s jsonb; personal boolean; slug text; kind text; template_owner uuid; home_key text; home_type text;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 s:=security.require_team_scope();
 IF NEW.organization_id::text IS DISTINCT FROM s->>'organizationId' OR NEW.team_id::text IS DISTINCT FROM s->>'teamId'
  OR (NEW.principal_user_id IS NOT NULL AND (s->>'principalKind'<>'user'
   OR NEW.principal_user_id::text IS DISTINCT FROM s->>'principalId')) THEN
  RAISE EXCEPTION 'agent_todo_original_principal_required' USING ERRCODE='23514'; END IF;
 SELECT (agent_kind='personal_assistant' OR system_slug IS NOT NULL),system_slug,agent_kind::text
 INTO personal,slug,kind FROM public.agents WHERE id=NEW.agent_id AND organization_id=NEW.organization_id
  AND team_id=NEW.team_id AND isolation_state='active';
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND (NEW.principal_user_id IS DISTINCT FROM OLD.principal_user_id
  OR NEW.agent_id IS DISTINCT FROM OLD.agent_id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
  OR NEW.team_id IS DISTINCT FROM OLD.team_id) THEN
  RAISE EXCEPTION 'agent_todo_scope_immutable' USING ERRCODE='23514'; END IF;
 IF personal<>(NEW.principal_user_id IS NOT NULL) THEN
  RAISE EXCEPTION 'agent_todo_principal_required' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='agent_todos' THEN
  IF NEW.template_id IS NOT NULL THEN
   SELECT principal_user_id INTO template_owner FROM public.agent_todo_templates WHERE id=NEW.template_id
    AND agent_id=NEW.agent_id AND organization_id=NEW.organization_id AND team_id=NEW.team_id AND isolation_state='active';
   IF NOT FOUND OR template_owner IS DISTINCT FROM NEW.principal_user_id THEN
    RAISE EXCEPTION 'agent_todo_template_scope_mismatch' USING ERRCODE='23514'; END IF;
  END IF;
  IF NEW.principal_user_id IS NOT NULL AND NEW.thread_id IS NOT NULL THEN
   SELECT c.dm_key,c.system_channel_type::text INTO home_key,home_type FROM public.threads t
    JOIN public.channels c ON c.id=t.channel_id WHERE t.id=NEW.thread_id AND t.organization_id=NEW.organization_id
     AND t.team_id=NEW.team_id AND t.isolation_state='active' AND c.organization_id=NEW.organization_id
     AND c.team_id=NEW.team_id AND c.isolation_state='active';
   IF kind='personal_assistant' THEN
    IF home_type IS DISTINCT FROM 'personal_assistant'
     OR home_key IS DISTINCT FROM 'pa:'||NEW.organization_id||':'||NEW.principal_user_id THEN
     RAISE EXCEPTION 'agent_todo_private_home_required' USING ERRCODE='23514'; END IF;
   ELSE
    IF home_type IS DISTINCT FROM 'system_agent'
     OR home_key IS DISTINCT FROM 'gagent:'||slug||':'||NEW.organization_id||':'||NEW.principal_user_id THEN
     RAISE EXCEPTION 'agent_todo_private_home_required' USING ERRCODE='23514'; END IF;
   END IF;
  END IF;
 END IF;
 RETURN NEW;
END $todo$;
ALTER FUNCTION public.assert_agent_todo_principal_scope() OWNER TO nessie_data_owner;
REVOKE ALL ON FUNCTION public.assert_agent_todo_principal_scope() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assert_agent_todo_principal_scope() TO nessie_runtime;
-- Main's trigger names ran before the canonical owner stamper. Exact Team
-- validation must see that original owner tuple, including omitted defaults.
DROP TRIGGER agent_todo_template_scope ON public.agent_todo_templates;
CREATE TRIGGER isolation_040_todo_principal BEFORE INSERT OR UPDATE ON public.agent_todo_templates
 FOR EACH ROW EXECUTE FUNCTION public.assert_agent_todo_principal_scope();
DROP TRIGGER agent_todo_scope ON public.agent_todos;
CREATE TRIGGER isolation_040_todo_principal BEFORE INSERT OR UPDATE ON public.agent_todos
 FOR EACH ROW EXECUTE FUNCTION public.assert_agent_todo_principal_scope();
-- The unscoped historical inventory of a shared built-in cannot become Team
-- content. Its missing original person remains closed until offline disposition.
DO $inventory$
DECLARE name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['agent_todo_templates','agent_todos'] LOOP
  EXECUTE format('CREATE POLICY personal_todo_original_owner ON public.%1$I AS RESTRICTIVE TO nessie_runtime
   USING((principal_user_id IS NOT NULL AND security.verified_scope()->>''principalKind''=''user''
    AND principal_user_id::text=security.verified_scope()->>''principalId'') OR (principal_user_id IS NULL
    AND EXISTS(SELECT 1 FROM public.agents a WHERE a.id=%1$I.agent_id AND a.organization_id=%1$I.organization_id
     AND a.team_id=%1$I.team_id AND a.isolation_state=''active'' AND a.agent_kind<>''personal_assistant'' AND a.system_slug IS NULL)))
   WITH CHECK((principal_user_id IS NOT NULL AND security.verified_scope()->>''principalKind''=''user''
    AND principal_user_id::text=security.verified_scope()->>''principalId'') OR (principal_user_id IS NULL
    AND EXISTS(SELECT 1 FROM public.agents a WHERE a.id=%1$I.agent_id AND a.organization_id=%1$I.organization_id
     AND a.team_id=%1$I.team_id AND a.isolation_state=''active'' AND a.agent_kind<>''personal_assistant'' AND a.system_slug IS NULL)))',name);
  EXECUTE format('INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code)
   SELECT %L,jsonb_build_object(''id'',t.id),''PERSONAL_TODO_ORIGINAL_PRINCIPAL_UNPROVEN'' FROM public.%I t
    JOIN public.agents a ON a.id=t.agent_id WHERE t.isolation_state=''active'' AND t.principal_user_id IS NULL
    AND (a.agent_kind=''personal_assistant'' OR a.system_slug IS NOT NULL)',name,name);
 END LOOP;
END $inventory$;
GRANT SELECT(agent_kind,system_slug) ON public.agents TO nessie_reference_guard_owner;
GRANT SELECT(principal_user_id) ON public.agent_todo_templates,public.agent_todos TO nessie_reference_guard_owner;
ALTER TABLE public.agent_todo_templates DROP CONSTRAINT agent_todo_templates_principal_user_id_fkey;
ALTER TABLE public.agent_todo_templates ADD CONSTRAINT agent_todo_templates_principal_user_id_fkey
 FOREIGN KEY(principal_user_id) REFERENCES public.users(id) ON DELETE NO ACTION ON UPDATE NO ACTION
 DEFERRABLE INITIALLY DEFERRED NOT VALID;
ALTER TABLE public.agent_todos DROP CONSTRAINT agent_todos_principal_user_id_fkey;
ALTER TABLE public.agent_todos ADD CONSTRAINT agent_todos_principal_user_id_fkey
 FOREIGN KEY(principal_user_id) REFERENCES public.users(id) ON DELETE NO ACTION ON UPDATE NO ACTION
 DEFERRABLE INITIALLY DEFERRED NOT VALID;
