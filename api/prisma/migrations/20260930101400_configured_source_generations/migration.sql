-- Scheduler/progress bookkeeping never changes configured source authority.
CREATE FUNCTION security.guard_source_generation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $generation$
DECLARE incoming jsonb := to_jsonb(NEW); previous jsonb; item text; changed boolean := false;
BEGIN
 IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.source_authority_generation<>1 THEN
   RAISE EXCEPTION 'Source generation is derived' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 previous := to_jsonb(OLD);
 IF NEW.source_authority_generation IS DISTINCT FROM OLD.source_authority_generation THEN
  RAISE EXCEPTION 'Source generation is derived' USING ERRCODE='23514';
 END IF;
 FOREACH item IN ARRAY TG_ARGV LOOP
  changed := changed OR incoming->item IS DISTINCT FROM previous->item;
 END LOOP;
 IF changed THEN NEW.source_authority_generation := OLD.source_authority_generation+1; END IF;
 RETURN NEW;
END $generation$;
REVOKE ALL ON FUNCTION security.guard_source_generation() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.guard_source_generation() TO nessie_runtime;

ALTER TABLE public."agent_triggers" ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;
CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public."agent_triggers" FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('agent_id','workflow_installation_id','type','enabled','status','config','target_channel_id','target_thread_id','signing_secret','scope_project_id','scope_board_id','event_name','scope_kind','scope_ref','scope_exclusive');
ALTER TABLE public."workflow_installations" ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;
CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public."workflow_installations" FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('workflow_template_id','workflow_template_version','pinned_graph_json','project_id','channel_id','status','active','resolved_bindings','config','concurrency','created_by_actor_type','created_by_actor_id');
ALTER TABLE public."outcome_jobs" ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;
CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public."outcome_jobs" FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('requester_user_id','origin_thread_id','lead_agent_id','project_id','task_id','current_setup_revision_id','approved_setup_revision_id','stopped_at');
ALTER TABLE public."task_sets" ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;
CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public."task_sets" FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('owner_user_id','execution_agent_id','execution_thread_id','objective','instructions','processor','processor_pin','capacity_key','source','source_version_id','source_attachment_id','output','receiver','launch_origin','disclosure','search','max_parallel_requests','max_attempts');
ALTER TABLE public."agent_todos" ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;
CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public."agent_todos" FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('agent_id','template_id','template_version','created_by_user_id','trigger_id','thread_id');
ALTER TABLE public."agent_reminders" ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;
CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public."agent_reminders" FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('agent_id','thread_id','work_id','due_at','note','created_by_run_id');
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='security' AND p.proname='guard_source_generation';
SELECT security.record_table_contracts('public',ARRAY['agent_triggers','workflow_installations','outcome_jobs','task_sets','agent_todos','agent_reminders']);
