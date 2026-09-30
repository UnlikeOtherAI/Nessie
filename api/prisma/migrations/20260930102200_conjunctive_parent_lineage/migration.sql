-- Explicit current-row equations supplement the exhaustive owning-reference guards.
CREATE FUNCTION security.valid_product_integration_runs_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'thread_id' IS NOT NULL AND r->>'channel_id' IS NOT NULL) OR ((SELECT jsonb_build_object('channel_id',p."channel_id") FROM public."threads" p WHERE p."id"::text=r->>'thread_id' AND p.isolation_state='active')->>'channel_id' IS NOT DISTINCT FROM r->>'channel_id'))) AND
 ((NOT (r->>'message_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'origin_run_id' IS NOT NULL AND r->>'origin_agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'origin_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'origin_agent_id'))) AND
 ((NOT (r->>'origin_run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'origin_run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'result_message_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'result_message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'wake_message_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'wake_message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))),false) $parents$;
 ALTER FUNCTION security.valid_product_integration_runs_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_product_integration_runs_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_product_integration_runs_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_agent_id',x."origin_agent_id",'origin_run_id',x."origin_run_id",'product_slug',x."product_slug",'result_message_id',x."result_message_id",'team_id',x."team_id",'thread_id',x."thread_id",'wake_message_id',x."wake_message_id") INTO current_row FROM public."product_integration_runs" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_product_integration_runs_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_product_integration_runs_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_product_integration_runs_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."product_integration_runs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_product_integration_runs_parents();
CREATE FUNCTION security.valid_board_share_publications_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'board_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."boards" p WHERE p."id"::text=r->>'board_id' AND p."project_id"::text=r->>'project_id' AND p."organization_id"::text=r->>'source_organization_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))) AND
 ((NOT (r->>'board_id' IS NOT NULL AND r->>'source_organization_id' IS NOT NULL) OR ((SELECT jsonb_build_object('organization_id',p."organization_id") FROM public."boards" p WHERE p."id"::text=r->>'board_id' AND p."project_id"::text=r->>'project_id' AND p."organization_id"::text=r->>'source_organization_id' AND p.isolation_state='active')->>'organization_id' IS NOT DISTINCT FROM r->>'source_organization_id'))),false) $parents$;
 ALTER FUNCTION security.valid_board_share_publications_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_board_share_publications_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_share_publications_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('board_id',x."board_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'source_organization_id',x."source_organization_id",'team_id',x."team_id") INTO current_row FROM public."board_share_publications" x WHERE x."board_id" IS NOT DISTINCT FROM NEW."board_id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_board_share_publications_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_board_share_publications_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_board_share_publications_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."board_share_publications"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_share_publications_parents();
CREATE FUNCTION security.valid_board_shared_fields_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'field_definition_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."task_field_definitions" p WHERE p."id"::text=r->>'field_definition_id' AND p."project_id"::text=r->>'project_id' AND p."organization_id"::text=r->>'source_organization_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_board_shared_fields_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_board_shared_fields_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_shared_fields_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('board_id',x."board_id",'field_definition_id',x."field_definition_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'source_organization_id',x."source_organization_id",'team_id',x."team_id") INTO current_row FROM public."board_shared_fields" x WHERE x."board_id" IS NOT DISTINCT FROM NEW."board_id" AND x."field_definition_id" IS NOT DISTINCT FROM NEW."field_definition_id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_board_shared_fields_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_board_shared_fields_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_board_shared_fields_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."board_shared_fields"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_shared_fields_parents();
CREATE FUNCTION security.valid_board_shared_iterations_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'iteration_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."iterations" p WHERE p."id"::text=r->>'iteration_id' AND p."project_id"::text=r->>'project_id' AND p."organization_id"::text=r->>'source_organization_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_board_shared_iterations_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_board_shared_iterations_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_shared_iterations_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('board_id',x."board_id",'isolation_state',x."isolation_state",'iteration_id',x."iteration_id",'organization_id',x."organization_id",'project_id',x."project_id",'source_organization_id',x."source_organization_id",'team_id',x."team_id") INTO current_row FROM public."board_shared_iterations" x WHERE x."board_id" IS NOT DISTINCT FROM NEW."board_id" AND x."iteration_id" IS NOT DISTINCT FROM NEW."iteration_id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_board_shared_iterations_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_board_shared_iterations_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_board_shared_iterations_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."board_shared_iterations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_shared_iterations_parents();
CREATE FUNCTION security.valid_board_shared_resources_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'page_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."knowledge_pages" p WHERE p."id"::text=r->>'page_id' AND p."project_id"::text=r->>'project_id' AND p."organization_id"::text=r->>'source_organization_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_board_shared_resources_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_board_shared_resources_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_shared_resources_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('board_id',x."board_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'project_id',x."project_id",'source_organization_id',x."source_organization_id",'team_id',x."team_id") INTO current_row FROM public."board_shared_resources" x WHERE x."board_id" IS NOT DISTINCT FROM NEW."board_id" AND x."page_id" IS NOT DISTINCT FROM NEW."page_id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_board_shared_resources_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_board_shared_resources_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_board_shared_resources_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."board_shared_resources"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_shared_resources_parents();
CREATE FUNCTION security.valid_board_watchers_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'thread_id' IS NOT NULL AND r->>'channel_id' IS NOT NULL) OR ((SELECT jsonb_build_object('channel_id',p."channel_id") FROM public."threads" p WHERE p."id"::text=r->>'thread_id' AND p.isolation_state='active')->>'channel_id' IS NOT DISTINCT FROM r->>'channel_id'))),false) $parents$;
 ALTER FUNCTION security.valid_board_watchers_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_board_watchers_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_watchers_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id") INTO current_row FROM public."board_watchers" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_board_watchers_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_board_watchers_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_board_watchers_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."board_watchers"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_watchers_parents();
CREATE FUNCTION security.valid_board_watch_notifications_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_board_watch_notifications_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_board_watch_notifications_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_watch_notifications_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."board_watch_notifications" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_board_watch_notifications_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_board_watch_notifications_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_board_watch_notifications_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."board_watch_notifications"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_watch_notifications_parents();
CREATE FUNCTION security.valid_task_board_placements_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'column_id' IS NOT NULL AND r->>'board_id' IS NOT NULL) OR ((SELECT jsonb_build_object('board_id',p."board_id") FROM public."board_columns" p WHERE p."id"::text=r->>'column_id' AND p."board_id"::text=r->>'board_id' AND p.isolation_state='active')->>'board_id' IS NOT DISTINCT FROM r->>'board_id'))) AND
 ((NOT (r->>'task_id' IS NOT NULL AND r->>'board_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."tasks" p WHERE p."id"::text=r->>'task_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('project_id',p."project_id") FROM public."boards" p WHERE p."id"::text=r->>'board_id' AND p.isolation_state='active')->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_task_board_placements_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_task_board_placements_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_board_placements_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('board_id',x."board_id",'column_id',x."column_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'task_id',x."task_id",'team_id',x."team_id") INTO current_row FROM public."task_board_placements" x WHERE x."task_id" IS NOT DISTINCT FROM NEW."task_id" AND x."board_id" IS NOT DISTINCT FROM NEW."board_id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_task_board_placements_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_task_board_placements_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_task_board_placements_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."task_board_placements"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_board_placements_parents();
CREATE FUNCTION security.valid_board_sources_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'board_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."boards" p WHERE p."id"::text=r->>'board_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_board_sources_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_board_sources_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_board_sources_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id") INTO current_row FROM public."board_sources" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_board_sources_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_board_sources_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_board_sources_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."board_sources"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_board_sources_parents();
CREATE FUNCTION security.valid_task_external_links_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE((EXISTS(SELECT 1 FROM public.tasks t JOIN public."board_sources" s ON s.id::text=r->>'source_id'
    WHERE t.id::text=r->>'task_id' AND t.organization_id::text=r->>'organization_id' AND t.team_id::text=r->>'team_id' AND t.isolation_state='active' AND s.organization_id::text=r->>'organization_id' AND s.team_id::text=r->>'team_id' AND s.isolation_state='active'
     AND (t.board_id=s.board_id OR EXISTS(SELECT 1 FROM public.task_board_placements p
      WHERE p.task_id=t.id AND p.board_id=s.board_id AND p.organization_id::text=r->>'organization_id' AND p.team_id::text=r->>'team_id' AND p.isolation_state='active')))) AND
 ((NOT (r->>'task_id' IS NOT NULL AND r->>'source_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."tasks" p WHERE p."id"::text=r->>'task_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('project_id',p."project_id") FROM public."board_sources" p WHERE p."id"::text=r->>'source_id' AND p.isolation_state='active')->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_task_external_links_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_task_external_links_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_external_links_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'source_id',x."source_id",'task_id',x."task_id",'team_id',x."team_id") INTO current_row FROM public."task_external_links" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_task_external_links_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_task_external_links_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_task_external_links_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."task_external_links"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_external_links_parents();
CREATE FUNCTION security.valid_task_labels_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'board_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."boards" p WHERE p."id"::text=r->>'board_id' AND p."project_id"::text=r->>'project_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))) AND
 ((NOT (r->>'source_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."board_sources" p WHERE p."id"::text=r->>'source_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))) AND
 ((NOT (r->>'source_id' IS NOT NULL AND r->>'board_id' IS NOT NULL) OR ((SELECT jsonb_build_object('board_id',p."board_id") FROM public."board_sources" p WHERE p."id"::text=r->>'source_id' AND p.isolation_state='active')->>'board_id' IS NOT DISTINCT FROM r->>'board_id'))),false) $parents$;
 ALTER FUNCTION security.valid_task_labels_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_task_labels_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_labels_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'source_id',x."source_id",'team_id',x."team_id") INTO current_row FROM public."task_labels" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_task_labels_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_task_labels_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_task_labels_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."task_labels"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_labels_parents();
CREATE FUNCTION security.valid_task_types_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'board_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."boards" p WHERE p."id"::text=r->>'board_id' AND p."project_id"::text=r->>'project_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_task_types_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_task_types_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_types_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id") INTO current_row FROM public."task_types" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_task_types_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_task_types_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_task_types_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."task_types"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_types_parents();
CREATE FUNCTION security.valid_task_label_links_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE((EXISTS(SELECT 1 FROM public.tasks t JOIN public."task_labels" s ON s.id::text=r->>'label_id'
    WHERE t.id::text=r->>'task_id' AND t.organization_id::text=r->>'organization_id' AND t.team_id::text=r->>'team_id' AND t.isolation_state='active' AND s.organization_id::text=r->>'organization_id' AND s.team_id::text=r->>'team_id' AND s.isolation_state='active'
     AND (t.board_id=s.board_id OR EXISTS(SELECT 1 FROM public.task_board_placements p
      WHERE p.task_id=t.id AND p.board_id=s.board_id AND p.organization_id::text=r->>'organization_id' AND p.team_id::text=r->>'team_id' AND p.isolation_state='active')))) AND
 ((NOT (r->>'task_id' IS NOT NULL AND r->>'label_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."tasks" p WHERE p."id"::text=r->>'task_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('project_id',p."project_id") FROM public."task_labels" p WHERE p."id"::text=r->>'label_id' AND p.isolation_state='active')->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_task_label_links_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_task_label_links_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_label_links_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('isolation_state',x."isolation_state",'label_id',x."label_id",'organization_id',x."organization_id",'task_id',x."task_id",'team_id',x."team_id") INTO current_row FROM public."task_label_links" x WHERE x."task_id" IS NOT DISTINCT FROM NEW."task_id" AND x."label_id" IS NOT DISTINCT FROM NEW."label_id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_task_label_links_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_task_label_links_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_task_label_links_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."task_label_links"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_label_links_parents();
CREATE FUNCTION security.valid_task_comments_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'task_id' IS NOT NULL AND r->>'source_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."tasks" p WHERE p."id"::text=r->>'task_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('project_id',p."project_id") FROM public."board_sources" p WHERE p."id"::text=r->>'source_id' AND p.isolation_state='active')->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_task_comments_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_task_comments_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_comments_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'source_id',x."source_id",'task_id',x."task_id",'team_id',x."team_id") INTO current_row FROM public."task_comments" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_task_comments_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_task_comments_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_task_comments_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."task_comments"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_comments_parents();
CREATE FUNCTION security.valid_task_external_assets_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'task_comment_id' IS NOT NULL AND r->>'task_id' IS NOT NULL) OR ((SELECT jsonb_build_object('task_id',p."task_id") FROM public."task_comments" p WHERE p."id"::text=r->>'task_comment_id' AND p.isolation_state='active')->>'task_id' IS NOT DISTINCT FROM r->>'task_id'))) AND
 ((NOT (r->>'task_id' IS NOT NULL AND r->>'source_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."tasks" p WHERE p."id"::text=r->>'task_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('project_id',p."project_id") FROM public."board_sources" p WHERE p."id"::text=r->>'source_id' AND p.isolation_state='active')->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_task_external_assets_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_task_external_assets_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_external_assets_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'source_id',x."source_id",'task_comment_id',x."task_comment_id",'task_id',x."task_id",'team_id',x."team_id") INTO current_row FROM public."task_external_assets" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_task_external_assets_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_task_external_assets_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_task_external_assets_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."task_external_assets"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_external_assets_parents();
CREATE FUNCTION security.valid_threads_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_threads_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_threads_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_threads_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."threads" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_threads_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_threads_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_threads_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."threads"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_threads_parents();
CREATE FUNCTION security.valid_thread_read_states_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_thread_read_states_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_thread_read_states_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_thread_read_states_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."thread_read_states" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_thread_read_states_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_thread_read_states_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_thread_read_states_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."thread_read_states"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_thread_read_states_parents();
CREATE FUNCTION security.valid_message_conversation_read_states_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE((r->>'last_read_message_id' IS NULL OR EXISTS(SELECT 1 FROM public.messages m
   WHERE m.id::text=r->>'last_read_message_id' AND m.organization_id::text=r->>'organization_id' AND m.team_id::text=r->>'team_id' AND m.isolation_state='active'
    AND (m.id::text=r->>'root_message_id' OR m.root_message_id::text=r->>'root_message_id'))) AND
 ((NOT (r->>'root_message_id' IS NOT NULL) OR ((SELECT jsonb_build_object('root_message_id',p."root_message_id") FROM public."messages" p WHERE p."id"::text=r->>'root_message_id' AND p.isolation_state='active')->>'root_message_id' IS NOT DISTINCT FROM NULL::text))) AND
 ((NOT (r->>'last_read_message_id' IS NOT NULL AND r->>'root_message_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'last_read_message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'root_message_id' AND p.isolation_state='active')->>'thread_id'))),false) $parents$;
 ALTER FUNCTION security.valid_message_conversation_read_states_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_message_conversation_read_states_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_message_conversation_read_states_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'last_read_message_id',x."last_read_message_id",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'team_id',x."team_id") INTO current_row FROM public."message_conversation_read_states" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_message_conversation_read_states_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_message_conversation_read_states_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_message_conversation_read_states_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."message_conversation_read_states"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_message_conversation_read_states_parents();
CREATE FUNCTION security.valid_user_alerts_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'message_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'thread_id' IS NOT NULL AND r->>'channel_id' IS NOT NULL) OR ((SELECT jsonb_build_object('channel_id',p."channel_id") FROM public."threads" p WHERE p."id"::text=r->>'thread_id' AND p.isolation_state='active')->>'channel_id' IS NOT DISTINCT FROM r->>'channel_id'))) AND
 ((NOT (r->>'channel_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."channels" p WHERE p."id"::text=r->>'channel_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_user_alerts_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_user_alerts_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_user_alerts_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id",'thread_id',x."thread_id") INTO current_row FROM public."user_alerts" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_user_alerts_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_user_alerts_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_user_alerts_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."user_alerts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_user_alerts_parents();
CREATE FUNCTION security.valid_announcement_deliveries_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'reminder_message_id' IS NOT NULL AND r->>'message_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'reminder_message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'message_id' AND p.isolation_state='active')->>'thread_id'))),false) $parents$;
 ALTER FUNCTION security.valid_announcement_deliveries_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_announcement_deliveries_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_announcement_deliveries_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'reminder_message_id',x."reminder_message_id",'team_id',x."team_id") INTO current_row FROM public."announcement_deliveries" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_announcement_deliveries_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_announcement_deliveries_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_announcement_deliveries_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."announcement_deliveries"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_announcement_deliveries_parents();
CREATE FUNCTION security.valid_thread_stream_events_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_thread_stream_events_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_thread_stream_events_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_thread_stream_events_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."thread_stream_events" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_thread_stream_events_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_thread_stream_events_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_thread_stream_events_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."thread_stream_events"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_thread_stream_events_parents();
CREATE FUNCTION security.valid_realtime_events_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_realtime_events_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_realtime_events_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_realtime_events_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."realtime_events" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_realtime_events_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_realtime_events_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_realtime_events_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."realtime_events"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_realtime_events_parents();
CREATE FUNCTION security.valid_user_presence_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_user_presence_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_user_presence_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_user_presence_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'user_id',x."user_id") INTO current_row FROM public."user_presence" x WHERE x."user_id" IS NOT DISTINCT FROM NEW."user_id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_user_presence_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_user_presence_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_user_presence_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."user_presence"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_user_presence_parents();
CREATE FUNCTION security.valid_user_push_surface_presence_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'thread_id' IS NOT NULL AND r->>'channel_id' IS NOT NULL) OR ((SELECT jsonb_build_object('channel_id',p."channel_id") FROM public."threads" p WHERE p."id"::text=r->>'thread_id' AND p.isolation_state='active')->>'channel_id' IS NOT DISTINCT FROM r->>'channel_id'))) AND
 ((NOT (r->>'root_message_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'root_message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'root_message_id' IS NOT NULL) OR ((SELECT jsonb_build_object('root_message_id',p."root_message_id") FROM public."messages" p WHERE p."id"::text=r->>'root_message_id' AND p.isolation_state='active')->>'root_message_id' IS NOT DISTINCT FROM NULL::text))) AND
 ((NOT (r->>'channel_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."channels" p WHERE p."id"::text=r->>'channel_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_user_push_surface_presence_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_user_push_surface_presence_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_user_push_surface_presence_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'root_message_id',x."root_message_id",'team_id',x."team_id",'thread_id',x."thread_id") INTO current_row FROM public."user_push_surface_presence" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_user_push_surface_presence_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_user_push_surface_presence_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_user_push_surface_presence_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."user_push_surface_presence"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_user_push_surface_presence_parents();
CREATE FUNCTION security.valid_user_status_rules_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_user_status_rules_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_user_status_rules_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_user_status_rules_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."user_status_rules" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_user_status_rules_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_user_status_rules_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_user_status_rules_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."user_status_rules"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_user_status_rules_parents();
CREATE FUNCTION security.valid_messages_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'root_message_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'root_message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'root_message_id' IS NOT NULL) OR ((SELECT jsonb_build_object('root_message_id',p."root_message_id") FROM public."messages" p WHERE p."id"::text=r->>'root_message_id' AND p.isolation_state='active')->>'root_message_id' IS NOT DISTINCT FROM NULL::text))),false) $parents$;
 ALTER FUNCTION security.valid_messages_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_messages_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_messages_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'team_id',x."team_id",'thread_id',x."thread_id") INTO current_row FROM public."messages" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_messages_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_messages_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_messages_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."messages"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_messages_parents();
CREATE FUNCTION security.valid_message_basis_scopes_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_message_basis_scopes_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_message_basis_scopes_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_message_basis_scopes_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."message_basis_scopes" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_message_basis_scopes_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_message_basis_scopes_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_message_basis_scopes_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."message_basis_scopes"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_message_basis_scopes_parents();
CREATE FUNCTION security.valid_run_checkpoint_disclosure_sources_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_run_checkpoint_disclosure_sources_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_run_checkpoint_disclosure_sources_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_run_checkpoint_disclosure_sources_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."run_checkpoint_disclosure_sources" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_run_checkpoint_disclosure_sources_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_run_checkpoint_disclosure_sources_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_run_checkpoint_disclosure_sources_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."run_checkpoint_disclosure_sources"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_run_checkpoint_disclosure_sources_parents();
CREATE FUNCTION security.valid_thought_disclosure_sources_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_thought_disclosure_sources_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_thought_disclosure_sources_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_thought_disclosure_sources_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."thought_disclosure_sources" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_thought_disclosure_sources_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_thought_disclosure_sources_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_thought_disclosure_sources_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."thought_disclosure_sources"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_thought_disclosure_sources_parents();
CREATE FUNCTION security.valid_message_disclosure_sources_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_message_disclosure_sources_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_message_disclosure_sources_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_message_disclosure_sources_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."message_disclosure_sources" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_message_disclosure_sources_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_message_disclosure_sources_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_message_disclosure_sources_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."message_disclosure_sources"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_message_disclosure_sources_parents();
CREATE FUNCTION security.valid_disclosure_grants_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_disclosure_grants_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_disclosure_grants_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_disclosure_grants_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."disclosure_grants" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_disclosure_grants_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_disclosure_grants_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_disclosure_grants_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."disclosure_grants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_disclosure_grants_parents();
CREATE FUNCTION security.valid_scope_disclosure_grants_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_scope_disclosure_grants_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_scope_disclosure_grants_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_scope_disclosure_grants_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."scope_disclosure_grants" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_scope_disclosure_grants_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_scope_disclosure_grants_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_scope_disclosure_grants_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."scope_disclosure_grants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_scope_disclosure_grants_parents();
CREATE FUNCTION security.valid_run_basis_scopes_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_run_basis_scopes_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_run_basis_scopes_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_run_basis_scopes_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."run_basis_scopes" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_run_basis_scopes_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_run_basis_scopes_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_run_basis_scopes_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."run_basis_scopes"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_run_basis_scopes_parents();
CREATE FUNCTION security.valid_message_reactions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_message_reactions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_message_reactions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_message_reactions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."message_reactions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_message_reactions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_message_reactions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_message_reactions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."message_reactions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_message_reactions_parents();
CREATE FUNCTION security.valid_agents_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE((r->>'parent_agent_id' IS NULL OR NOT EXISTS(
   WITH RECURSIVE lineage(id,parent,path,cycle) AS (
    SELECT p.id,p."parent_agent_id",ARRAY[p.id],p.id::text=r->>'id' FROM public."agents" p
     WHERE p.id::text=r->>'parent_agent_id' AND p.isolation_state='active'
    UNION ALL SELECT p.id,p."parent_agent_id",l.path||p.id,p.id=ANY(l.path) OR p.id::text=r->>'id'
     FROM lineage l JOIN public."agents" p ON p.id=l.parent AND p.isolation_state='active'
     WHERE NOT l.cycle AND cardinality(l.path)<=10000
   ) SELECT 1 FROM lineage WHERE cycle OR cardinality(path)>10000)) AND
 ((r->>'routing_profile_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_routing_profiles" t WHERE t.isolation_state='active' AND t."id"::text=r->>'routing_profile_id' AND ((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROFILE')) OR (t."team_id" IS NULL AND t."organization_id"::text=r->>'organization_id' AND t.data_kind IN ('ORG_ROUTING_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$'))))),false) $parents$;
 ALTER FUNCTION security.valid_agents_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agents_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agents_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_agent_id',x."parent_agent_id",'routing_profile_id',x."routing_profile_id",'team_id',x."team_id") INTO current_row FROM public."agents" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agents_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agents_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agents_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agents"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agents_parents();
CREATE FUNCTION security.valid_agent_specialists_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_agent_specialists_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_specialists_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_specialists_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."agent_specialists" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_specialists_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_specialists_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_specialists_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_specialists"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_specialists_parents();
CREATE FUNCTION security.valid_agent_specialist_graph_revisions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_agent_specialist_graph_revisions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_specialist_graph_revisions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_specialist_graph_revisions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."agent_specialist_graph_revisions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_specialist_graph_revisions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_specialist_graph_revisions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_specialist_graph_revisions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_specialist_graph_revisions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_specialist_graph_revisions_parents();
CREATE FUNCTION security.valid_agent_delegations_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'relationship_id' IS NOT NULL AND r->>'coordinator_agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('coordinator_agent_id',p."coordinator_agent_id") FROM public."agent_specialists" p WHERE p."id"::text=r->>'relationship_id' AND p.isolation_state='active')->>'coordinator_agent_id' IS NOT DISTINCT FROM r->>'coordinator_agent_id'))) AND
 ((NOT (r->>'relationship_id' IS NOT NULL AND r->>'target_agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('specialist_agent_id',p."specialist_agent_id") FROM public."agent_specialists" p WHERE p."id"::text=r->>'relationship_id' AND p.isolation_state='active')->>'specialist_agent_id' IS NOT DISTINCT FROM r->>'target_agent_id'))) AND
 ((NOT (r->>'parent_run_id' IS NOT NULL AND r->>'coordinator_agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'parent_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'coordinator_agent_id'))) AND
 ((NOT (r->>'target_run_id' IS NOT NULL AND r->>'target_agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'target_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'target_agent_id'))) AND
 ((NOT (r->>'continuation_run_id' IS NOT NULL AND r->>'coordinator_agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'continuation_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'coordinator_agent_id'))) AND
 ((NOT (r->>'continuation_run_id' IS NOT NULL AND r->>'return_thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'continuation_run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'return_thread_id'))) AND
 ((NOT (r->>'parent_run_id' IS NOT NULL AND r->>'return_thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'parent_run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'return_thread_id'))),false) $parents$;
 ALTER FUNCTION security.valid_agent_delegations_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_delegations_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_delegations_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('continuation_run_id',x."continuation_run_id",'coordinator_agent_id',x."coordinator_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_run_id',x."parent_run_id",'relationship_id',x."relationship_id",'return_thread_id',x."return_thread_id",'target_agent_id',x."target_agent_id",'target_run_id',x."target_run_id",'team_id',x."team_id") INTO current_row FROM public."agent_delegations" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_delegations_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_delegations_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_delegations_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_delegations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_delegations_parents();
CREATE FUNCTION security.valid_outcome_jobs_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'current_setup_revision_id' IS NOT NULL AND r->>'id' IS NOT NULL) OR ((SELECT jsonb_build_object('outcome_job_id',p."outcome_job_id") FROM public."outcome_job_setup_revisions" p WHERE p."id"::text=r->>'current_setup_revision_id' AND p.isolation_state='active')->>'outcome_job_id' IS NOT DISTINCT FROM r->>'id'))) AND
 ((NOT (r->>'approved_setup_revision_id' IS NOT NULL AND r->>'id' IS NOT NULL) OR ((SELECT jsonb_build_object('outcome_job_id',p."outcome_job_id") FROM public."outcome_job_setup_revisions" p WHERE p."id"::text=r->>'approved_setup_revision_id' AND p.isolation_state='active')->>'outcome_job_id' IS NOT DISTINCT FROM r->>'id'))) AND
 ((NOT (r->>'root_run_id' IS NOT NULL AND r->>'id' IS NOT NULL) OR ((SELECT jsonb_build_object('outcome_job_id',p."outcome_job_id") FROM public."runs" p WHERE p."id"::text=r->>'root_run_id' AND p.isolation_state='active')->>'outcome_job_id' IS NOT DISTINCT FROM r->>'id'))) AND
 ((NOT (r->>'root_run_id' IS NOT NULL AND r->>'lead_agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'root_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'lead_agent_id'))) AND
 ((NOT (r->>'root_run_id' IS NOT NULL AND r->>'origin_thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'root_run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'origin_thread_id'))) AND
 ((NOT (r->>'task_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."tasks" p WHERE p."id"::text=r->>'task_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_outcome_jobs_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_outcome_jobs_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_outcome_jobs_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('approved_setup_revision_id',x."approved_setup_revision_id",'current_setup_revision_id',x."current_setup_revision_id",'id',x."id",'isolation_state',x."isolation_state",'lead_agent_id',x."lead_agent_id",'organization_id',x."organization_id",'origin_thread_id',x."origin_thread_id",'project_id',x."project_id",'root_run_id',x."root_run_id",'task_id',x."task_id",'team_id',x."team_id") INTO current_row FROM public."outcome_jobs" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_outcome_jobs_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_outcome_jobs_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_outcome_jobs_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."outcome_jobs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_outcome_jobs_parents();
CREATE FUNCTION security.valid_outcome_job_setup_revisions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'proposed_by_run_id' IS NOT NULL AND r->>'proposed_by_agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'proposed_by_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'proposed_by_agent_id'))) AND
 ((NOT (r->>'proposed_by_run_id' IS NOT NULL AND r->>'outcome_job_id' IS NOT NULL) OR ((SELECT jsonb_build_object('outcome_job_id',p."outcome_job_id") FROM public."runs" p WHERE p."id"::text=r->>'proposed_by_run_id' AND p.isolation_state='active')->>'outcome_job_id' IS NOT DISTINCT FROM r->>'outcome_job_id'))) AND
 ((NOT (r->>'approval_card_id' IS NOT NULL AND r->>'proposed_by_run_id' IS NOT NULL) OR ((SELECT jsonb_build_object('run_id',p."run_id") FROM public."agent_cards" p WHERE p."id"::text=r->>'approval_card_id' AND p.isolation_state='active')->>'run_id' IS NOT DISTINCT FROM r->>'proposed_by_run_id'))),false) $parents$;
 ALTER FUNCTION security.valid_outcome_job_setup_revisions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_outcome_job_setup_revisions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_outcome_job_setup_revisions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('approval_card_id',x."approval_card_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_job_id',x."outcome_job_id",'proposed_by_agent_id',x."proposed_by_agent_id",'proposed_by_run_id',x."proposed_by_run_id",'team_id',x."team_id") INTO current_row FROM public."outcome_job_setup_revisions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_outcome_job_setup_revisions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_outcome_job_setup_revisions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_outcome_job_setup_revisions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."outcome_job_setup_revisions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_outcome_job_setup_revisions_parents();
CREATE FUNCTION security.valid_outcome_job_specialists_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'setup_revision_id' IS NOT NULL AND r->>'outcome_job_id' IS NOT NULL) OR ((SELECT jsonb_build_object('outcome_job_id',p."outcome_job_id") FROM public."outcome_job_setup_revisions" p WHERE p."id"::text=r->>'setup_revision_id' AND p.isolation_state='active')->>'outcome_job_id' IS NOT DISTINCT FROM r->>'outcome_job_id'))) AND
 ((NOT (r->>'routing_profile_revision_id' IS NOT NULL AND r->>'routing_profile_id' IS NOT NULL) OR ((SELECT jsonb_build_object('profile_id',p."profile_id") FROM public."inference_routing_profile_revisions" p WHERE p."id"::text=r->>'routing_profile_revision_id' AND p.isolation_state='active')->>'profile_id' IS NOT DISTINCT FROM r->>'routing_profile_id'))) AND
 ((r->>'routing_profile_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_routing_profiles" t WHERE t.isolation_state='active' AND t."id"::text=r->>'routing_profile_id' AND ((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROFILE')) OR (t."team_id" IS NULL AND t."organization_id"::text=r->>'organization_id' AND t.data_kind IN ('ORG_ROUTING_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$'))))) AND
 ((r->>'routing_profile_revision_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_routing_profile_revisions" t WHERE t.isolation_state='active' AND t."id"::text=r->>'routing_profile_revision_id' AND ((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROFILE_REVISION')) OR (t."team_id" IS NULL AND t."organization_id"::text=r->>'organization_id' AND t.data_kind IN ('ORG_POLICY_REVISION') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$'))))),false) $parents$;
 ALTER FUNCTION security.valid_outcome_job_specialists_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_outcome_job_specialists_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_outcome_job_specialists_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_job_id',x."outcome_job_id",'routing_profile_id',x."routing_profile_id",'routing_profile_revision_id',x."routing_profile_revision_id",'setup_revision_id',x."setup_revision_id",'team_id',x."team_id") INTO current_row FROM public."outcome_job_specialists" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_outcome_job_specialists_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_outcome_job_specialists_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_outcome_job_specialists_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."outcome_job_specialists"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_outcome_job_specialists_parents();
CREATE FUNCTION security.valid_outcome_job_configured_agents_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'agent_id' IS NOT NULL AND r->>'planned_agent_id' IS NOT NULL) OR (r->>'agent_id' IS NOT DISTINCT FROM r->>'planned_agent_id'))),false) $parents$;
 ALTER FUNCTION security.valid_outcome_job_configured_agents_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_outcome_job_configured_agents_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_outcome_job_configured_agents_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'planned_agent_id',x."planned_agent_id",'team_id',x."team_id") INTO current_row FROM public."outcome_job_configured_agents" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_outcome_job_configured_agents_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_outcome_job_configured_agents_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_outcome_job_configured_agents_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."outcome_job_configured_agents"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_outcome_job_configured_agents_parents();
CREATE FUNCTION security.valid_outcome_job_access_blocks_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'run_id' IS NOT NULL AND r->>'outcome_job_id' IS NOT NULL) OR ((SELECT jsonb_build_object('outcome_job_id',p."outcome_job_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'outcome_job_id' IS NOT DISTINCT FROM r->>'outcome_job_id'))) AND
 ((NOT (r->>'run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'delegation_id' IS NOT NULL AND r->>'outcome_job_id' IS NOT NULL) OR ((SELECT jsonb_build_object('outcome_job_id',p."outcome_job_id") FROM public."agent_delegations" p WHERE p."id"::text=r->>'delegation_id' AND p.isolation_state='active')->>'outcome_job_id' IS NOT DISTINCT FROM r->>'outcome_job_id'))) AND
 ((NOT (r->>'delegation_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('target_agent_id',p."target_agent_id") FROM public."agent_delegations" p WHERE p."id"::text=r->>'delegation_id' AND p.isolation_state='active')->>'target_agent_id' IS NOT DISTINCT FROM r->>'agent_id'))),false) $parents$;
 ALTER FUNCTION security.valid_outcome_job_access_blocks_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_outcome_job_access_blocks_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_outcome_job_access_blocks_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'delegation_id',x."delegation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_job_id',x."outcome_job_id",'run_id',x."run_id",'team_id',x."team_id") INTO current_row FROM public."outcome_job_access_blocks" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_outcome_job_access_blocks_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_outcome_job_access_blocks_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_outcome_job_access_blocks_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."outcome_job_access_blocks"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_outcome_job_access_blocks_parents();
CREATE FUNCTION security.valid_outcome_job_artifacts_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'produced_by_run_id' IS NOT NULL AND r->>'outcome_job_id' IS NOT NULL) OR ((SELECT jsonb_build_object('outcome_job_id',p."outcome_job_id") FROM public."runs" p WHERE p."id"::text=r->>'produced_by_run_id' AND p.isolation_state='active')->>'outcome_job_id' IS NOT DISTINCT FROM r->>'outcome_job_id'))) AND
 ((NOT (r->>'produced_by_run_id' IS NOT NULL AND r->>'produced_by_agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'produced_by_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'produced_by_agent_id'))),false) $parents$;
 ALTER FUNCTION security.valid_outcome_job_artifacts_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_outcome_job_artifacts_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_outcome_job_artifacts_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_job_id',x."outcome_job_id",'produced_by_agent_id',x."produced_by_agent_id",'produced_by_run_id',x."produced_by_run_id",'team_id',x."team_id") INTO current_row FROM public."outcome_job_artifacts" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_outcome_job_artifacts_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_outcome_job_artifacts_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_outcome_job_artifacts_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."outcome_job_artifacts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_outcome_job_artifacts_parents();
CREATE FUNCTION security.valid_inference_providers_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'active_credential_binding_id' IS NOT NULL AND r->>'id' IS NOT NULL) OR ((SELECT jsonb_build_object('provider_id',p."provider_id") FROM public."inference_credential_bindings" p WHERE p."id"::text=r->>'active_credential_binding_id' AND p.isolation_state='active')->>'provider_id' IS NOT DISTINCT FROM r->>'id'))) AND
 ((r->>'active_credential_binding_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_credential_bindings" t WHERE t.isolation_state='active' AND t."id"::text=r->>'active_credential_binding_id' AND ((r->>'data_kind' IN ('TEAM_PROVIDER') AND t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_CREDENTIAL')) OR (r->>'data_kind' IN ('ORG_PROVIDER_POLICY') AND t."team_id" IS NULL AND t."organization_id"::text=r->>'organization_id' AND t.data_kind IN ('ORG_BROKER_CREDENTIAL') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$'))))),false) $parents$;
 ALTER FUNCTION security.valid_inference_providers_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_inference_providers_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_inference_providers_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('active_credential_binding_id',x."active_credential_binding_id",'data_kind',x."data_kind",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."inference_providers" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_inference_providers_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_inference_providers_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_inference_providers_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."inference_providers"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_inference_providers_parents();
CREATE FUNCTION security.valid_inference_credential_bindings_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((r->>'provider_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_providers" t WHERE t.isolation_state='active' AND t."id"::text=r->>'provider_id' AND ((r->>'data_kind' IN ('TEAM_CREDENTIAL') AND t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROVIDER')) OR (r->>'data_kind' IN ('ORG_BROKER_CREDENTIAL') AND t."team_id" IS NULL AND t."organization_id"::text=r->>'organization_id' AND t.data_kind IN ('ORG_PROVIDER_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$'))))),false) $parents$;
 ALTER FUNCTION security.valid_inference_credential_bindings_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_inference_credential_bindings_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_inference_credential_bindings_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('data_kind',x."data_kind",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'provider_id',x."provider_id",'team_id',x."team_id") INTO current_row FROM public."inference_credential_bindings" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_inference_credential_bindings_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_inference_credential_bindings_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_inference_credential_bindings_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."inference_credential_bindings"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_inference_credential_bindings_parents();
CREATE FUNCTION security.valid_inference_models_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((r->>'provider_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_providers" t WHERE t.isolation_state='active' AND t."id"::text=r->>'provider_id' AND ((r->>'data_kind' IN ('TEAM_MODEL') AND t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROVIDER')) OR (r->>'data_kind' IN ('ORG_MODEL_POLICY') AND t."team_id" IS NULL AND t."organization_id"::text=r->>'organization_id' AND t.data_kind IN ('ORG_PROVIDER_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$'))))),false) $parents$;
 ALTER FUNCTION security.valid_inference_models_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_inference_models_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_inference_models_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('data_kind',x."data_kind",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'provider_id',x."provider_id",'team_id',x."team_id") INTO current_row FROM public."inference_models" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_inference_models_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_inference_models_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_inference_models_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."inference_models"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_inference_models_parents();
CREATE FUNCTION security.valid_inference_routing_profiles_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'current_revision_id' IS NOT NULL AND r->>'id' IS NOT NULL) OR ((SELECT jsonb_build_object('profile_id',p."profile_id") FROM public."inference_routing_profile_revisions" p WHERE p."id"::text=r->>'current_revision_id' AND p.isolation_state='active')->>'profile_id' IS NOT DISTINCT FROM r->>'id'))) AND
 ((r->>'current_revision_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_routing_profile_revisions" t WHERE t.isolation_state='active' AND t."id"::text=r->>'current_revision_id' AND ((r->>'data_kind' IN ('TEAM_PROFILE') AND t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROFILE_REVISION')) OR (r->>'data_kind' IN ('ORG_ROUTING_POLICY') AND t."team_id" IS NULL AND t."organization_id"::text=r->>'organization_id' AND t.data_kind IN ('ORG_POLICY_REVISION') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$'))))),false) $parents$;
 ALTER FUNCTION security.valid_inference_routing_profiles_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_inference_routing_profiles_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_inference_routing_profiles_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('current_revision_id',x."current_revision_id",'data_kind',x."data_kind",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."inference_routing_profiles" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_inference_routing_profiles_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_inference_routing_profiles_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_inference_routing_profiles_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."inference_routing_profiles"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_inference_routing_profiles_parents();
CREATE FUNCTION security.valid_inference_routing_profile_revisions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((r->>'profile_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_routing_profiles" t WHERE t.isolation_state='active' AND t."id"::text=r->>'profile_id' AND ((r->>'data_kind' IN ('TEAM_PROFILE_REVISION') AND t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROFILE')) OR (r->>'data_kind' IN ('ORG_POLICY_REVISION') AND t."team_id" IS NULL AND t."organization_id"::text=r->>'organization_id' AND t.data_kind IN ('ORG_ROUTING_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$'))))),false) $parents$;
 ALTER FUNCTION security.valid_inference_routing_profile_revisions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_inference_routing_profile_revisions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_inference_routing_profile_revisions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('data_kind',x."data_kind",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'profile_id',x."profile_id",'team_id',x."team_id") INTO current_row FROM public."inference_routing_profile_revisions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_inference_routing_profile_revisions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_inference_routing_profile_revisions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_inference_routing_profile_revisions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."inference_routing_profile_revisions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_inference_routing_profile_revisions_parents();
CREATE FUNCTION security.valid_agent_bindings_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_agent_bindings_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_bindings_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_bindings_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."agent_bindings" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_bindings_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_bindings_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_bindings_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_bindings"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_bindings_parents();
CREATE FUNCTION security.valid_runs_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'trigger_delivery_id' IS NOT NULL AND r->>'trigger_id' IS NOT NULL) OR ((SELECT jsonb_build_object('trigger_id',p."trigger_id") FROM public."agent_trigger_deliveries" p WHERE p."id"::text=r->>'trigger_delivery_id' AND p.isolation_state='active')->>'trigger_id' IS NOT DISTINCT FROM r->>'trigger_id'))) AND
 ((NOT (r->>'trigger_message_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'trigger_message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'delegation_invocation_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('target_agent_id',p."target_agent_id") FROM public."agent_delegations" p WHERE p."id"::text=r->>'delegation_invocation_id' AND p.isolation_state='active')->>'target_agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'restart_of_run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'restart_of_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'restart_of_run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'restart_of_run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'continuation_of_run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'continuation_of_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'continuation_of_run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'continuation_of_run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((r->>'outcome_profile_revision_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_routing_profile_revisions" t WHERE t.isolation_state='active' AND t."id"::text=r->>'outcome_profile_revision_id' AND ((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROFILE_REVISION')) OR (t."team_id" IS NULL AND t."organization_id"::text=r->>'organization_id' AND t.data_kind IN ('ORG_POLICY_REVISION') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$'))))),false) $parents$;
 ALTER FUNCTION security.valid_runs_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_runs_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_runs_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'continuation_of_run_id',x."continuation_of_run_id",'delegation_invocation_id',x."delegation_invocation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_profile_revision_id',x."outcome_profile_revision_id",'restart_of_run_id',x."restart_of_run_id",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id",'trigger_message_id',x."trigger_message_id") INTO current_row FROM public."runs" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_runs_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_runs_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_runs_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."runs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_runs_parents();
CREATE FUNCTION security.valid_agent_cards_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'thread_id' IS NOT NULL AND r->>'channel_id' IS NOT NULL) OR ((SELECT jsonb_build_object('channel_id',p."channel_id") FROM public."threads" p WHERE p."id"::text=r->>'thread_id' AND p.isolation_state='active')->>'channel_id' IS NOT DISTINCT FROM r->>'channel_id'))) AND
 ((NOT (r->>'message_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'response_message_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'response_message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'wait_run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'wait_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'wait_run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'wait_run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'resumed_by_run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'resumed_by_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'resumed_by_run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'resumed_by_run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))),false) $parents$;
 ALTER FUNCTION security.valid_agent_cards_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_cards_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_cards_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'response_message_id',x."response_message_id",'resumed_by_run_id',x."resumed_by_run_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id",'wait_run_id',x."wait_run_id") INTO current_row FROM public."agent_cards" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_cards_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_cards_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_cards_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_cards"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_cards_parents();
CREATE FUNCTION security.valid_agent_app_connection_requests_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'origin_run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'origin_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'origin_run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'origin_run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'message_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'origin_trigger_message_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'origin_trigger_message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'continuation_run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'continuation_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'continuation_run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'continuation_run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((r->>'selected_catalog_entry_id' IS NULL OR EXISTS(SELECT 1 FROM public."mcp_catalog_entries" t WHERE t.isolation_state='active' AND t."id"::text=r->>'selected_catalog_entry_id' AND ((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_CATALOG_ENTRY')) OR (t."team_id" IS NULL AND (t."organization_id"::text=r->>'organization_id' OR t."organization_id" IS NULL) AND t.data_kind IN ('PLATFORM_DESCRIPTOR') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$'))))),false) $parents$;
 ALTER FUNCTION security.valid_agent_app_connection_requests_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_app_connection_requests_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_app_connection_requests_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'continuation_run_id',x."continuation_run_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_run_id',x."origin_run_id",'origin_trigger_message_id',x."origin_trigger_message_id",'selected_catalog_entry_id',x."selected_catalog_entry_id",'team_id',x."team_id",'thread_id',x."thread_id") INTO current_row FROM public."agent_app_connection_requests" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_app_connection_requests_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_app_connection_requests_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_app_connection_requests_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_app_connection_requests"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_app_connection_requests_parents();
CREATE FUNCTION security.valid_agent_handoff_requests_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'origin_run_id' IS NOT NULL AND r->>'from_agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'origin_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'from_agent_id'))) AND
 ((NOT (r->>'destination_thread_id' IS NOT NULL AND r->>'destination_channel_id' IS NOT NULL) OR ((SELECT jsonb_build_object('channel_id',p."channel_id") FROM public."threads" p WHERE p."id"::text=r->>'destination_thread_id' AND p.isolation_state='active')->>'channel_id' IS NOT DISTINCT FROM r->>'destination_channel_id'))) AND
 ((NOT (r->>'brief_message_id' IS NOT NULL AND r->>'destination_thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'brief_message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'destination_thread_id'))),false) $parents$;
 ALTER FUNCTION security.valid_agent_handoff_requests_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_handoff_requests_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_handoff_requests_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('brief_message_id',x."brief_message_id",'destination_channel_id',x."destination_channel_id",'destination_thread_id',x."destination_thread_id",'from_agent_id',x."from_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_run_id',x."origin_run_id",'team_id',x."team_id") INTO current_row FROM public."agent_handoff_requests" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_handoff_requests_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_handoff_requests_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_handoff_requests_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_handoff_requests"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_handoff_requests_parents();
CREATE FUNCTION security.valid_run_checkpoints_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'root_message_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'root_message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'consumed_by_run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'consumed_by_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'consumed_by_run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'consumed_by_run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))),false) $parents$;
 ALTER FUNCTION security.valid_run_checkpoints_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_run_checkpoints_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_run_checkpoints_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'consumed_by_run_id',x."consumed_by_run_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id") INTO current_row FROM public."run_checkpoints" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_run_checkpoints_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_run_checkpoints_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_run_checkpoints_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."run_checkpoints"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_run_checkpoints_parents();
CREATE FUNCTION security.valid_run_tool_effects_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_run_tool_effects_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_run_tool_effects_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_run_tool_effects_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."run_tool_effects" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_run_tool_effects_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_run_tool_effects_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_run_tool_effects_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."run_tool_effects"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_run_tool_effects_parents();
CREATE FUNCTION security.valid_run_document_sessions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'parent_page_id' IS NOT NULL AND r->>'space_id' IS NOT NULL) OR ((SELECT jsonb_build_object('space_id',p."space_id") FROM public."knowledge_pages" p WHERE p."id"::text=r->>'parent_page_id' AND p.isolation_state='active')->>'space_id' IS NOT DISTINCT FROM r->>'space_id'))) AND
 ((NOT (r->>'override_parent_page_id' IS NOT NULL AND r->>'override_space_id' IS NOT NULL) OR ((SELECT jsonb_build_object('space_id',p."space_id") FROM public."knowledge_pages" p WHERE p."id"::text=r->>'override_parent_page_id' AND p.isolation_state='active')->>'space_id' IS NOT DISTINCT FROM r->>'override_space_id'))) AND
 ((NOT (r->>'attachment_id' IS NOT NULL AND r->>'page_id' IS NOT NULL) OR ((SELECT jsonb_build_object('knowledge_page_id',p."knowledge_page_id") FROM public."attachments" p WHERE p."id"::text=r->>'attachment_id' AND p.isolation_state='active')->>'knowledge_page_id' IS NOT DISTINCT FROM r->>'page_id'))),false) $parents$;
 ALTER FUNCTION security.valid_run_document_sessions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_run_document_sessions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_run_document_sessions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'attachment_id',x."attachment_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'override_parent_page_id',x."override_parent_page_id",'override_space_id',x."override_space_id",'page_id',x."page_id",'parent_page_id',x."parent_page_id",'run_id',x."run_id",'space_id',x."space_id",'team_id',x."team_id",'thread_id',x."thread_id") INTO current_row FROM public."run_document_sessions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_run_document_sessions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_run_document_sessions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_run_document_sessions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."run_document_sessions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_run_document_sessions_parents();
CREATE FUNCTION security.valid_run_document_chunks_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_run_document_chunks_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_run_document_chunks_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_run_document_chunks_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."run_document_chunks" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_run_document_chunks_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_run_document_chunks_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_run_document_chunks_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."run_document_chunks"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_run_document_chunks_parents();
CREATE FUNCTION security.valid_run_thinking_chunks_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_run_thinking_chunks_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_run_thinking_chunks_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_run_thinking_chunks_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."run_thinking_chunks" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_run_thinking_chunks_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_run_thinking_chunks_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_run_thinking_chunks_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."run_thinking_chunks"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_run_thinking_chunks_parents();
CREATE FUNCTION security.valid_run_thread_pending_messages_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'message_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'thread_id' IS NOT NULL AND r->>'channel_id' IS NOT NULL) OR ((SELECT jsonb_build_object('channel_id',p."channel_id") FROM public."threads" p WHERE p."id"::text=r->>'thread_id' AND p.isolation_state='active')->>'channel_id' IS NOT DISTINCT FROM r->>'channel_id'))) AND
 ((NOT (r->>'trigger_delivery_id' IS NOT NULL AND r->>'trigger_id' IS NOT NULL) OR ((SELECT jsonb_build_object('trigger_id',p."trigger_id") FROM public."agent_trigger_deliveries" p WHERE p."id"::text=r->>'trigger_delivery_id' AND p.isolation_state='active')->>'trigger_id' IS NOT DISTINCT FROM r->>'trigger_id'))) AND
 ((NOT (r->>'mailbox_message_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."agent_mailbox_messages" p WHERE p."id"::text=r->>'mailbox_message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'mailbox_message_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('to_agent_id',p."to_agent_id") FROM public."agent_mailbox_messages" p WHERE p."id"::text=r->>'mailbox_message_id' AND p.isolation_state='active')->>'to_agent_id' IS NOT DISTINCT FROM r->>'agent_id'))),false) $parents$;
 ALTER FUNCTION security.valid_run_thread_pending_messages_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_run_thread_pending_messages_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_run_thread_pending_messages_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'isolation_state',x."isolation_state",'mailbox_message_id',x."mailbox_message_id",'message_id',x."message_id",'organization_id',x."organization_id",'seq',x."seq",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id") INTO current_row FROM public."run_thread_pending_messages" x WHERE x."seq" IS NOT DISTINCT FROM NEW."seq";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_run_thread_pending_messages_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_run_thread_pending_messages_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_run_thread_pending_messages_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."run_thread_pending_messages"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_run_thread_pending_messages_parents();
CREATE FUNCTION security.valid_agent_triggers_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'target_thread_id' IS NOT NULL AND r->>'target_channel_id' IS NOT NULL) OR ((SELECT jsonb_build_object('channel_id',p."channel_id") FROM public."threads" p WHERE p."id"::text=r->>'target_thread_id' AND p.isolation_state='active')->>'channel_id' IS NOT DISTINCT FROM r->>'target_channel_id'))) AND
 ((NOT (r->>'scope_board_id' IS NOT NULL AND r->>'scope_project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."boards" p WHERE p."id"::text=r->>'scope_board_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'scope_project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_agent_triggers_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_triggers_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_triggers_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'scope_board_id',x."scope_board_id",'scope_project_id',x."scope_project_id",'target_channel_id',x."target_channel_id",'target_thread_id',x."target_thread_id",'team_id',x."team_id") INTO current_row FROM public."agent_triggers" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_triggers_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_triggers_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_triggers_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_triggers"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_triggers_parents();
CREATE FUNCTION security.valid_agent_trigger_subject_threads_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'trigger_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."agent_triggers" p WHERE p."id"::text=r->>'trigger_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."threads" p WHERE p."id"::text=r->>'thread_id' AND p.isolation_state='active')->>'agent_id'))) AND
 ((NOT (r->>'trigger_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('target_channel_id',p."target_channel_id") FROM public."agent_triggers" p WHERE p."id"::text=r->>'trigger_id' AND p.isolation_state='active')->>'target_channel_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('channel_id',p."channel_id") FROM public."threads" p WHERE p."id"::text=r->>'thread_id' AND p.isolation_state='active')->>'channel_id'))),false) $parents$;
 ALTER FUNCTION security.valid_agent_trigger_subject_threads_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_trigger_subject_threads_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_trigger_subject_threads_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('isolation_state',x."isolation_state",'organization_id',x."organization_id",'subject_key',x."subject_key",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_id',x."trigger_id") INTO current_row FROM public."agent_trigger_subject_threads" x WHERE x."trigger_id" IS NOT DISTINCT FROM NEW."trigger_id" AND x."subject_key" IS NOT DISTINCT FROM NEW."subject_key";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_trigger_subject_threads_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_trigger_subject_threads_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_trigger_subject_threads_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_trigger_subject_threads"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_trigger_subject_threads_parents();
CREATE FUNCTION security.valid_agent_ticket_work_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'task_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."tasks" p WHERE p."id"::text=r->>'task_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))) AND
 ((NOT (r->>'trigger_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."agent_triggers" p WHERE p."id"::text=r->>'trigger_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'started_by_event_id' IS NOT NULL AND r->>'task_id' IS NOT NULL) OR ((SELECT jsonb_build_object('task_id',p."task_id") FROM public."task_events" p WHERE p."id"::text=r->>'started_by_event_id' AND p.isolation_state='active')->>'task_id' IS NOT DISTINCT FROM r->>'task_id'))) AND
 ((NOT (r->>'policy_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."executor_standing_policies" p WHERE p."id"::text=r->>'policy_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))),false) $parents$;
 ALTER FUNCTION security.valid_agent_ticket_work_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_ticket_work_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_ticket_work_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'policy_id',x."policy_id",'project_id',x."project_id",'started_by_event_id',x."started_by_event_id",'task_id',x."task_id",'team_id',x."team_id",'trigger_id',x."trigger_id") INTO current_row FROM public."agent_ticket_work" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_ticket_work_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_ticket_work_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_ticket_work_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_ticket_work"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_ticket_work_parents();
CREATE FUNCTION security.valid_agent_reminders_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'work_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."agent_ticket_work" p WHERE p."id"::text=r->>'work_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'work_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."agent_ticket_work" p WHERE p."id"::text=r->>'work_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'created_by_run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'created_by_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'created_by_run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'created_by_run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))),false) $parents$;
 ALTER FUNCTION security.valid_agent_reminders_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_reminders_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_reminders_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'created_by_run_id',x."created_by_run_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id",'work_id',x."work_id") INTO current_row FROM public."agent_reminders" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_reminders_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_reminders_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_reminders_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_reminders"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_reminders_parents();
CREATE FUNCTION security.valid_plans_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'channel_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."channels" p WHERE p."id"::text=r->>'channel_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_plans_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_plans_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_plans_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'team_id',x."team_id") INTO current_row FROM public."plans" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_plans_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_plans_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_plans_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."plans"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_plans_parents();
CREATE FUNCTION security.valid_agent_todo_templates_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'proposed_by_run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'proposed_by_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))),false) $parents$;
 ALTER FUNCTION security.valid_agent_todo_templates_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_todo_templates_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_todo_templates_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'proposed_by_run_id',x."proposed_by_run_id",'team_id',x."team_id") INTO current_row FROM public."agent_todo_templates" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_todo_templates_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_todo_templates_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_todo_templates_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_todo_templates"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_todo_templates_parents();
CREATE FUNCTION security.valid_agent_todos_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'template_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."agent_todo_templates" p WHERE p."agent_id"::text=r->>'agent_id' AND p."id"::text=r->>'template_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'active_run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'active_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'active_run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'active_run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))),false) $parents$;
 ALTER FUNCTION security.valid_agent_todos_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_todos_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_todos_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('active_run_id',x."active_run_id",'agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'template_id',x."template_id",'thread_id',x."thread_id") INTO current_row FROM public."agent_todos" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_todos_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_todos_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_todos_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_todos"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_todos_parents();
CREATE FUNCTION security.valid_plan_steps_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_plan_steps_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_plan_steps_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_plan_steps_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."plan_steps" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_plan_steps_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_plan_steps_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_plan_steps_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."plan_steps"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_plan_steps_parents();
CREATE FUNCTION security.valid_agent_mailbox_messages_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'plan_step_id' IS NOT NULL AND r->>'plan_id' IS NOT NULL) OR ((SELECT jsonb_build_object('plan_id',p."plan_id") FROM public."plan_steps" p WHERE p."id"::text=r->>'plan_step_id' AND p.isolation_state='active')->>'plan_id' IS NOT DISTINCT FROM r->>'plan_id'))) AND
 ((NOT (r->>'workflow_step_run_id' IS NOT NULL AND r->>'workflow_run_id' IS NOT NULL) OR ((SELECT jsonb_build_object('workflow_run_id',p."workflow_run_id") FROM public."workflow_step_runs" p WHERE p."id"::text=r->>'workflow_step_run_id' AND p.isolation_state='active')->>'workflow_run_id' IS NOT DISTINCT FROM r->>'workflow_run_id'))) AND
 ((NOT (r->>'thread_id' IS NOT NULL AND r->>'channel_id' IS NOT NULL) OR ((SELECT jsonb_build_object('channel_id',p."channel_id") FROM public."threads" p WHERE p."id"::text=r->>'thread_id' AND p.isolation_state='active')->>'channel_id' IS NOT DISTINCT FROM r->>'channel_id'))),false) $parents$;
 ALTER FUNCTION security.valid_agent_mailbox_messages_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_mailbox_messages_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_mailbox_messages_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'team_id',x."team_id",'thread_id',x."thread_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id") INTO current_row FROM public."agent_mailbox_messages" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_mailbox_messages_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_mailbox_messages_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_mailbox_messages_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_mailbox_messages"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_mailbox_messages_parents();
CREATE FUNCTION security.valid_workflow_installations_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'channel_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."channels" p WHERE p."id"::text=r->>'channel_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_workflow_installations_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_workflow_installations_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_workflow_installations_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id") INTO current_row FROM public."workflow_installations" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_workflow_installations_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_workflow_installations_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_workflow_installations_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."workflow_installations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_workflow_installations_parents();
CREATE FUNCTION security.valid_workflow_state_entries_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'workflow_run_id' IS NOT NULL AND r->>'workflow_installation_id' IS NOT NULL) OR ((SELECT jsonb_build_object('installation_id',p."installation_id") FROM public."workflow_runs" p WHERE p."id"::text=r->>'workflow_run_id' AND p.isolation_state='active')->>'installation_id' IS NOT DISTINCT FROM r->>'workflow_installation_id'))) AND
 ((NOT (r->>'workflow_step_run_id' IS NOT NULL AND r->>'workflow_run_id' IS NOT NULL) OR ((SELECT jsonb_build_object('workflow_run_id',p."workflow_run_id") FROM public."workflow_step_runs" p WHERE p."id"::text=r->>'workflow_step_run_id' AND p.isolation_state='active')->>'workflow_run_id' IS NOT DISTINCT FROM r->>'workflow_run_id'))),false) $parents$;
 ALTER FUNCTION security.valid_workflow_state_entries_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_workflow_state_entries_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_workflow_state_entries_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'workflow_installation_id',x."workflow_installation_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id") INTO current_row FROM public."workflow_state_entries" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_workflow_state_entries_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_workflow_state_entries_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_workflow_state_entries_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."workflow_state_entries"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_workflow_state_entries_parents();
CREATE FUNCTION security.valid_workflow_runs_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'origin_thread_id' IS NOT NULL AND r->>'origin_channel_id' IS NOT NULL) OR ((SELECT jsonb_build_object('channel_id',p."channel_id") FROM public."threads" p WHERE p."id"::text=r->>'origin_thread_id' AND p.isolation_state='active')->>'channel_id' IS NOT DISTINCT FROM r->>'origin_channel_id'))) AND
 ((NOT (r->>'origin_message_id' IS NOT NULL AND r->>'origin_thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'origin_message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'origin_thread_id'))) AND
 ((NOT (r->>'reply_root_message_id' IS NOT NULL AND r->>'origin_thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'reply_root_message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'origin_thread_id'))) AND
 ((NOT (r->>'reply_root_message_id' IS NOT NULL) OR ((SELECT jsonb_build_object('root_message_id',p."root_message_id") FROM public."messages" p WHERE p."id"::text=r->>'reply_root_message_id' AND p.isolation_state='active')->>'root_message_id' IS NOT DISTINCT FROM NULL::text))) AND
 ((NOT (r->>'trigger_delivery_id' IS NOT NULL AND r->>'trigger_id' IS NOT NULL) OR ((SELECT jsonb_build_object('trigger_id',p."trigger_id") FROM public."agent_trigger_deliveries" p WHERE p."id"::text=r->>'trigger_delivery_id' AND p.isolation_state='active')->>'trigger_id' IS NOT DISTINCT FROM r->>'trigger_id'))) AND
 ((NOT (r->>'plan_step_id' IS NOT NULL AND r->>'plan_id' IS NOT NULL) OR ((SELECT jsonb_build_object('plan_id',p."plan_id") FROM public."plan_steps" p WHERE p."id"::text=r->>'plan_step_id' AND p.isolation_state='active')->>'plan_id' IS NOT DISTINCT FROM r->>'plan_id'))) AND
 ((NOT (r->>'retried_from_workflow_run_id' IS NOT NULL AND r->>'installation_id' IS NOT NULL) OR ((SELECT jsonb_build_object('installation_id',p."installation_id") FROM public."workflow_runs" p WHERE p."id"::text=r->>'retried_from_workflow_run_id' AND p.isolation_state='active')->>'installation_id' IS NOT DISTINCT FROM r->>'installation_id'))),false) $parents$;
 ALTER FUNCTION security.valid_workflow_runs_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_workflow_runs_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_workflow_runs_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_channel_id',x."origin_channel_id",'origin_message_id',x."origin_message_id",'origin_thread_id',x."origin_thread_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'reply_root_message_id',x."reply_root_message_id",'retried_from_workflow_run_id',x."retried_from_workflow_run_id",'team_id',x."team_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id") INTO current_row FROM public."workflow_runs" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_workflow_runs_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_workflow_runs_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_workflow_runs_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."workflow_runs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_workflow_runs_parents();
CREATE FUNCTION security.valid_workflow_step_runs_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'agent_run_id' IS NOT NULL AND r->>'assigned_agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'agent_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'assigned_agent_id'))),false) $parents$;
 ALTER FUNCTION security.valid_workflow_step_runs_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_workflow_step_runs_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_workflow_step_runs_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_run_id',x."agent_run_id",'assigned_agent_id',x."assigned_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."workflow_step_runs" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_workflow_step_runs_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_workflow_step_runs_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_workflow_step_runs_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."workflow_step_runs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_workflow_step_runs_parents();
CREATE FUNCTION security.valid_execution_environment_templates_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'channel_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."channels" p WHERE p."id"::text=r->>'channel_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_execution_environment_templates_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_execution_environment_templates_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_execution_environment_templates_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id") INTO current_row FROM public."execution_environment_templates" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_execution_environment_templates_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_execution_environment_templates_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_execution_environment_templates_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."execution_environment_templates"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_execution_environment_templates_parents();
CREATE FUNCTION security.valid_execution_environment_instances_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'workflow_step_run_id' IS NOT NULL AND r->>'workflow_run_id' IS NOT NULL) OR ((SELECT jsonb_build_object('workflow_run_id',p."workflow_run_id") FROM public."workflow_step_runs" p WHERE p."id"::text=r->>'workflow_step_run_id' AND p.isolation_state='active')->>'workflow_run_id' IS NOT DISTINCT FROM r->>'workflow_run_id'))) AND
 ((NOT (r->>'run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'channel_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."channels" p WHERE p."id"::text=r->>'channel_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))) AND
 ((NOT (r->>'workflow_run_id' IS NOT NULL AND r->>'source_authority_ref' IS NOT NULL) OR ((SELECT jsonb_build_object('source_authority_ref',p."source_authority_ref") FROM public."workflow_runs" p WHERE p."id"::text=r->>'workflow_run_id' AND p.isolation_state='active')->>'source_authority_ref' IS NOT DISTINCT FROM r->>'source_authority_ref'))) AND
 ((NOT (r->>'workflow_run_id' IS NOT NULL AND r->>'source_authority_fence' IS NOT NULL) OR ((SELECT jsonb_build_object('source_authority_fence',p."source_authority_fence") FROM public."workflow_runs" p WHERE p."id"::text=r->>'workflow_run_id' AND p.isolation_state='active')->>'source_authority_fence' IS NOT DISTINCT FROM r->>'source_authority_fence'))),false) $parents$;
 ALTER FUNCTION security.valid_execution_environment_instances_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_execution_environment_instances_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_execution_environment_instances_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'source_authority_fence',x."source_authority_fence",'source_authority_ref',x."source_authority_ref",'team_id',x."team_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id") INTO current_row FROM public."execution_environment_instances" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_execution_environment_instances_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_execution_environment_instances_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_execution_environment_instances_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."execution_environment_instances"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_execution_environment_instances_parents();
CREATE FUNCTION security.valid_execution_leases_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_execution_leases_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_execution_leases_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_execution_leases_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."execution_leases" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_execution_leases_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_execution_leases_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_execution_leases_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."execution_leases"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_execution_leases_parents();
CREATE FUNCTION security.valid_execution_usage_ledger_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'workflow_step_run_id' IS NOT NULL AND r->>'workflow_run_id' IS NOT NULL) OR ((SELECT jsonb_build_object('workflow_run_id',p."workflow_run_id") FROM public."workflow_step_runs" p WHERE p."id"::text=r->>'workflow_step_run_id' AND p.isolation_state='active')->>'workflow_run_id' IS NOT DISTINCT FROM r->>'workflow_run_id'))) AND
 ((NOT (r->>'instance_id' IS NOT NULL AND r->>'template_id' IS NOT NULL) OR ((SELECT jsonb_build_object('template_id',p."template_id") FROM public."execution_environment_instances" p WHERE p."id"::text=r->>'instance_id' AND p.isolation_state='active')->>'template_id' IS NOT DISTINCT FROM r->>'template_id'))) AND
 ((NOT (r->>'instance_id' IS NOT NULL AND r->>'workflow_run_id' IS NOT NULL) OR ((SELECT jsonb_build_object('workflow_run_id',p."workflow_run_id") FROM public."execution_environment_instances" p WHERE p."id"::text=r->>'instance_id' AND p.isolation_state='active')->>'workflow_run_id' IS NOT DISTINCT FROM r->>'workflow_run_id'))) AND
 ((NOT (r->>'instance_id' IS NOT NULL AND r->>'workflow_step_run_id' IS NOT NULL) OR ((SELECT jsonb_build_object('workflow_step_run_id',p."workflow_step_run_id") FROM public."execution_environment_instances" p WHERE p."id"::text=r->>'instance_id' AND p.isolation_state='active')->>'workflow_step_run_id' IS NOT DISTINCT FROM r->>'workflow_step_run_id'))) AND
 ((NOT (r->>'instance_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."execution_environment_instances" p WHERE p."id"::text=r->>'instance_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'instance_id' IS NOT NULL AND r->>'run_id' IS NOT NULL) OR ((SELECT jsonb_build_object('run_id',p."run_id") FROM public."execution_environment_instances" p WHERE p."id"::text=r->>'instance_id' AND p.isolation_state='active')->>'run_id' IS NOT DISTINCT FROM r->>'run_id'))),false) $parents$;
 ALTER FUNCTION security.valid_execution_usage_ledger_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_execution_usage_ledger_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_execution_usage_ledger_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'id',x."id",'instance_id',x."instance_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id",'template_id',x."template_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id") INTO current_row FROM public."execution_usage_ledger" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_execution_usage_ledger_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_execution_usage_ledger_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_execution_usage_ledger_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."execution_usage_ledger"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_execution_usage_ledger_parents();
CREATE FUNCTION security.valid_resource_locks_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'plan_id' IS NOT NULL AND r->>'run_id' IS NOT NULL) OR ((SELECT jsonb_build_object('run_id',p."run_id") FROM public."plans" p WHERE p."id"::text=r->>'plan_id' AND p.isolation_state='active')->>'run_id' IS NOT DISTINCT FROM r->>'run_id'))),false) $parents$;
 ALTER FUNCTION security.valid_resource_locks_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_resource_locks_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_resource_locks_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'plan_id',x."plan_id",'run_id',x."run_id",'team_id',x."team_id") INTO current_row FROM public."resource_locks" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_resource_locks_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_resource_locks_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_resource_locks_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."resource_locks"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_resource_locks_parents();
CREATE FUNCTION security.valid_tool_registry_entries_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_tool_registry_entries_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_tool_registry_entries_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_tool_registry_entries_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."tool_registry_entries" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_tool_registry_entries_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_tool_registry_entries_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_tool_registry_entries_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."tool_registry_entries"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_tool_registry_entries_parents();
CREATE FUNCTION security.valid_mcp_catalog_entries_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_mcp_catalog_entries_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_mcp_catalog_entries_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mcp_catalog_entries_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."mcp_catalog_entries" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_mcp_catalog_entries_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_mcp_catalog_entries_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_mcp_catalog_entries_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."mcp_catalog_entries"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mcp_catalog_entries_parents();
CREATE FUNCTION security.valid_mcp_catalog_organization_locks_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((r->>'catalog_entry_id' IS NULL OR EXISTS(SELECT 1 FROM public."mcp_catalog_entries" t WHERE t.isolation_state='active' AND t."id"::text=r->>'catalog_entry_id' AND ((false) OR (t."team_id" IS NULL AND (false OR t."organization_id" IS NULL) AND t.data_kind IN ('PLATFORM_DESCRIPTOR') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$'))))),false) $parents$;
 ALTER FUNCTION security.valid_mcp_catalog_organization_locks_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_mcp_catalog_organization_locks_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mcp_catalog_organization_locks_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('catalog_entry_id',x."catalog_entry_id",'id',x."id",'organization_id',x."organization_id") INTO current_row FROM public."mcp_catalog_organization_locks" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_mcp_catalog_organization_locks_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_mcp_catalog_organization_locks_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_mcp_catalog_organization_locks_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."mcp_catalog_organization_locks"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mcp_catalog_organization_locks_parents();
CREATE FUNCTION security.valid_mcp_server_health_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((r->>'catalog_entry_id' IS NULL OR EXISTS(SELECT 1 FROM public."mcp_catalog_entries" t WHERE t.isolation_state='active' AND t."id"::text=r->>'catalog_entry_id' AND ((r->>'data_kind' IN ('TEAM_CATALOG_HEALTH') AND t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_CATALOG_ENTRY')) OR (r->>'data_kind' IN ('PUBLIC_DESCRIPTOR_HEALTH') AND t."team_id" IS NULL AND (t."organization_id"::text=r->>'organization_id' OR t."organization_id" IS NULL) AND t.data_kind IN ('PLATFORM_DESCRIPTOR') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$'))))),false) $parents$;
 ALTER FUNCTION security.valid_mcp_server_health_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_mcp_server_health_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mcp_server_health_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('catalog_entry_id',x."catalog_entry_id",'data_kind',x."data_kind",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."mcp_server_health" x WHERE x."catalog_entry_id" IS NOT DISTINCT FROM NEW."catalog_entry_id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_mcp_server_health_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_mcp_server_health_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_mcp_server_health_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."mcp_server_health"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mcp_server_health_parents();
CREATE FUNCTION security.valid_mcp_server_instances_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((r->>'catalog_entry_id' IS NULL OR EXISTS(SELECT 1 FROM public."mcp_catalog_entries" t WHERE t.isolation_state='active' AND t."id"::text=r->>'catalog_entry_id' AND ((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_CATALOG_ENTRY')) OR (t."team_id" IS NULL AND (t."organization_id"::text=r->>'organization_id' OR t."organization_id" IS NULL) AND t.data_kind IN ('PLATFORM_DESCRIPTOR') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$'))))),false) $parents$;
 ALTER FUNCTION security.valid_mcp_server_instances_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_mcp_server_instances_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mcp_server_instances_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('catalog_entry_id',x."catalog_entry_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."mcp_server_instances" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_mcp_server_instances_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_mcp_server_instances_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_mcp_server_instances_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."mcp_server_instances"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mcp_server_instances_parents();
CREATE FUNCTION security.valid_mcp_server_credential_overrides_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_mcp_server_credential_overrides_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_mcp_server_credential_overrides_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mcp_server_credential_overrides_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."mcp_server_credential_overrides" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_mcp_server_credential_overrides_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_mcp_server_credential_overrides_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_mcp_server_credential_overrides_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."mcp_server_credential_overrides"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mcp_server_credential_overrides_parents();
CREATE FUNCTION security.valid_tool_grants_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((r->>'tool_id' IS NULL OR EXISTS(SELECT 1 FROM public."tool_registry_entries" t WHERE t.isolation_state='active' AND t."id"::text=r->>'tool_id' AND ((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_TOOL')) OR (t."team_id" IS NULL AND (t."organization_id"::text=r->>'organization_id' OR t."organization_id" IS NULL) AND t.data_kind IN ('PLATFORM_DESCRIPTOR') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$'))))),false) $parents$;
 ALTER FUNCTION security.valid_tool_grants_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_tool_grants_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_tool_grants_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'tool_id',x."tool_id") INTO current_row FROM public."tool_grants" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_tool_grants_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_tool_grants_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_tool_grants_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."tool_grants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_tool_grants_parents();
CREATE FUNCTION security.valid_temporary_context_sessions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))),false) $parents$;
 ALTER FUNCTION security.valid_temporary_context_sessions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_temporary_context_sessions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_temporary_context_sessions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id") INTO current_row FROM public."temporary_context_sessions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_temporary_context_sessions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_temporary_context_sessions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_temporary_context_sessions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."temporary_context_sessions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_temporary_context_sessions_parents();
CREATE FUNCTION security.valid_tasks_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'board_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."boards" p WHERE p."id"::text=r->>'board_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))) AND
 ((NOT (r->>'iteration_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."iterations" p WHERE p."id"::text=r->>'iteration_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))) AND
 ((NOT (r->>'type_id' IS NOT NULL AND r->>'board_id' IS NOT NULL) OR ((SELECT jsonb_build_object('board_id',p."board_id") FROM public."task_types" p WHERE p."id"::text=r->>'type_id' AND p.isolation_state='active')->>'board_id' IS NOT DISTINCT FROM r->>'board_id'))) AND
 ((NOT (r->>'type_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."task_types" p WHERE p."id"::text=r->>'type_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))) AND
 ((NOT (r->>'parent_task_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."tasks" p WHERE p."id"::text=r->>'parent_task_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))) AND
 ((NOT (r->>'parent_task_id' IS NOT NULL AND r->>'board_id' IS NOT NULL) OR ((SELECT jsonb_build_object('board_id',p."board_id") FROM public."tasks" p WHERE p."id"::text=r->>'parent_task_id' AND p.isolation_state='active')->>'board_id' IS NOT DISTINCT FROM r->>'board_id'))) AND
 ((NOT (r->>'run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 (r->>'parent_task_id' IS NULL OR NOT EXISTS(
   WITH RECURSIVE lineage(id,parent,path,cycle) AS (
    SELECT p.id,p."parent_task_id",ARRAY[p.id],p.id::text=r->>'id' FROM public."tasks" p
     WHERE p.id::text=r->>'parent_task_id' AND p.isolation_state='active'
    UNION ALL SELECT p.id,p."parent_task_id",l.path||p.id,p.id=ANY(l.path) OR p.id::text=r->>'id'
     FROM lineage l JOIN public."tasks" p ON p.id=l.parent AND p.isolation_state='active'
     WHERE NOT l.cycle AND cardinality(l.path)<=10000
   ) SELECT 1 FROM lineage WHERE cycle OR cardinality(path)>10000)),false) $parents$;
 ALTER FUNCTION security.valid_tasks_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_tasks_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_tasks_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'iteration_id',x."iteration_id",'organization_id',x."organization_id",'parent_task_id',x."parent_task_id",'project_id',x."project_id",'run_id',x."run_id",'team_id',x."team_id",'type_id',x."type_id") INTO current_row FROM public."tasks" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_tasks_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_tasks_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_tasks_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."tasks"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_tasks_parents();
CREATE FUNCTION security.valid_task_checklists_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_task_checklists_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_task_checklists_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_checklists_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."task_checklists" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_task_checklists_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_task_checklists_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_task_checklists_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."task_checklists"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_checklists_parents();
CREATE FUNCTION security.valid_tool_calls_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'parent_tool_call_id' IS NOT NULL AND r->>'run_id' IS NOT NULL) OR ((SELECT jsonb_build_object('run_id',p."run_id") FROM public."tool_calls" p WHERE p."id"::text=r->>'parent_tool_call_id' AND p.isolation_state='active')->>'run_id' IS NOT DISTINCT FROM r->>'run_id'))) AND
 ((NOT (r->>'parent_tool_call_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."tool_calls" p WHERE p."id"::text=r->>'parent_tool_call_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'executor_binding_id' IS NOT NULL AND r->>'run_id' IS NOT NULL) OR ((SELECT jsonb_build_object('run_id',p."run_id") FROM public."executor_bindings" p WHERE p."id"::text=r->>'executor_binding_id' AND p.isolation_state='active')->>'run_id' IS NOT DISTINCT FROM r->>'run_id'))),false) $parents$;
 ALTER FUNCTION security.valid_tool_calls_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_tool_calls_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_tool_calls_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'executor_binding_id',x."executor_binding_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_tool_call_id',x."parent_tool_call_id",'run_id',x."run_id",'team_id',x."team_id") INTO current_row FROM public."tool_calls" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_tool_calls_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_tool_calls_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_tool_calls_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."tool_calls"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_tool_calls_parents();
CREATE FUNCTION security.valid_executors_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'pairing_team_id' IS NOT NULL AND r->>'team_id' IS NOT NULL) OR (r->>'pairing_team_id' IS NOT DISTINCT FROM r->>'team_id'))),false) $parents$;
 ALTER FUNCTION security.valid_executors_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_executors_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executors_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'pairing_team_id',x."pairing_team_id",'team_id',x."team_id") INTO current_row FROM public."executors" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_executors_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_executors_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_executors_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."executors"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executors_parents();
CREATE FUNCTION security.valid_executor_host_sessions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_executor_host_sessions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_executor_host_sessions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_host_sessions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('executor_id',x."executor_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'session_id',x."session_id",'team_id',x."team_id") INTO current_row FROM public."executor_host_sessions" x WHERE x."executor_id" IS NOT DISTINCT FROM NEW."executor_id" AND x."session_id" IS NOT DISTINCT FROM NEW."session_id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_executor_host_sessions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_executor_host_sessions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_executor_host_sessions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."executor_host_sessions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_host_sessions_parents();
CREATE FUNCTION security.valid_executor_private_assignments_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'executor_id' IS NOT NULL AND r->>'user_id' IS NOT NULL) OR ((SELECT jsonb_build_object('pairing_owner_user_id',p."pairing_owner_user_id") FROM public."executors" p WHERE p."id"::text=r->>'executor_id' AND p.isolation_state='active')->>'pairing_owner_user_id' IS NOT DISTINCT FROM r->>'user_id'))) AND
 ((NOT (r->>'agent_id' IS NOT NULL AND r->>'user_id' IS NOT NULL) OR ((SELECT jsonb_build_object('owner_user_id',p."owner_user_id") FROM public."agents" p WHERE p."id"::text=r->>'agent_id' AND p.isolation_state='active')->>'owner_user_id' IS NOT DISTINCT FROM r->>'user_id'))),false) $parents$;
 ALTER FUNCTION security.valid_executor_private_assignments_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_executor_private_assignments_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_private_assignments_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'user_id',x."user_id") INTO current_row FROM public."executor_private_assignments" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_executor_private_assignments_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_executor_private_assignments_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_executor_private_assignments_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."executor_private_assignments"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_private_assignments_parents();
CREATE FUNCTION security.valid_executor_agent_operation_grants_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_executor_agent_operation_grants_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_executor_agent_operation_grants_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_agent_operation_grants_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."executor_agent_operation_grants" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_executor_agent_operation_grants_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_executor_agent_operation_grants_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_executor_agent_operation_grants_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."executor_agent_operation_grants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_agent_operation_grants_parents();
CREATE FUNCTION security.valid_executor_sessions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_executor_sessions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_executor_sessions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_sessions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."executor_sessions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_executor_sessions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_executor_sessions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_executor_sessions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."executor_sessions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_sessions_parents();
CREATE FUNCTION security.valid_executor_bindings_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'capability_revision_id' IS NOT NULL AND r->>'executor_id' IS NOT NULL) OR ((SELECT jsonb_build_object('executor_id',p."executor_id") FROM public."executor_capability_revisions" p WHERE p."id"::text=r->>'capability_revision_id' AND p.isolation_state='active')->>'executor_id' IS NOT DISTINCT FROM r->>'executor_id'))) AND
 ((NOT (r->>'session_id' IS NOT NULL AND r->>'executor_id' IS NOT NULL) OR ((SELECT jsonb_build_object('executor_id',p."executor_id") FROM public."executor_sessions" p WHERE p."id"::text=r->>'session_id' AND p.isolation_state='active')->>'executor_id' IS NOT DISTINCT FROM r->>'executor_id'))) AND
 ((NOT (r->>'session_id' IS NOT NULL AND r->>'run_id' IS NOT NULL) OR ((SELECT jsonb_build_object('run_id',p."run_id") FROM public."executor_sessions" p WHERE p."id"::text=r->>'session_id' AND p.isolation_state='active')->>'run_id' IS NOT DISTINCT FROM r->>'run_id'))) AND
 ((NOT (r->>'lease_id' IS NOT NULL AND r->>'executor_id' IS NOT NULL) OR ((SELECT jsonb_build_object('executor_id',p."executor_id") FROM public."executor_conversation_leases" p WHERE p."id"::text=r->>'lease_id' AND p.isolation_state='active')->>'executor_id' IS NOT DISTINCT FROM r->>'executor_id'))) AND
 ((NOT (r->>'lease_id' IS NOT NULL AND r->>'run_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."executor_conversation_leases" p WHERE p."id"::text=r->>'lease_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id'))) AND
 ((NOT (r->>'ticket_work_id' IS NOT NULL AND r->>'run_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."agent_ticket_work" p WHERE p."id"::text=r->>'ticket_work_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id'))) AND
 ((NOT (r->>'standing_policy_id' IS NOT NULL AND r->>'run_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."executor_standing_policies" p WHERE p."id"::text=r->>'standing_policy_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id'))),false) $parents$;
 ALTER FUNCTION security.valid_executor_bindings_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_executor_bindings_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_bindings_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('capability_revision_id',x."capability_revision_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'lease_id',x."lease_id",'organization_id',x."organization_id",'run_id',x."run_id",'session_id',x."session_id",'standing_policy_id',x."standing_policy_id",'team_id',x."team_id",'ticket_work_id',x."ticket_work_id") INTO current_row FROM public."executor_bindings" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_executor_bindings_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_executor_bindings_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_executor_bindings_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."executor_bindings"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_bindings_parents();
CREATE FUNCTION security.valid_executor_conversation_leases_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'launch_run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'launch_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'launch_run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'launch_run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'root_message_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'root_message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'root_message_id' IS NOT NULL) OR ((SELECT jsonb_build_object('root_message_id',p."root_message_id") FROM public."messages" p WHERE p."id"::text=r->>'root_message_id' AND p.isolation_state='active')->>'root_message_id' IS NOT DISTINCT FROM NULL::text))),false) $parents$;
 ALTER FUNCTION security.valid_executor_conversation_leases_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_executor_conversation_leases_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_conversation_leases_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'launch_run_id',x."launch_run_id",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'team_id',x."team_id",'thread_id',x."thread_id") INTO current_row FROM public."executor_conversation_leases" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_executor_conversation_leases_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_executor_conversation_leases_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_executor_conversation_leases_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."executor_conversation_leases"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_conversation_leases_parents();
CREATE FUNCTION security.valid_executor_availability_candidates_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'capability_revision_id' IS NOT NULL AND r->>'executor_id' IS NOT NULL) OR ((SELECT jsonb_build_object('executor_id',p."executor_id") FROM public."executor_capability_revisions" p WHERE p."id"::text=r->>'capability_revision_id' AND p.isolation_state='active')->>'executor_id' IS NOT DISTINCT FROM r->>'executor_id'))) AND
 ((NOT (r->>'run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))),false) $parents$;
 ALTER FUNCTION security.valid_executor_availability_candidates_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_executor_availability_candidates_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_availability_candidates_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'capability_revision_id',x."capability_revision_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id") INTO current_row FROM public."executor_availability_candidates" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_executor_availability_candidates_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_executor_availability_candidates_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_executor_availability_candidates_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."executor_availability_candidates"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_availability_candidates_parents();
CREATE FUNCTION security.valid_executor_standing_policies_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'trigger_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."agent_triggers" p WHERE p."id"::text=r->>'trigger_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))),false) $parents$;
 ALTER FUNCTION security.valid_executor_standing_policies_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_executor_standing_policies_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_standing_policies_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'trigger_id',x."trigger_id") INTO current_row FROM public."executor_standing_policies" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_executor_standing_policies_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_executor_standing_policies_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_executor_standing_policies_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."executor_standing_policies"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_standing_policies_parents();
CREATE FUNCTION security.valid_executor_commands_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'binding_id' IS NOT NULL AND r->>'tool_call_id' IS NOT NULL) OR ((SELECT jsonb_build_object('run_id',p."run_id") FROM public."executor_bindings" p WHERE p."id"::text=r->>'binding_id' AND p.isolation_state='active')->>'run_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('run_id',p."run_id") FROM public."tool_calls" p WHERE p."id"::text=r->>'tool_call_id' AND p.isolation_state='active')->>'run_id'))) AND
 ((NOT (r->>'tool_call_id' IS NOT NULL AND r->>'binding_id' IS NOT NULL) OR ((SELECT jsonb_build_object('executor_binding_id',p."executor_binding_id") FROM public."tool_calls" p WHERE p."id"::text=r->>'tool_call_id' AND p.isolation_state='active')->>'executor_binding_id' IS NOT DISTINCT FROM r->>'binding_id'))),false) $parents$;
 ALTER FUNCTION security.valid_executor_commands_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_executor_commands_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_commands_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('binding_id',x."binding_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'tool_call_id',x."tool_call_id") INTO current_row FROM public."executor_commands" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_executor_commands_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_executor_commands_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_executor_commands_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."executor_commands"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_commands_parents();
CREATE FUNCTION security.valid_executor_continuations_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'binding_id' IS NOT NULL AND r->>'executor_id' IS NOT NULL) OR ((SELECT jsonb_build_object('executor_id',p."executor_id") FROM public."executor_bindings" p WHERE p."id"::text=r->>'binding_id' AND p.isolation_state='active')->>'executor_id' IS NOT DISTINCT FROM r->>'executor_id'))),false) $parents$;
 ALTER FUNCTION security.valid_executor_continuations_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_executor_continuations_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_executor_continuations_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('binding_id',x."binding_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."executor_continuations" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_executor_continuations_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_executor_continuations_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_executor_continuations_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."executor_continuations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_executor_continuations_parents();
CREATE FUNCTION security.valid_approval_requests_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'channel_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."channels" p WHERE p."id"::text=r->>'channel_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))) AND
 ((NOT (r->>'task_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."tasks" p WHERE p."id"::text=r->>'task_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_approval_requests_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_approval_requests_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_approval_requests_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id") INTO current_row FROM public."approval_requests" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_approval_requests_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_approval_requests_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_approval_requests_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."approval_requests"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_approval_requests_parents();
CREATE FUNCTION security.valid_audit_logs_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_audit_logs_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_audit_logs_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_audit_logs_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."audit_logs" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_audit_logs_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_audit_logs_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_audit_logs_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."audit_logs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_audit_logs_parents();
CREATE FUNCTION security.valid_token_ledger_events_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'thread_id' IS NOT NULL AND r->>'channel_id' IS NOT NULL) OR ((SELECT jsonb_build_object('channel_id',p."channel_id") FROM public."threads" p WHERE p."id"::text=r->>'thread_id' AND p.isolation_state='active')->>'channel_id' IS NOT DISTINCT FROM r->>'channel_id'))) AND
 ((NOT (r->>'channel_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."channels" p WHERE p."id"::text=r->>'channel_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))) AND
 ((NOT (r->>'task_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."tasks" p WHERE p."id"::text=r->>'task_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))) AND
 ((NOT (r->>'local_inference_binding_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."agent_local_inference_bindings" p WHERE p."id"::text=r->>'local_inference_binding_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'local_inference_binding_id' IS NOT NULL AND r->>'local_inference_host_id' IS NOT NULL) OR ((SELECT jsonb_build_object('host_id',p."host_id") FROM public."agent_local_inference_bindings" p WHERE p."id"::text=r->>'local_inference_binding_id' AND p.isolation_state='active')->>'host_id' IS NOT DISTINCT FROM r->>'local_inference_host_id'))) AND
 ((NOT (r->>'model_id' IS NOT NULL AND r->>'provider_id' IS NOT NULL) OR ((SELECT jsonb_build_object('provider_id',p."provider_id") FROM public."inference_models" p WHERE p."id"::text=r->>'model_id' AND p.isolation_state='active')->>'provider_id' IS NOT DISTINCT FROM r->>'provider_id'))) AND
 ((r->>'provider_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_providers" t WHERE t.isolation_state='active' AND t."id"::text=r->>'provider_id' AND ((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROVIDER')) OR (t."team_id" IS NULL AND t."organization_id"::text=r->>'organization_id' AND t.data_kind IN ('ORG_PROVIDER_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$'))))) AND
 ((r->>'model_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_models" t WHERE t.isolation_state='active' AND t."id"::text=r->>'model_id' AND ((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_MODEL')) OR (t."team_id" IS NULL AND t."organization_id"::text=r->>'organization_id' AND t.data_kind IN ('ORG_MODEL_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$'))))),false) $parents$;
 ALTER FUNCTION security.valid_token_ledger_events_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_token_ledger_events_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_token_ledger_events_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'local_inference_binding_id',x."local_inference_binding_id",'local_inference_host_id',x."local_inference_host_id",'model_id',x."model_id",'organization_id',x."organization_id",'project_id',x."project_id",'provider_id',x."provider_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id") INTO current_row FROM public."token_ledger_events" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_token_ledger_events_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_token_ledger_events_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_token_ledger_events_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."token_ledger_events"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_token_ledger_events_parents();
CREATE FUNCTION security.valid_budget_alerts_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_budget_alerts_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_budget_alerts_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_budget_alerts_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."budget_alerts" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_budget_alerts_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_budget_alerts_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_budget_alerts_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."budget_alerts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_budget_alerts_parents();
CREATE FUNCTION security.valid_budget_reservations_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_budget_reservations_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_budget_reservations_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_budget_reservations_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."budget_reservations" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_budget_reservations_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_budget_reservations_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_budget_reservations_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."budget_reservations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_budget_reservations_parents();
CREATE FUNCTION security.valid_connector_usage_events_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'thread_id' IS NOT NULL AND r->>'channel_id' IS NOT NULL) OR ((SELECT jsonb_build_object('channel_id',p."channel_id") FROM public."threads" p WHERE p."id"::text=r->>'thread_id' AND p.isolation_state='active')->>'channel_id' IS NOT DISTINCT FROM r->>'channel_id'))) AND
 ((NOT (r->>'channel_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."channels" p WHERE p."id"::text=r->>'channel_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))) AND
 ((NOT (r->>'task_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."tasks" p WHERE p."id"::text=r->>'task_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_connector_usage_events_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_connector_usage_events_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_connector_usage_events_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id") INTO current_row FROM public."connector_usage_events" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_connector_usage_events_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_connector_usage_events_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_connector_usage_events_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."connector_usage_events"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_connector_usage_events_parents();
CREATE FUNCTION security.valid_storage_usage_events_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'attachment_id' IS NOT NULL AND r->>'uploader_id' IS NOT NULL) OR ((SELECT jsonb_build_object('uploader_id',p."uploader_id") FROM public."attachments" p WHERE p."id"::text=r->>'attachment_id' AND p.isolation_state='active')->>'uploader_id' IS NOT DISTINCT FROM r->>'uploader_id'))) AND
 ((NOT (r->>'space_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."knowledge_spaces" p WHERE p."id"::text=r->>'space_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_storage_usage_events_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_storage_usage_events_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_storage_usage_events_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('attachment_id',x."attachment_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'space_id',x."space_id",'team_id',x."team_id",'uploader_id',x."uploader_id") INTO current_row FROM public."storage_usage_events" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_storage_usage_events_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_storage_usage_events_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_storage_usage_events_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."storage_usage_events"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_storage_usage_events_parents();
CREATE FUNCTION security.valid_thoughts_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'thread_id' IS NOT NULL AND r->>'channel_id' IS NOT NULL) OR ((SELECT jsonb_build_object('channel_id',p."channel_id") FROM public."threads" p WHERE p."id"::text=r->>'thread_id' AND p.isolation_state='active')->>'channel_id' IS NOT DISTINCT FROM r->>'channel_id'))) AND
 ((NOT (r->>'channel_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."channels" p WHERE p."id"::text=r->>'channel_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_thoughts_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_thoughts_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_thoughts_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id",'thread_id',x."thread_id") INTO current_row FROM public."thoughts" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_thoughts_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_thoughts_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_thoughts_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."thoughts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_thoughts_parents();
CREATE FUNCTION security.valid_knowledge_spaces_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_knowledge_spaces_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_knowledge_spaces_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_spaces_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."knowledge_spaces" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_knowledge_spaces_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_knowledge_spaces_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_knowledge_spaces_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."knowledge_spaces"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_spaces_parents();
CREATE FUNCTION security.valid_knowledge_pages_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'parent_page_id' IS NOT NULL AND r->>'space_id' IS NOT NULL) OR ((SELECT jsonb_build_object('space_id',p."space_id") FROM public."knowledge_pages" p WHERE p."id"::text=r->>'parent_page_id' AND p.isolation_state='active')->>'space_id' IS NOT DISTINCT FROM r->>'space_id'))) AND
 ((NOT (r->>'parent_page_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."knowledge_pages" p WHERE p."id"::text=r->>'parent_page_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))) AND
 ((NOT (r->>'published_version_id' IS NOT NULL AND r->>'id' IS NOT NULL) OR ((SELECT jsonb_build_object('page_id',p."page_id") FROM public."knowledge_page_versions" p WHERE p."id"::text=r->>'published_version_id' AND p.isolation_state='active')->>'page_id' IS NOT DISTINCT FROM r->>'id'))) AND
 ((NOT (r->>'space_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."knowledge_spaces" p WHERE p."id"::text=r->>'space_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))) AND
 (r->>'parent_page_id' IS NULL OR NOT EXISTS(
   WITH RECURSIVE lineage(id,parent,path,cycle) AS (
    SELECT p.id,p."parent_page_id",ARRAY[p.id],p.id::text=r->>'id' FROM public."knowledge_pages" p
     WHERE p.id::text=r->>'parent_page_id' AND p.isolation_state='active'
    UNION ALL SELECT p.id,p."parent_page_id",l.path||p.id,p.id=ANY(l.path) OR p.id::text=r->>'id'
     FROM lineage l JOIN public."knowledge_pages" p ON p.id=l.parent AND p.isolation_state='active'
     WHERE NOT l.cycle AND cardinality(l.path)<=10000
   ) SELECT 1 FROM lineage WHERE cycle OR cardinality(path)>10000)),false) $parents$;
 ALTER FUNCTION security.valid_knowledge_pages_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_knowledge_pages_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_pages_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_page_id',x."parent_page_id",'project_id',x."project_id",'published_version_id',x."published_version_id",'space_id',x."space_id",'team_id',x."team_id") INTO current_row FROM public."knowledge_pages" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_knowledge_pages_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_knowledge_pages_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_knowledge_pages_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."knowledge_pages"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_pages_parents();
CREATE FUNCTION security.valid_spreadsheet_heads_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'snapshot_version_id' IS NOT NULL AND r->>'page_id' IS NOT NULL) OR ((SELECT jsonb_build_object('page_id',p."page_id") FROM public."knowledge_page_versions" p WHERE p."id"::text=r->>'snapshot_version_id' AND p.isolation_state='active')->>'page_id' IS NOT DISTINCT FROM r->>'page_id'))),false) $parents$;
 ALTER FUNCTION security.valid_spreadsheet_heads_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_spreadsheet_heads_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_spreadsheet_heads_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'snapshot_version_id',x."snapshot_version_id",'team_id',x."team_id") INTO current_row FROM public."spreadsheet_heads" x WHERE x."page_id" IS NOT DISTINCT FROM NEW."page_id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_spreadsheet_heads_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_spreadsheet_heads_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_spreadsheet_heads_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."spreadsheet_heads"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_spreadsheet_heads_parents();
CREATE FUNCTION security.valid_spreadsheet_op_batches_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_spreadsheet_op_batches_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_spreadsheet_op_batches_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_spreadsheet_op_batches_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."spreadsheet_op_batches" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_spreadsheet_op_batches_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_spreadsheet_op_batches_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_spreadsheet_op_batches_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."spreadsheet_op_batches"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_spreadsheet_op_batches_parents();
CREATE FUNCTION security.valid_knowledge_page_shares_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'page_id' IS NOT NULL AND r->>'space_id' IS NOT NULL) OR ((SELECT jsonb_build_object('space_id',p."space_id") FROM public."knowledge_pages" p WHERE p."id"::text=r->>'page_id' AND p.isolation_state='active')->>'space_id' IS NOT DISTINCT FROM r->>'space_id'))),false) $parents$;
 ALTER FUNCTION security.valid_knowledge_page_shares_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_knowledge_page_shares_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_page_shares_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'space_id',x."space_id",'team_id',x."team_id") INTO current_row FROM public."knowledge_page_shares" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_knowledge_page_shares_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_knowledge_page_shares_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_knowledge_page_shares_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."knowledge_page_shares"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_page_shares_parents();
CREATE FUNCTION security.valid_knowledge_page_versions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'attachment_id' IS NOT NULL AND r->>'page_id' IS NOT NULL) OR ((SELECT jsonb_build_object('knowledge_page_id',p."knowledge_page_id") FROM public."attachments" p WHERE p."id"::text=r->>'attachment_id' AND p.isolation_state='active')->>'knowledge_page_id' IS NOT DISTINCT FROM r->>'page_id'))),false) $parents$;
 ALTER FUNCTION security.valid_knowledge_page_versions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_knowledge_page_versions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_page_versions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('attachment_id',x."attachment_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'team_id',x."team_id") INTO current_row FROM public."knowledge_page_versions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_knowledge_page_versions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_knowledge_page_versions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_knowledge_page_versions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."knowledge_page_versions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_page_versions_parents();
CREATE FUNCTION security.valid_knowledge_document_evidence_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_knowledge_document_evidence_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_knowledge_document_evidence_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_document_evidence_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."knowledge_document_evidence" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_knowledge_document_evidence_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_knowledge_document_evidence_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_knowledge_document_evidence_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."knowledge_document_evidence"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_document_evidence_parents();
CREATE FUNCTION security.valid_agent_core_documents_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_agent_core_documents_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_core_documents_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_core_documents_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."agent_core_documents" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_core_documents_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_core_documents_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_core_documents_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_core_documents"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_core_documents_parents();
CREATE FUNCTION security.valid_personal_agent_core_overlays_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_personal_agent_core_overlays_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_personal_agent_core_overlays_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_personal_agent_core_overlays_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."personal_agent_core_overlays" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_personal_agent_core_overlays_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_personal_agent_core_overlays_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_personal_agent_core_overlays_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."personal_agent_core_overlays"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_personal_agent_core_overlays_parents();
CREATE FUNCTION security.valid_run_core_document_snapshots_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE((EXISTS(SELECT 1 FROM public.runs run JOIN public.knowledge_page_versions v ON v.id::text=r->>'version_id'
   WHERE run.id::text=r->>'run_id' AND run.organization_id::text=r->>'organization_id' AND run.team_id::text=r->>'team_id' AND run.isolation_state='active' AND v.organization_id::text=r->>'organization_id' AND v.team_id::text=r->>'team_id' AND v.isolation_state='active'
    AND (EXISTS(SELECT 1 FROM public.agent_core_documents c WHERE c.agent_id=run.agent_id
     AND c.page_id=v.page_id AND c.role::text=r->>'role' AND c.organization_id::text=r->>'organization_id' AND c.team_id::text=r->>'team_id' AND c.isolation_state='active' )
    OR EXISTS(SELECT 1 FROM public.personal_agent_core_overlays c WHERE c.agent_id=run.agent_id
     AND c.user_id=run.principal_user_id AND c.page_id=v.page_id AND c.role::text=r->>'role' AND c.organization_id::text=r->>'organization_id' AND c.team_id::text=r->>'team_id' AND c.isolation_state='active')))),false) $parents$;
 ALTER FUNCTION security.valid_run_core_document_snapshots_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_run_core_document_snapshots_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_run_core_document_snapshots_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'role',x."role",'run_id',x."run_id",'team_id',x."team_id",'version_id',x."version_id") INTO current_row FROM public."run_core_document_snapshots" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_run_core_document_snapshots_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_run_core_document_snapshots_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_run_core_document_snapshots_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."run_core_document_snapshots"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_run_core_document_snapshots_parents();
CREATE FUNCTION security.valid_knowledge_page_chunks_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'version_id' IS NOT NULL AND r->>'page_id' IS NOT NULL) OR ((SELECT jsonb_build_object('page_id',p."page_id") FROM public."knowledge_page_versions" p WHERE p."id"::text=r->>'version_id' AND p.isolation_state='active')->>'page_id' IS NOT DISTINCT FROM r->>'page_id'))) AND
 ((NOT (r->>'page_id' IS NOT NULL AND r->>'project_id' IS NOT NULL) OR ((SELECT jsonb_build_object('project_id',p."project_id") FROM public."knowledge_pages" p WHERE p."id"::text=r->>'page_id' AND p.isolation_state='active')->>'project_id' IS NOT DISTINCT FROM r->>'project_id'))),false) $parents$;
 ALTER FUNCTION security.valid_knowledge_page_chunks_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_knowledge_page_chunks_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_page_chunks_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'project_id',x."project_id",'team_id',x."team_id",'version_id',x."version_id") INTO current_row FROM public."knowledge_page_chunks" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_knowledge_page_chunks_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_knowledge_page_chunks_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_knowledge_page_chunks_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."knowledge_page_chunks"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_page_chunks_parents();
CREATE FUNCTION security.valid_knowledge_page_links_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_knowledge_page_links_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_knowledge_page_links_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_page_links_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."knowledge_page_links" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_knowledge_page_links_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_knowledge_page_links_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_knowledge_page_links_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."knowledge_page_links"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_page_links_parents();
CREATE FUNCTION security.valid_knowledge_page_annotations_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'parent_id' IS NOT NULL AND r->>'page_id' IS NOT NULL) OR ((SELECT jsonb_build_object('page_id',p."page_id") FROM public."knowledge_page_annotations" p WHERE p."id"::text=r->>'parent_id' AND p.isolation_state='active')->>'page_id' IS NOT DISTINCT FROM r->>'page_id'))) AND
 ((NOT (r->>'parent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('parent_id',p."parent_id") FROM public."knowledge_page_annotations" p WHERE p."id"::text=r->>'parent_id' AND p.isolation_state='active')->>'parent_id' IS NOT DISTINCT FROM NULL::text))) AND
 ((NOT (r->>'page_id' IS NOT NULL AND r->>'space_id' IS NOT NULL) OR ((SELECT jsonb_build_object('space_id',p."space_id") FROM public."knowledge_pages" p WHERE p."id"::text=r->>'page_id' AND p.isolation_state='active')->>'space_id' IS NOT DISTINCT FROM r->>'space_id'))) AND
 ((NOT (r->>'anchor_version_id' IS NOT NULL AND r->>'page_id' IS NOT NULL) OR ((SELECT jsonb_build_object('page_id',p."page_id") FROM public."knowledge_page_versions" p WHERE p."id"::text=r->>'anchor_version_id' AND p.isolation_state='active')->>'page_id' IS NOT DISTINCT FROM r->>'page_id'))),false) $parents$;
 ALTER FUNCTION security.valid_knowledge_page_annotations_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_knowledge_page_annotations_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_page_annotations_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('anchor_version_id',x."anchor_version_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'parent_id',x."parent_id",'space_id',x."space_id",'team_id',x."team_id") INTO current_row FROM public."knowledge_page_annotations" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_knowledge_page_annotations_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_knowledge_page_annotations_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_knowledge_page_annotations_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."knowledge_page_annotations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_page_annotations_parents();
CREATE FUNCTION security.valid_knowledge_page_annotation_reactions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_knowledge_page_annotation_reactions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_knowledge_page_annotation_reactions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_knowledge_page_annotation_reactions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."knowledge_page_annotation_reactions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_knowledge_page_annotation_reactions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_knowledge_page_annotation_reactions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_knowledge_page_annotation_reactions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."knowledge_page_annotation_reactions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_knowledge_page_annotation_reactions_parents();
CREATE FUNCTION security.valid_thought_links_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_thought_links_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_thought_links_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_thought_links_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."thought_links" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_thought_links_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_thought_links_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_thought_links_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."thought_links"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_thought_links_parents();
CREATE FUNCTION security.valid_thought_recalls_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_thought_recalls_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_thought_recalls_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_thought_recalls_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."thought_recalls" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_thought_recalls_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_thought_recalls_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_thought_recalls_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."thought_recalls"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_thought_recalls_parents();
CREATE FUNCTION security.valid_calls_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_calls_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_calls_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_calls_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."calls" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_calls_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_calls_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_calls_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."calls"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_calls_parents();
CREATE FUNCTION security.valid_secrets_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_secrets_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_secrets_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_secrets_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."secrets" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_secrets_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_secrets_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_secrets_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."secrets"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_secrets_parents();
CREATE FUNCTION security.valid_secret_grants_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_secret_grants_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_secret_grants_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_secret_grants_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."secret_grants" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_secret_grants_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_secret_grants_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_secret_grants_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."secret_grants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_secret_grants_parents();
CREATE FUNCTION security.valid_attachments_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'task_comment_id' IS NOT NULL AND r->>'task_id' IS NOT NULL) OR ((SELECT jsonb_build_object('task_id',p."task_id") FROM public."task_comments" p WHERE p."id"::text=r->>'task_comment_id' AND p.isolation_state='active')->>'task_id' IS NOT DISTINCT FROM r->>'task_id'))) AND
 ((NOT (r->>'email_message_id' IS NOT NULL AND r->>'message_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."email_conversations" p WHERE p."id"::text=(SELECT jsonb_build_object('conversation_id',p."conversation_id") FROM public."email_messages" p WHERE p."id"::text=r->>'email_message_id' AND p.isolation_state='active')->>'conversation_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'message_id' AND p.isolation_state='active')->>'thread_id'))),false) $parents$;
 ALTER FUNCTION security.valid_attachments_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_attachments_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_attachments_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('email_message_id',x."email_message_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'task_comment_id',x."task_comment_id",'task_id',x."task_id",'team_id',x."team_id") INTO current_row FROM public."attachments" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_attachments_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_attachments_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_attachments_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."attachments"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_attachments_parents();
CREATE FUNCTION security.valid_push_deliveries_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_push_deliveries_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_push_deliveries_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_push_deliveries_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."push_deliveries" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_push_deliveries_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_push_deliveries_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_push_deliveries_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."push_deliveries"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_push_deliveries_parents();
CREATE FUNCTION security.valid_comms_connections_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_comms_connections_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_connections_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_connections_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."comms_connections" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_connections_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_connections_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_connections_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_connections"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_connections_parents();
CREATE FUNCTION security.valid_gmail_draft_actions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'connection_id' IS NOT NULL AND r->>'owner_user_id' IS NOT NULL) OR ((SELECT jsonb_build_object('owner_user_id',p."owner_user_id") FROM public."comms_connections" p WHERE p."id"::text=r->>'connection_id' AND p.isolation_state='active')->>'owner_user_id' IS NOT DISTINCT FROM r->>'owner_user_id'))),false) $parents$;
 ALTER FUNCTION security.valid_gmail_draft_actions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_gmail_draft_actions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_gmail_draft_actions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('connection_id',x."connection_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'owner_user_id',x."owner_user_id",'team_id',x."team_id") INTO current_row FROM public."gmail_draft_actions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_gmail_draft_actions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_gmail_draft_actions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_gmail_draft_actions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."gmail_draft_actions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_gmail_draft_actions_parents();
CREATE FUNCTION security.valid_send_authorization_grants_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'connection_id' IS NOT NULL AND r->>'granted_by_user_id' IS NOT NULL) OR ((SELECT jsonb_build_object('owner_user_id',p."owner_user_id") FROM public."comms_connections" p WHERE p."id"::text=r->>'connection_id' AND p.isolation_state='active')->>'owner_user_id' IS NOT DISTINCT FROM r->>'granted_by_user_id'))),false) $parents$;
 ALTER FUNCTION security.valid_send_authorization_grants_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_send_authorization_grants_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_send_authorization_grants_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('connection_id',x."connection_id",'granted_by_user_id',x."granted_by_user_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."send_authorization_grants" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_send_authorization_grants_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_send_authorization_grants_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_send_authorization_grants_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."send_authorization_grants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_send_authorization_grants_parents();
CREATE FUNCTION security.valid_comms_sync_jobs_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'resource_id' IS NOT NULL AND r->>'connection_id' IS NOT NULL) OR ((SELECT jsonb_build_object('connection_id',p."connection_id") FROM public."comms_resources" p WHERE p."id"::text=r->>'resource_id' AND p.isolation_state='active')->>'connection_id' IS NOT DISTINCT FROM r->>'connection_id'))),false) $parents$;
 ALTER FUNCTION security.valid_comms_sync_jobs_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_sync_jobs_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_sync_jobs_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('connection_id',x."connection_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'resource_id',x."resource_id",'team_id',x."team_id") INTO current_row FROM public."comms_sync_jobs" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_sync_jobs_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_sync_jobs_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_sync_jobs_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_sync_jobs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_sync_jobs_parents();
CREATE FUNCTION security.valid_comms_events_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_comms_events_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_events_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_events_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."comms_events" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_events_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_events_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_events_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_events"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_events_parents();
CREATE FUNCTION security.valid_comms_subscriptions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'resource_id' IS NOT NULL AND r->>'connection_id' IS NOT NULL) OR ((SELECT jsonb_build_object('connection_id',p."connection_id") FROM public."comms_resources" p WHERE p."id"::text=r->>'resource_id' AND p.isolation_state='active')->>'connection_id' IS NOT DISTINCT FROM r->>'connection_id'))),false) $parents$;
 ALTER FUNCTION security.valid_comms_subscriptions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_subscriptions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_subscriptions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('connection_id',x."connection_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'resource_id',x."resource_id",'team_id',x."team_id") INTO current_row FROM public."comms_subscriptions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_subscriptions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_subscriptions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_subscriptions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_subscriptions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_subscriptions_parents();
CREATE FUNCTION security.valid_dashboards_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_dashboards_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_dashboards_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboards_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."dashboards" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_dashboards_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_dashboards_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_dashboards_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."dashboards"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboards_parents();
CREATE FUNCTION security.valid_dashboard_data_sources_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'latest_dataset_id' IS NOT NULL AND r->>'id' IS NOT NULL) OR ((SELECT jsonb_build_object('source_id',p."source_id") FROM public."dashboard_datasets" p WHERE p."id"::text=r->>'latest_dataset_id' AND p.isolation_state='active')->>'source_id' IS NOT DISTINCT FROM r->>'id'))),false) $parents$;
 ALTER FUNCTION security.valid_dashboard_data_sources_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_dashboard_data_sources_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboard_data_sources_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'latest_dataset_id',x."latest_dataset_id",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."dashboard_data_sources" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_dashboard_data_sources_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_dashboard_data_sources_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_dashboard_data_sources_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."dashboard_data_sources"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboard_data_sources_parents();
CREATE FUNCTION security.valid_dashboard_datasets_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_dashboard_datasets_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_dashboard_datasets_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboard_datasets_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."dashboard_datasets" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_dashboard_datasets_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_dashboard_datasets_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_dashboard_datasets_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."dashboard_datasets"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboard_datasets_parents();
CREATE FUNCTION security.valid_dashboard_source_materials_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_dashboard_source_materials_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_dashboard_source_materials_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboard_source_materials_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."dashboard_source_materials" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_dashboard_source_materials_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_dashboard_source_materials_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_dashboard_source_materials_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."dashboard_source_materials"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboard_source_materials_parents();
CREATE FUNCTION security.valid_dashboard_widgets_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_dashboard_widgets_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_dashboard_widgets_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboard_widgets_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."dashboard_widgets" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_dashboard_widgets_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_dashboard_widgets_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_dashboard_widgets_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."dashboard_widgets"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboard_widgets_parents();
CREATE FUNCTION security.valid_dashboard_widget_snapshots_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'widget_id' IS NOT NULL AND r->>'dashboard_id' IS NOT NULL) OR ((SELECT jsonb_build_object('dashboard_id',p."dashboard_id") FROM public."dashboard_widgets" p WHERE p."id"::text=r->>'widget_id' AND p.isolation_state='active')->>'dashboard_id' IS NOT DISTINCT FROM r->>'dashboard_id'))),false) $parents$;
 ALTER FUNCTION security.valid_dashboard_widget_snapshots_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_dashboard_widget_snapshots_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboard_widget_snapshots_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('dashboard_id',x."dashboard_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'widget_id',x."widget_id") INTO current_row FROM public."dashboard_widget_snapshots" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_dashboard_widget_snapshots_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_dashboard_widget_snapshots_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_dashboard_widget_snapshots_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."dashboard_widget_snapshots"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboard_widget_snapshots_parents();
CREATE FUNCTION security.valid_dashboard_versions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_dashboard_versions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_dashboard_versions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboard_versions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."dashboard_versions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_dashboard_versions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_dashboard_versions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_dashboard_versions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."dashboard_versions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboard_versions_parents();
CREATE FUNCTION security.valid_dashboard_deltas_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_dashboard_deltas_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_dashboard_deltas_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboard_deltas_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."dashboard_deltas" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_dashboard_deltas_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_dashboard_deltas_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_dashboard_deltas_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."dashboard_deltas"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboard_deltas_parents();
CREATE FUNCTION security.valid_dashboard_grants_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_dashboard_grants_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_dashboard_grants_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboard_grants_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."dashboard_grants" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_dashboard_grants_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_dashboard_grants_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_dashboard_grants_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."dashboard_grants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboard_grants_parents();
CREATE FUNCTION security.valid_dashboard_embed_placements_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_dashboard_embed_placements_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_dashboard_embed_placements_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_dashboard_embed_placements_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."dashboard_embed_placements" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_dashboard_embed_placements_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_dashboard_embed_placements_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_dashboard_embed_placements_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."dashboard_embed_placements"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_dashboard_embed_placements_parents();
CREATE FUNCTION security.valid_agent_mailboxes_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((r->>'domain_id' IS NULL OR EXISTS(SELECT 1 FROM public."email_domains" t WHERE t.isolation_state='active' AND t."id"::text=r->>'domain_id' AND ((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_MAIL_DOMAIN_CONFIG')) OR (t."team_id" IS NULL AND t."organization_id"::text=r->>'organization_id' AND t.data_kind IN ('ORG_DOMAIN_AUTHORITY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$'))))),false) $parents$;
 ALTER FUNCTION security.valid_agent_mailboxes_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_mailboxes_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_mailboxes_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('domain_id',x."domain_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."agent_mailboxes" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_mailboxes_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_mailboxes_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_mailboxes_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_mailboxes"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_mailboxes_parents();
CREATE FUNCTION security.valid_email_conversations_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'thread_id' IS NOT NULL AND r->>'mailbox_id' IS NOT NULL) OR ((SELECT jsonb_build_object('channel_id',p."channel_id") FROM public."threads" p WHERE p."id"::text=r->>'thread_id' AND p.isolation_state='active')->>'channel_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('channel_id',p."channel_id") FROM public."agent_mailboxes" p WHERE p."id"::text=r->>'mailbox_id' AND p.isolation_state='active')->>'channel_id'))),false) $parents$;
 ALTER FUNCTION security.valid_email_conversations_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_email_conversations_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_email_conversations_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'mailbox_id',x."mailbox_id",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id") INTO current_row FROM public."email_conversations" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_email_conversations_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_email_conversations_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_email_conversations_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."email_conversations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_email_conversations_parents();
CREATE FUNCTION security.valid_email_messages_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'conversation_id' IS NOT NULL AND r->>'mailbox_id' IS NOT NULL) OR ((SELECT jsonb_build_object('mailbox_id',p."mailbox_id") FROM public."email_conversations" p WHERE p."id"::text=r->>'conversation_id' AND p.isolation_state='active')->>'mailbox_id' IS NOT DISTINCT FROM r->>'mailbox_id'))) AND
 ((NOT (r->>'sent_by_run_id' IS NOT NULL AND r->>'conversation_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'sent_by_run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."email_conversations" p WHERE p."id"::text=r->>'conversation_id' AND p.isolation_state='active')->>'thread_id'))) AND
 ((NOT (r->>'sent_by_run_id' IS NOT NULL AND r->>'mailbox_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'sent_by_run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."agent_mailboxes" p WHERE p."id"::text=r->>'mailbox_id' AND p.isolation_state='active')->>'agent_id'))),false) $parents$;
 ALTER FUNCTION security.valid_email_messages_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_email_messages_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_email_messages_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('conversation_id',x."conversation_id",'id',x."id",'isolation_state',x."isolation_state",'mailbox_id',x."mailbox_id",'organization_id',x."organization_id",'sent_by_run_id',x."sent_by_run_id",'team_id',x."team_id") INTO current_row FROM public."email_messages" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_email_messages_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_email_messages_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_email_messages_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."email_messages"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_email_messages_parents();
CREATE FUNCTION security.valid_voice_device_credentials_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'installation_id' IS NOT NULL AND r->>'user_id' IS NOT NULL) OR ((SELECT jsonb_build_object('user_id',p."user_id") FROM public."voice_installations" p WHERE p."id"::text=r->>'installation_id')->>'user_id' IS NOT DISTINCT FROM r->>'user_id'))),false) $parents$;
 ALTER FUNCTION security.valid_voice_device_credentials_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_voice_device_credentials_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_voice_device_credentials_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'user_id',x."user_id") INTO current_row FROM public."voice_device_credentials" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_voice_device_credentials_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_voice_device_credentials_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_voice_device_credentials_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."voice_device_credentials"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_voice_device_credentials_parents();
CREATE FUNCTION security.valid_voice_sessions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'thread_id' IS NOT NULL AND r->>'channel_id' IS NOT NULL) OR ((SELECT jsonb_build_object('channel_id',p."channel_id") FROM public."threads" p WHERE p."id"::text=r->>'thread_id' AND p.isolation_state='active')->>'channel_id' IS NOT DISTINCT FROM r->>'channel_id'))) AND
 ((NOT (r->>'transcript_message_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."messages" p WHERE p."id"::text=r->>'transcript_message_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'installation_id' IS NOT NULL AND r->>'user_id' IS NOT NULL) OR ((SELECT jsonb_build_object('user_id',p."user_id") FROM public."voice_installations" p WHERE p."id"::text=r->>'installation_id')->>'user_id' IS NOT DISTINCT FROM r->>'user_id'))),false) $parents$;
 ALTER FUNCTION security.valid_voice_sessions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_voice_sessions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_voice_sessions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('channel_id',x."channel_id",'id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id",'transcript_message_id',x."transcript_message_id",'user_id',x."user_id") INTO current_row FROM public."voice_sessions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_voice_sessions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_voice_sessions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_voice_sessions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."voice_sessions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_voice_sessions_parents();
CREATE FUNCTION security.valid_model_subscriptions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_model_subscriptions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_model_subscriptions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_model_subscriptions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."model_subscriptions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_model_subscriptions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_model_subscriptions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_model_subscriptions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."model_subscriptions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_model_subscriptions_parents();
CREATE FUNCTION security.valid_scoped_settings_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_scoped_settings_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_scoped_settings_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_scoped_settings_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."scoped_settings" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_scoped_settings_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_scoped_settings_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_scoped_settings_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."scoped_settings"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_scoped_settings_parents();
CREATE FUNCTION security.valid_local_inference_hosts_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_local_inference_hosts_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_local_inference_hosts_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_local_inference_hosts_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."local_inference_hosts" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_local_inference_hosts_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_local_inference_hosts_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_local_inference_hosts_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."local_inference_hosts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_local_inference_hosts_parents();
CREATE FUNCTION security.valid_agent_local_inference_bindings_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_agent_local_inference_bindings_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_local_inference_bindings_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_local_inference_bindings_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."agent_local_inference_bindings" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_local_inference_bindings_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_local_inference_bindings_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_local_inference_bindings_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_local_inference_bindings"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_local_inference_bindings_parents();
CREATE FUNCTION security.valid_local_inference_challenges_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'binding_id' IS NOT NULL AND r->>'host_id' IS NOT NULL) OR ((SELECT jsonb_build_object('host_id',p."host_id") FROM public."agent_local_inference_bindings" p WHERE p."id"::text=r->>'binding_id' AND p.isolation_state='active')->>'host_id' IS NOT DISTINCT FROM r->>'host_id'))),false) $parents$;
 ALTER FUNCTION security.valid_local_inference_challenges_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_local_inference_challenges_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_local_inference_challenges_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('binding_id',x."binding_id",'host_id',x."host_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."local_inference_challenges" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_local_inference_challenges_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_local_inference_challenges_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_local_inference_challenges_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."local_inference_challenges"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_local_inference_challenges_parents();
CREATE FUNCTION security.valid_local_inference_attempts_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'binding_id' IS NOT NULL AND r->>'run_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."agent_local_inference_bindings" p WHERE p."id"::text=r->>'binding_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id'))) AND
 ((NOT (r->>'binding_id' IS NOT NULL AND r->>'host_id' IS NOT NULL) OR ((SELECT jsonb_build_object('host_id',p."host_id") FROM public."agent_local_inference_bindings" p WHERE p."id"::text=r->>'binding_id' AND p.isolation_state='active')->>'host_id' IS NOT DISTINCT FROM r->>'host_id'))) AND
 ((NOT (r->>'resource_admission_id' IS NOT NULL AND r->>'run_id' IS NOT NULL) OR ((SELECT jsonb_build_object('run_id',p."run_id") FROM public."inference_resource_admissions" p WHERE p."id"::text=r->>'resource_admission_id' AND p.isolation_state='active')->>'run_id' IS NOT DISTINCT FROM r->>'run_id'))) AND
 ((NOT (r->>'resource_admission_id' IS NOT NULL AND r->>'id' IS NOT NULL) OR ((SELECT jsonb_build_object('attempt_id',p."attempt_id") FROM public."inference_resource_admissions" p WHERE p."id"::text=r->>'resource_admission_id' AND p.isolation_state='active')->>'attempt_id' IS NOT DISTINCT FROM r->>'id'))) AND
 ((NOT (r->>'resource_admission_id' IS NOT NULL AND r->>'host_id' IS NOT NULL) OR ((SELECT jsonb_build_object('resource_id',p."resource_id") FROM public."inference_resource_admissions" p WHERE p."id"::text=r->>'resource_admission_id' AND p.isolation_state='active')->>'resource_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('inference_resource_id',p."inference_resource_id") FROM public."local_inference_hosts" p WHERE p."id"::text=r->>'host_id' AND p.isolation_state='active')->>'inference_resource_id'))),false) $parents$;
 ALTER FUNCTION security.valid_local_inference_attempts_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_local_inference_attempts_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_local_inference_attempts_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('binding_id',x."binding_id",'host_id',x."host_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'resource_admission_id',x."resource_admission_id",'run_id',x."run_id",'team_id',x."team_id") INTO current_row FROM public."local_inference_attempts" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_local_inference_attempts_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_local_inference_attempts_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_local_inference_attempts_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."local_inference_attempts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_local_inference_attempts_parents();
CREATE FUNCTION security.valid_local_inference_frames_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_local_inference_frames_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_local_inference_frames_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_local_inference_frames_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."local_inference_frames" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_local_inference_frames_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_local_inference_frames_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_local_inference_frames_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."local_inference_frames"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_local_inference_frames_parents();
CREATE FUNCTION security.valid_cloud_browser_connections_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_cloud_browser_connections_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_cloud_browser_connections_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_cloud_browser_connections_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."cloud_browser_connections" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_cloud_browser_connections_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_cloud_browser_connections_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_cloud_browser_connections_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."cloud_browser_connections"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_cloud_browser_connections_parents();
CREATE FUNCTION security.valid_cloud_browser_sessions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'agent_browser_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."agent_browsers" p WHERE p."id"::text=r->>'agent_browser_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'agent_browser_id' IS NOT NULL AND r->>'connection_id' IS NOT NULL) OR ((SELECT jsonb_build_object('connection_id',p."connection_id") FROM public."agent_browsers" p WHERE p."id"::text=r->>'agent_browser_id' AND p.isolation_state='active')->>'connection_id' IS NOT DISTINCT FROM r->>'connection_id'))),false) $parents$;
 ALTER FUNCTION security.valid_cloud_browser_sessions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_cloud_browser_sessions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_cloud_browser_sessions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_browser_id',x."agent_browser_id",'agent_id',x."agent_id",'connection_id',x."connection_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id") INTO current_row FROM public."cloud_browser_sessions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_cloud_browser_sessions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_cloud_browser_sessions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_cloud_browser_sessions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."cloud_browser_sessions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_cloud_browser_sessions_parents();
CREATE FUNCTION security.valid_browser_personal_access_grants_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'run_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p."agent_id"::text=r->>'agent_id' AND p."thread_id"::text=r->>'thread_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'run_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p."agent_id"::text=r->>'agent_id' AND p."thread_id"::text=r->>'thread_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))) AND
 ((NOT (r->>'session_id' IS NOT NULL AND r->>'run_id' IS NOT NULL) OR ((SELECT jsonb_build_object('run_id',p."run_id") FROM public."cloud_browser_sessions" p WHERE p."id"::text=r->>'session_id' AND p.isolation_state='active')->>'run_id' IS NOT DISTINCT FROM r->>'run_id'))) AND
 ((NOT (r->>'session_id' IS NOT NULL AND r->>'agent_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."cloud_browser_sessions" p WHERE p."id"::text=r->>'session_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM r->>'agent_id'))) AND
 ((NOT (r->>'session_id' IS NOT NULL AND r->>'thread_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."cloud_browser_sessions" p WHERE p."id"::text=r->>'session_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM r->>'thread_id'))),false) $parents$;
 ALTER FUNCTION security.valid_browser_personal_access_grants_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_browser_personal_access_grants_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_browser_personal_access_grants_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'session_id',x."session_id",'team_id',x."team_id",'thread_id',x."thread_id") INTO current_row FROM public."browser_personal_access_grants" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_browser_personal_access_grants_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_browser_personal_access_grants_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_browser_personal_access_grants_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."browser_personal_access_grants"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_browser_personal_access_grants_parents();
CREATE FUNCTION security.valid_browser_cookie_imports_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_browser_cookie_imports_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_browser_cookie_imports_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_browser_cookie_imports_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."browser_cookie_imports" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_browser_cookie_imports_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_browser_cookie_imports_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_browser_cookie_imports_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."browser_cookie_imports"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_browser_cookie_imports_parents();
CREATE FUNCTION security.valid_agent_browsers_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_agent_browsers_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_browsers_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_browsers_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."agent_browsers" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_browsers_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_browsers_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_browsers_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_browsers"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_browsers_parents();
CREATE FUNCTION security.valid_agent_browser_tabs_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_agent_browser_tabs_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_browser_tabs_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_browser_tabs_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."agent_browser_tabs" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_browser_tabs_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_browser_tabs_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_browser_tabs_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_browser_tabs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_browser_tabs_parents();
CREATE FUNCTION security.valid_agent_browser_logins_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_agent_browser_logins_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_browser_logins_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_browser_logins_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."agent_browser_logins" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_browser_logins_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_browser_logins_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_browser_logins_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_browser_logins"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_browser_logins_parents();
CREATE FUNCTION security.valid_mailbox_connections_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_mailbox_connections_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_mailbox_connections_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mailbox_connections_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."mailbox_connections" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_mailbox_connections_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_mailbox_connections_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_mailbox_connections_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."mailbox_connections"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mailbox_connections_parents();
CREATE FUNCTION security.valid_mailbox_send_actions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'connection_id' IS NOT NULL AND r->>'owner_user_id' IS NOT NULL) OR ((SELECT jsonb_build_object('owner_user_id',p."owner_user_id") FROM public."mailbox_connections" p WHERE p."id"::text=r->>'connection_id' AND p.isolation_state='active')->>'owner_user_id' IS NOT DISTINCT FROM r->>'owner_user_id'))),false) $parents$;
 ALTER FUNCTION security.valid_mailbox_send_actions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_mailbox_send_actions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mailbox_send_actions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('connection_id',x."connection_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'owner_user_id',x."owner_user_id",'team_id',x."team_id") INTO current_row FROM public."mailbox_send_actions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_mailbox_send_actions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_mailbox_send_actions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_mailbox_send_actions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."mailbox_send_actions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mailbox_send_actions_parents();
CREATE FUNCTION security.valid_mailbox_connection_agent_access_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_mailbox_connection_agent_access_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_mailbox_connection_agent_access_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_mailbox_connection_agent_access_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."mailbox_connection_agent_access" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_mailbox_connection_agent_access_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_mailbox_connection_agent_access_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_mailbox_connection_agent_access_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."mailbox_connection_agent_access"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_mailbox_connection_agent_access_parents();
CREATE FUNCTION security.valid_automatic_membership_rules_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_automatic_membership_rules_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_automatic_membership_rules_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_automatic_membership_rules_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."automatic_membership_rules" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_automatic_membership_rules_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_automatic_membership_rules_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_automatic_membership_rules_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."automatic_membership_rules"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_automatic_membership_rules_parents();
CREATE FUNCTION security.valid_automatic_membership_reconciliations_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_automatic_membership_reconciliations_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_automatic_membership_reconciliations_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_automatic_membership_reconciliations_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id") INTO current_row FROM public."automatic_membership_reconciliations" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_automatic_membership_reconciliations_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_automatic_membership_reconciliations_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_automatic_membership_reconciliations_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."automatic_membership_reconciliations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_automatic_membership_reconciliations_parents();
CREATE FUNCTION security.valid_agent_authorization_requests_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_agent_authorization_requests_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_authorization_requests_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_authorization_requests_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."agent_authorization_requests" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_authorization_requests_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_authorization_requests_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_authorization_requests_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_authorization_requests"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_authorization_requests_parents();
CREATE FUNCTION security.valid_agent_access_credentials_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_agent_access_credentials_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_access_credentials_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_access_credentials_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."agent_access_credentials" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_access_credentials_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_access_credentials_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_access_credentials_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_access_credentials"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_access_credentials_parents();
CREATE FUNCTION security.valid_local_inference_resources_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_local_inference_resources_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_local_inference_resources_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_local_inference_resources_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."local_inference_resources" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_local_inference_resources_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_local_inference_resources_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_local_inference_resources_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."local_inference_resources"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_local_inference_resources_parents();
CREATE FUNCTION security.valid_inference_resource_admissions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_inference_resource_admissions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_inference_resource_admissions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_inference_resource_admissions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."inference_resource_admissions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_inference_resource_admissions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_inference_resource_admissions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_inference_resource_admissions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."inference_resource_admissions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_inference_resource_admissions_parents();
CREATE FUNCTION security.valid_task_sets_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE((EXISTS(SELECT 1 FROM public.threads t WHERE t.id::text=r->>'execution_thread_id'
   AND t.organization_id::text=r->>'organization_id' AND t.team_id::text=r->>'team_id' AND t.isolation_state='active' AND (t.agent_id::text=r->>'execution_agent_id'
   OR (t.agent_id IS NULL AND EXISTS(SELECT 1 FROM public.agent_bindings b
    WHERE b.channel_id=t.channel_id AND b.agent_id::text=r->>'execution_agent_id' AND b.organization_id::text=r->>'organization_id' AND b.team_id::text=r->>'team_id' AND b.isolation_state='active'))))) AND
 ((NOT (r->>'current_item_id' IS NOT NULL AND r->>'id' IS NOT NULL) OR ((SELECT jsonb_build_object('task_set_id',p."task_set_id") FROM public."task_set_items" p WHERE p."id"::text=r->>'current_item_id' AND p.isolation_state='active')->>'task_set_id' IS NOT DISTINCT FROM r->>'id'))),false) $parents$;
 ALTER FUNCTION security.valid_task_sets_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_task_sets_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_sets_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('current_item_id',x."current_item_id",'execution_agent_id',x."execution_agent_id",'execution_thread_id',x."execution_thread_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."task_sets" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_task_sets_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_task_sets_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_task_sets_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."task_sets"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_sets_parents();
CREATE FUNCTION security.valid_task_set_items_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'current_attempt_id' IS NOT NULL AND r->>'id' IS NOT NULL) OR ((SELECT jsonb_build_object('item_id',p."item_id") FROM public."task_set_attempts" p WHERE p."id"::text=r->>'current_attempt_id' AND p.isolation_state='active')->>'item_id' IS NOT DISTINCT FROM r->>'id'))),false) $parents$;
 ALTER FUNCTION security.valid_task_set_items_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_task_set_items_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_set_items_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('current_attempt_id',x."current_attempt_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."task_set_items" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_task_set_items_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_task_set_items_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_task_set_items_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."task_set_items"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_set_items_parents();
CREATE FUNCTION security.valid_task_set_attempts_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'run_id' IS NOT NULL AND r->>'item_id' IS NOT NULL) OR ((SELECT jsonb_build_object('agent_id',p."agent_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'agent_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('execution_agent_id',p."execution_agent_id") FROM public."task_sets" p WHERE p."id"::text=(SELECT jsonb_build_object('task_set_id',p."task_set_id") FROM public."task_set_items" p WHERE p."id"::text=r->>'item_id' AND p.isolation_state='active')->>'task_set_id' AND p.isolation_state='active')->>'execution_agent_id'))) AND
 ((NOT (r->>'run_id' IS NOT NULL AND r->>'item_id' IS NOT NULL) OR ((SELECT jsonb_build_object('thread_id',p."thread_id") FROM public."runs" p WHERE p."id"::text=r->>'run_id' AND p.isolation_state='active')->>'thread_id' IS NOT DISTINCT FROM (SELECT jsonb_build_object('execution_thread_id',p."execution_thread_id") FROM public."task_sets" p WHERE p."id"::text=(SELECT jsonb_build_object('task_set_id',p."task_set_id") FROM public."task_set_items" p WHERE p."id"::text=r->>'item_id' AND p.isolation_state='active')->>'task_set_id' AND p.isolation_state='active')->>'execution_thread_id'))),false) $parents$;
 ALTER FUNCTION security.valid_task_set_attempts_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_task_set_attempts_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_set_attempts_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'item_id',x."item_id",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id") INTO current_row FROM public."task_set_attempts" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_task_set_attempts_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_task_set_attempts_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_task_set_attempts_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."task_set_attempts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_set_attempts_parents();
CREATE FUNCTION security.valid_task_set_item_revisions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_task_set_item_revisions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_task_set_item_revisions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_set_item_revisions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."task_set_item_revisions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_task_set_item_revisions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_task_set_item_revisions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_task_set_item_revisions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."task_set_item_revisions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_set_item_revisions_parents();
CREATE FUNCTION security.valid_task_set_steps_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_task_set_steps_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_task_set_steps_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_task_set_steps_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."task_set_steps" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_task_set_steps_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_task_set_steps_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_task_set_steps_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."task_set_steps"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_task_set_steps_parents();
CREATE FUNCTION security.valid_agent_conversation_suggestions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE((EXISTS(SELECT 1 FROM public.channels c JOIN public.agent_bindings b ON b.channel_id=c.id
   WHERE c.type='dm' AND c.visibility='private' AND c.organization_id::text=r->>'organization_id' AND c.team_id::text=r->>'team_id' AND c.isolation_state='active' AND b.organization_id::text=r->>'organization_id' AND b.team_id::text=r->>'team_id' AND b.isolation_state='active'
   AND b.agent_id::text=r->>'agent_id' AND (b.principal_user_id IS NULL OR b.principal_user_id::text=r->>'user_id')
   AND EXISTS(SELECT 1 FROM public.channel_members m WHERE m.channel_id=c.id AND m.user_id::text=r->>'user_id' AND m.organization_id::text=r->>'organization_id' AND m.team_id::text=r->>'team_id' AND m.isolation_state='active' )
   AND NOT EXISTS(SELECT 1 FROM public.channel_members m WHERE m.channel_id=c.id AND m.isolation_state='active'
    AND m.user_id::text IS DISTINCT FROM r->>'user_id')
   AND NOT EXISTS(SELECT 1 FROM public.agent_bindings other WHERE other.channel_id=c.id AND other.isolation_state='active'
    AND other.agent_id::text IS DISTINCT FROM r->>'agent_id'))),false) $parents$;
 ALTER FUNCTION security.valid_agent_conversation_suggestions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_conversation_suggestions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_conversation_suggestions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('agent_id',x."agent_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'user_id',x."user_id") INTO current_row FROM public."agent_conversation_suggestions" x WHERE x."organization_id" IS NOT DISTINCT FROM NEW."organization_id" AND x."user_id" IS NOT DISTINCT FROM NEW."user_id" AND x."agent_id" IS NOT DISTINCT FROM NEW."agent_id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_conversation_suggestions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_conversation_suggestions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_conversation_suggestions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_conversation_suggestions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_conversation_suggestions_parents();
CREATE FUNCTION security.valid_comms_endpoints_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_comms_endpoints_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_endpoints_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_endpoints_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."comms_endpoints" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_endpoints_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_endpoints_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_endpoints_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_endpoints"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_endpoints_parents();
CREATE FUNCTION security.valid_comms_streams_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_comms_streams_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_streams_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_streams_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."comms_streams" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_streams_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_streams_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_streams_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_streams"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_streams_parents();
CREATE FUNCTION security.valid_comms_conversations_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_comms_conversations_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_conversations_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_conversations_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."comms_conversations" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_conversations_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_conversations_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_conversations_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_conversations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_conversations_parents();
CREATE FUNCTION security.valid_comms_conversation_streams_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_comms_conversation_streams_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_conversation_streams_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_conversation_streams_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('conversation_id',x."conversation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'stream_id',x."stream_id",'team_id',x."team_id") INTO current_row FROM public."comms_conversation_streams" x WHERE x."conversation_id" IS NOT DISTINCT FROM NEW."conversation_id" AND x."stream_id" IS NOT DISTINCT FROM NEW."stream_id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_conversation_streams_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_conversation_streams_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_conversation_streams_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_conversation_streams"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_conversation_streams_parents();
CREATE FUNCTION security.valid_comms_messages_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE((EXISTS(SELECT 1 FROM public.comms_conversation_streams l
   WHERE l.conversation_id::text=r->>'conversation_id' AND l.stream_id::text=r->>'stream_id' AND l.organization_id::text=r->>'organization_id' AND l.team_id::text=r->>'team_id' AND l.isolation_state='active')) AND
 ((NOT (r->>'reply_to_message_id' IS NOT NULL AND r->>'conversation_id' IS NOT NULL) OR ((SELECT jsonb_build_object('conversation_id',p."conversation_id") FROM public."comms_messages" p WHERE p."id"::text=r->>'reply_to_message_id' AND p.isolation_state='active')->>'conversation_id' IS NOT DISTINCT FROM r->>'conversation_id'))) AND
 ((NOT (r->>'reply_to_message_id' IS NOT NULL AND r->>'stream_id' IS NOT NULL) OR ((SELECT jsonb_build_object('stream_id',p."stream_id") FROM public."comms_messages" p WHERE p."id"::text=r->>'reply_to_message_id' AND p.isolation_state='active')->>'stream_id' IS NOT DISTINCT FROM r->>'stream_id'))),false) $parents$;
 ALTER FUNCTION security.valid_comms_messages_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_messages_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_messages_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('conversation_id',x."conversation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'reply_to_message_id',x."reply_to_message_id",'stream_id',x."stream_id",'team_id',x."team_id") INTO current_row FROM public."comms_messages" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_messages_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_messages_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_messages_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_messages"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_messages_parents();
CREATE FUNCTION security.valid_comms_activities_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'message_id' IS NOT NULL AND r->>'conversation_id' IS NOT NULL) OR ((SELECT jsonb_build_object('conversation_id',p."conversation_id") FROM public."comms_messages" p WHERE p."id"::text=r->>'message_id' AND p.isolation_state='active')->>'conversation_id' IS NOT DISTINCT FROM r->>'conversation_id'))),false) $parents$;
 ALTER FUNCTION security.valid_comms_activities_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_activities_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_activities_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('conversation_id',x."conversation_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."comms_activities" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_activities_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_activities_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_activities_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_activities"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_activities_parents();
CREATE FUNCTION security.valid_comms_meta_page_connections_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_comms_meta_page_connections_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_meta_page_connections_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_meta_page_connections_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."comms_meta_page_connections" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_meta_page_connections_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_meta_page_connections_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_meta_page_connections_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_meta_page_connections"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_meta_page_connections_parents();
CREATE FUNCTION security.valid_comms_meta_comments_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(((NOT (r->>'endpoint_id' IS NOT NULL AND r->>'connection_id' IS NOT NULL) OR ((SELECT jsonb_build_object('meta_page_connection_id',p."meta_page_connection_id") FROM public."comms_endpoints" p WHERE p."id"::text=r->>'endpoint_id' AND p.isolation_state='active')->>'meta_page_connection_id' IS NOT DISTINCT FROM r->>'connection_id'))),false) $parents$;
 ALTER FUNCTION security.valid_comms_meta_comments_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_meta_comments_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_meta_comments_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('connection_id',x."connection_id",'endpoint_id',x."endpoint_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."comms_meta_comments" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_meta_comments_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_meta_comments_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_meta_comments_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_meta_comments"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_meta_comments_parents();
CREATE FUNCTION security.valid_comms_meta_connect_sessions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_comms_meta_connect_sessions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_meta_connect_sessions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_meta_connect_sessions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."comms_meta_connect_sessions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_meta_connect_sessions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_meta_connect_sessions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_meta_connect_sessions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_meta_connect_sessions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_meta_connect_sessions_parents();
CREATE FUNCTION security.valid_comms_endpoint_agent_access_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_comms_endpoint_agent_access_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_endpoint_agent_access_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_endpoint_agent_access_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."comms_endpoint_agent_access" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_endpoint_agent_access_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_endpoint_agent_access_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_endpoint_agent_access_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_endpoint_agent_access"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_endpoint_agent_access_parents();
CREATE FUNCTION security.valid_comms_crm_authorities_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_comms_crm_authorities_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_crm_authorities_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_crm_authorities_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."comms_crm_authorities" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_crm_authorities_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_crm_authorities_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_crm_authorities_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_crm_authorities"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_crm_authorities_parents();
CREATE FUNCTION security.valid_comms_contacts_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE((r->>'merged_into_id' IS NULL OR NOT EXISTS(
   WITH RECURSIVE lineage(id,parent,path,cycle) AS (
    SELECT p.id,p."merged_into_id",ARRAY[p.id],p.id::text=r->>'id' FROM public."comms_contacts" p
     WHERE p.id::text=r->>'merged_into_id' AND p.isolation_state='active'
    UNION ALL SELECT p.id,p."merged_into_id",l.path||p.id,p.id=ANY(l.path) OR p.id::text=r->>'id'
     FROM lineage l JOIN public."comms_contacts" p ON p.id=l.parent AND p.isolation_state='active'
     WHERE NOT l.cycle AND cardinality(l.path)<=10000
   ) SELECT 1 FROM lineage WHERE cycle OR cardinality(path)>10000)),false) $parents$;
 ALTER FUNCTION security.valid_comms_contacts_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_contacts_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_contacts_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'merged_into_id',x."merged_into_id",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."comms_contacts" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_contacts_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_contacts_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_contacts_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_contacts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_contacts_parents();
CREATE FUNCTION security.valid_comms_contact_identities_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_comms_contact_identities_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_contact_identities_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_contact_identities_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."comms_contact_identities" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_contact_identities_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_contact_identities_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_contact_identities_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_contact_identities"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_contact_identities_parents();
CREATE FUNCTION security.valid_comms_contact_record_links_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_comms_contact_record_links_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_contact_record_links_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_contact_record_links_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."comms_contact_record_links" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_contact_record_links_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_contact_record_links_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_contact_record_links_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_contact_record_links"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_contact_record_links_parents();
CREATE FUNCTION security.valid_comms_contact_suggestions_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_comms_contact_suggestions_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_contact_suggestions_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_contact_suggestions_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."comms_contact_suggestions" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_contact_suggestions_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_contact_suggestions_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_contact_suggestions_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_contact_suggestions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_contact_suggestions_parents();
CREATE FUNCTION security.valid_comms_contact_judgements_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_comms_contact_judgements_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_contact_judgements_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_contact_judgements_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."comms_contact_judgements" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_contact_judgements_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_contact_judgements_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_contact_judgements_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_contact_judgements"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_contact_judgements_parents();
CREATE FUNCTION security.valid_comms_contact_merges_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_comms_contact_merges_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_comms_contact_merges_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_comms_contact_merges_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."comms_contact_merges" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_comms_contact_merges_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_comms_contact_merges_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_comms_contact_merges_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."comms_contact_merges"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_comms_contact_merges_parents();
CREATE FUNCTION security.valid_agent_trigger_deliveries_parents(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $parents$ SELECT COALESCE(true,false) $parents$;
 ALTER FUNCTION security.valid_agent_trigger_deliveries_parents(jsonb) OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.valid_agent_trigger_deliveries_parents(jsonb) FROM PUBLIC;
CREATE FUNCTION security.enforce_agent_trigger_deliveries_parents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $guard$
 DECLARE current_row jsonb;
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  SELECT jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id") INTO current_row FROM public."agent_trigger_deliveries" x WHERE x."id" IS NOT DISTINCT FROM NEW."id";
  IF current_row IS NULL OR current_row->>'isolation_state' IS DISTINCT FROM 'active' THEN RETURN NEW; END IF;
  IF NOT security.valid_agent_trigger_deliveries_parents(current_row) THEN
   RAISE EXCEPTION 'Scoped parent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $guard$;
 ALTER FUNCTION security.enforce_agent_trigger_deliveries_parents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.enforce_agent_trigger_deliveries_parents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_110_parents AFTER INSERT OR UPDATE ON public."agent_trigger_deliveries"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.enforce_agent_trigger_deliveries_parents();
CREATE FUNCTION security.recheck_agents_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."agents" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_agent_id',x."parent_agent_id",'routing_profile_id',x."routing_profile_id",'team_id',x."team_id")->>'parent_agent_id')=NEW.id::text
    AND NOT security.valid_agents_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_agent_id',x."parent_agent_id",'routing_profile_id',x."routing_profile_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."executor_private_assignments" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'user_id',x."user_id")->>'agent_id')=NEW.id::text
    AND NOT security.valid_executor_private_assignments_parents(jsonb_build_object('agent_id',x."agent_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'user_id',x."user_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_agents_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_agents_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."agents"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_agents_parent_dependents();
CREATE FUNCTION security.recheck_agent_browsers_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."cloud_browser_sessions" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_browser_id',x."agent_browser_id",'agent_id',x."agent_id",'connection_id',x."connection_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'agent_browser_id')=NEW.id::text
    AND NOT security.valid_cloud_browser_sessions_parents(jsonb_build_object('agent_browser_id',x."agent_browser_id",'agent_id',x."agent_id",'connection_id',x."connection_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_agent_browsers_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_agent_browsers_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."agent_browsers"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_agent_browsers_parent_dependents();
CREATE FUNCTION security.recheck_agent_cards_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."outcome_job_setup_revisions" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('approval_card_id',x."approval_card_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_job_id',x."outcome_job_id",'proposed_by_agent_id',x."proposed_by_agent_id",'proposed_by_run_id',x."proposed_by_run_id",'team_id',x."team_id")->>'approval_card_id')=NEW.id::text
    AND NOT security.valid_outcome_job_setup_revisions_parents(jsonb_build_object('approval_card_id',x."approval_card_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_job_id',x."outcome_job_id",'proposed_by_agent_id',x."proposed_by_agent_id",'proposed_by_run_id',x."proposed_by_run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_agent_cards_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_agent_cards_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."agent_cards"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_agent_cards_parent_dependents();
CREATE FUNCTION security.recheck_agent_delegations_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."outcome_job_access_blocks" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'delegation_id',x."delegation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_job_id',x."outcome_job_id",'run_id',x."run_id",'team_id',x."team_id")->>'delegation_id')=NEW.id::text
    AND NOT security.valid_outcome_job_access_blocks_parents(jsonb_build_object('agent_id',x."agent_id",'delegation_id',x."delegation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_job_id',x."outcome_job_id",'run_id',x."run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."runs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'continuation_of_run_id',x."continuation_of_run_id",'delegation_invocation_id',x."delegation_invocation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_profile_revision_id',x."outcome_profile_revision_id",'restart_of_run_id',x."restart_of_run_id",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id",'trigger_message_id',x."trigger_message_id")->>'delegation_invocation_id')=NEW.id::text
    AND NOT security.valid_runs_parents(jsonb_build_object('agent_id',x."agent_id",'continuation_of_run_id',x."continuation_of_run_id",'delegation_invocation_id',x."delegation_invocation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_profile_revision_id',x."outcome_profile_revision_id",'restart_of_run_id',x."restart_of_run_id",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id",'trigger_message_id',x."trigger_message_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_agent_delegations_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_agent_delegations_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."agent_delegations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_agent_delegations_parent_dependents();
CREATE FUNCTION security.recheck_agent_local_inference_bindings_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."local_inference_attempts" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('binding_id',x."binding_id",'host_id',x."host_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'resource_admission_id',x."resource_admission_id",'run_id',x."run_id",'team_id',x."team_id")->>'binding_id')=NEW.id::text
    AND NOT security.valid_local_inference_attempts_parents(jsonb_build_object('binding_id',x."binding_id",'host_id',x."host_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'resource_admission_id',x."resource_admission_id",'run_id',x."run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."local_inference_challenges" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('binding_id',x."binding_id",'host_id',x."host_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id")->>'binding_id')=NEW.id::text
    AND NOT security.valid_local_inference_challenges_parents(jsonb_build_object('binding_id',x."binding_id",'host_id',x."host_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."token_ledger_events" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'local_inference_binding_id',x."local_inference_binding_id",'local_inference_host_id',x."local_inference_host_id",'model_id',x."model_id",'organization_id',x."organization_id",'project_id',x."project_id",'provider_id',x."provider_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'local_inference_binding_id')=NEW.id::text
    AND NOT security.valid_token_ledger_events_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'local_inference_binding_id',x."local_inference_binding_id",'local_inference_host_id',x."local_inference_host_id",'model_id',x."model_id",'organization_id',x."organization_id",'project_id',x."project_id",'provider_id',x."provider_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_agent_local_inference_bindings_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_agent_local_inference_bindings_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."agent_local_inference_bindings"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_agent_local_inference_bindings_parent_dependents();
CREATE FUNCTION security.recheck_agent_mailboxes_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."email_conversations" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'mailbox_id',x."mailbox_id",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'mailbox_id')=NEW.id::text
    AND NOT security.valid_email_conversations_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'mailbox_id',x."mailbox_id",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."email_messages" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('conversation_id',x."conversation_id",'id',x."id",'isolation_state',x."isolation_state",'mailbox_id',x."mailbox_id",'organization_id',x."organization_id",'sent_by_run_id',x."sent_by_run_id",'team_id',x."team_id")->>'mailbox_id')=NEW.id::text
    AND NOT security.valid_email_messages_parents(jsonb_build_object('conversation_id',x."conversation_id",'id',x."id",'isolation_state',x."isolation_state",'mailbox_id',x."mailbox_id",'organization_id',x."organization_id",'sent_by_run_id',x."sent_by_run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_agent_mailboxes_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_agent_mailboxes_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."agent_mailboxes"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_agent_mailboxes_parent_dependents();
CREATE FUNCTION security.recheck_agent_mailbox_messages_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."run_thread_pending_messages" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'isolation_state',x."isolation_state",'mailbox_message_id',x."mailbox_message_id",'message_id',x."message_id",'organization_id',x."organization_id",'seq',x."seq",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")->>'mailbox_message_id')=NEW.id::text
    AND NOT security.valid_run_thread_pending_messages_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'isolation_state',x."isolation_state",'mailbox_message_id',x."mailbox_message_id",'message_id',x."message_id",'organization_id',x."organization_id",'seq',x."seq",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_agent_mailbox_messages_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_agent_mailbox_messages_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."agent_mailbox_messages"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_agent_mailbox_messages_parent_dependents();
CREATE FUNCTION security.recheck_agent_specialists_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."agent_delegations" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('continuation_run_id',x."continuation_run_id",'coordinator_agent_id',x."coordinator_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_run_id',x."parent_run_id",'relationship_id',x."relationship_id",'return_thread_id',x."return_thread_id",'target_agent_id',x."target_agent_id",'target_run_id',x."target_run_id",'team_id',x."team_id")->>'relationship_id')=NEW.id::text
    AND NOT security.valid_agent_delegations_parents(jsonb_build_object('continuation_run_id',x."continuation_run_id",'coordinator_agent_id',x."coordinator_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_run_id',x."parent_run_id",'relationship_id',x."relationship_id",'return_thread_id',x."return_thread_id",'target_agent_id',x."target_agent_id",'target_run_id',x."target_run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_agent_specialists_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_agent_specialists_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."agent_specialists"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_agent_specialists_parent_dependents();
CREATE FUNCTION security.recheck_agent_ticket_work_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."agent_reminders" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'created_by_run_id',x."created_by_run_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id",'work_id',x."work_id")->>'work_id')=NEW.id::text
    AND NOT security.valid_agent_reminders_parents(jsonb_build_object('agent_id',x."agent_id",'created_by_run_id',x."created_by_run_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id",'work_id',x."work_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."executor_bindings" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('capability_revision_id',x."capability_revision_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'lease_id',x."lease_id",'organization_id',x."organization_id",'run_id',x."run_id",'session_id',x."session_id",'standing_policy_id',x."standing_policy_id",'team_id',x."team_id",'ticket_work_id',x."ticket_work_id")->>'ticket_work_id')=NEW.id::text
    AND NOT security.valid_executor_bindings_parents(jsonb_build_object('capability_revision_id',x."capability_revision_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'lease_id',x."lease_id",'organization_id',x."organization_id",'run_id',x."run_id",'session_id',x."session_id",'standing_policy_id',x."standing_policy_id",'team_id',x."team_id",'ticket_work_id',x."ticket_work_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_agent_ticket_work_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_agent_ticket_work_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."agent_ticket_work"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_agent_ticket_work_parent_dependents();
CREATE FUNCTION security.recheck_agent_todo_templates_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."agent_todos" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('active_run_id',x."active_run_id",'agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'template_id',x."template_id",'thread_id',x."thread_id")->>'template_id')=NEW.id::text
    AND NOT security.valid_agent_todos_parents(jsonb_build_object('active_run_id',x."active_run_id",'agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'template_id',x."template_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_agent_todo_templates_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_agent_todo_templates_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."agent_todo_templates"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_agent_todo_templates_parent_dependents();
CREATE FUNCTION security.recheck_agent_triggers_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."agent_ticket_work" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'policy_id',x."policy_id",'project_id',x."project_id",'started_by_event_id',x."started_by_event_id",'task_id',x."task_id",'team_id',x."team_id",'trigger_id',x."trigger_id")->>'trigger_id')=NEW.id::text
    AND NOT security.valid_agent_ticket_work_parents(jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'policy_id',x."policy_id",'project_id',x."project_id",'started_by_event_id',x."started_by_event_id",'task_id',x."task_id",'team_id',x."team_id",'trigger_id',x."trigger_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_trigger_subject_threads" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('isolation_state',x."isolation_state",'organization_id',x."organization_id",'subject_key',x."subject_key",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_id',x."trigger_id")->>'trigger_id')=NEW.id::text
    AND NOT security.valid_agent_trigger_subject_threads_parents(jsonb_build_object('isolation_state',x."isolation_state",'organization_id',x."organization_id",'subject_key',x."subject_key",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_id',x."trigger_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."executor_standing_policies" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'trigger_id',x."trigger_id")->>'trigger_id')=NEW.id::text
    AND NOT security.valid_executor_standing_policies_parents(jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'trigger_id',x."trigger_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_agent_triggers_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_agent_triggers_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."agent_triggers"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_agent_triggers_parent_dependents();
CREATE FUNCTION security.recheck_agent_trigger_deliveries_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."runs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'continuation_of_run_id',x."continuation_of_run_id",'delegation_invocation_id',x."delegation_invocation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_profile_revision_id',x."outcome_profile_revision_id",'restart_of_run_id',x."restart_of_run_id",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id",'trigger_message_id',x."trigger_message_id")->>'trigger_delivery_id')=NEW.id::text
    AND NOT security.valid_runs_parents(jsonb_build_object('agent_id',x."agent_id",'continuation_of_run_id',x."continuation_of_run_id",'delegation_invocation_id',x."delegation_invocation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_profile_revision_id',x."outcome_profile_revision_id",'restart_of_run_id',x."restart_of_run_id",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id",'trigger_message_id',x."trigger_message_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."run_thread_pending_messages" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'isolation_state',x."isolation_state",'mailbox_message_id',x."mailbox_message_id",'message_id',x."message_id",'organization_id',x."organization_id",'seq',x."seq",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")->>'trigger_delivery_id')=NEW.id::text
    AND NOT security.valid_run_thread_pending_messages_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'isolation_state',x."isolation_state",'mailbox_message_id',x."mailbox_message_id",'message_id',x."message_id",'organization_id',x."organization_id",'seq',x."seq",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."workflow_runs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_channel_id',x."origin_channel_id",'origin_message_id',x."origin_message_id",'origin_thread_id',x."origin_thread_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'reply_root_message_id',x."reply_root_message_id",'retried_from_workflow_run_id',x."retried_from_workflow_run_id",'team_id',x."team_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")->>'trigger_delivery_id')=NEW.id::text
    AND NOT security.valid_workflow_runs_parents(jsonb_build_object('id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_channel_id',x."origin_channel_id",'origin_message_id',x."origin_message_id",'origin_thread_id',x."origin_thread_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'reply_root_message_id',x."reply_root_message_id",'retried_from_workflow_run_id',x."retried_from_workflow_run_id",'team_id',x."team_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_agent_trigger_deliveries_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_agent_trigger_deliveries_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."agent_trigger_deliveries"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_agent_trigger_deliveries_parent_dependents();
CREATE FUNCTION security.recheck_attachments_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."knowledge_page_versions" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('attachment_id',x."attachment_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'team_id',x."team_id")->>'attachment_id')=NEW.id::text
    AND NOT security.valid_knowledge_page_versions_parents(jsonb_build_object('attachment_id',x."attachment_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."run_document_sessions" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'attachment_id',x."attachment_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'override_parent_page_id',x."override_parent_page_id",'override_space_id',x."override_space_id",'page_id',x."page_id",'parent_page_id',x."parent_page_id",'run_id',x."run_id",'space_id',x."space_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'attachment_id')=NEW.id::text
    AND NOT security.valid_run_document_sessions_parents(jsonb_build_object('agent_id',x."agent_id",'attachment_id',x."attachment_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'override_parent_page_id',x."override_parent_page_id",'override_space_id',x."override_space_id",'page_id',x."page_id",'parent_page_id',x."parent_page_id",'run_id',x."run_id",'space_id',x."space_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."storage_usage_events" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('attachment_id',x."attachment_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'space_id',x."space_id",'team_id',x."team_id",'uploader_id',x."uploader_id")->>'attachment_id')=NEW.id::text
    AND NOT security.valid_storage_usage_events_parents(jsonb_build_object('attachment_id',x."attachment_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'space_id',x."space_id",'team_id',x."team_id",'uploader_id',x."uploader_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_attachments_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_attachments_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."attachments"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_attachments_parent_dependents();
CREATE FUNCTION security.recheck_boards_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."agent_triggers" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'scope_board_id',x."scope_board_id",'scope_project_id',x."scope_project_id",'target_channel_id',x."target_channel_id",'target_thread_id',x."target_thread_id",'team_id',x."team_id")->>'scope_board_id')=NEW.id::text
    AND NOT security.valid_agent_triggers_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'scope_board_id',x."scope_board_id",'scope_project_id',x."scope_project_id",'target_channel_id',x."target_channel_id",'target_thread_id',x."target_thread_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."board_share_publications" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('board_id',x."board_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'source_organization_id',x."source_organization_id",'team_id',x."team_id")->>'board_id')=NEW.id::text
    AND NOT security.valid_board_share_publications_parents(jsonb_build_object('board_id',x."board_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'source_organization_id',x."source_organization_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."board_sources" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id")->>'board_id')=NEW.id::text
    AND NOT security.valid_board_sources_parents(jsonb_build_object('board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."tasks" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'iteration_id',x."iteration_id",'organization_id',x."organization_id",'parent_task_id',x."parent_task_id",'project_id',x."project_id",'run_id',x."run_id",'team_id',x."team_id",'type_id',x."type_id")->>'board_id')=NEW.id::text
    AND NOT security.valid_tasks_parents(jsonb_build_object('agent_id',x."agent_id",'board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'iteration_id',x."iteration_id",'organization_id',x."organization_id",'parent_task_id',x."parent_task_id",'project_id',x."project_id",'run_id',x."run_id",'team_id',x."team_id",'type_id',x."type_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."task_board_placements" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('board_id',x."board_id",'column_id',x."column_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'task_id',x."task_id",'team_id',x."team_id")->>'board_id')=NEW.id::text
    AND NOT security.valid_task_board_placements_parents(jsonb_build_object('board_id',x."board_id",'column_id',x."column_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."task_labels" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'source_id',x."source_id",'team_id',x."team_id")->>'board_id')=NEW.id::text
    AND NOT security.valid_task_labels_parents(jsonb_build_object('board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'source_id',x."source_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."task_types" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id")->>'board_id')=NEW.id::text
    AND NOT security.valid_task_types_parents(jsonb_build_object('board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_boards_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_boards_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."boards"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_boards_parent_dependents();
CREATE FUNCTION security.recheck_board_columns_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."task_board_placements" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('board_id',x."board_id",'column_id',x."column_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'task_id',x."task_id",'team_id',x."team_id")->>'column_id')=NEW.id::text
    AND NOT security.valid_task_board_placements_parents(jsonb_build_object('board_id',x."board_id",'column_id',x."column_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_board_columns_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_board_columns_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."board_columns"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_board_columns_parent_dependents();
CREATE FUNCTION security.recheck_board_sources_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."task_comments" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'source_id',x."source_id",'task_id',x."task_id",'team_id',x."team_id")->>'source_id')=NEW.id::text
    AND NOT security.valid_task_comments_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'source_id',x."source_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."task_external_assets" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'source_id',x."source_id",'task_comment_id',x."task_comment_id",'task_id',x."task_id",'team_id',x."team_id")->>'source_id')=NEW.id::text
    AND NOT security.valid_task_external_assets_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'source_id',x."source_id",'task_comment_id',x."task_comment_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."task_external_links" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'source_id',x."source_id",'task_id',x."task_id",'team_id',x."team_id")->>'source_id')=NEW.id::text
    AND NOT security.valid_task_external_links_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'source_id',x."source_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."task_labels" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'source_id',x."source_id",'team_id',x."team_id")->>'source_id')=NEW.id::text
    AND NOT security.valid_task_labels_parents(jsonb_build_object('board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'source_id',x."source_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_board_sources_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_board_sources_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."board_sources"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_board_sources_parent_dependents();
CREATE FUNCTION security.recheck_channels_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."approval_requests" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id")->>'channel_id')=NEW.id::text
    AND NOT security.valid_approval_requests_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."connector_usage_events" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'channel_id')=NEW.id::text
    AND NOT security.valid_connector_usage_events_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."execution_environment_instances" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'source_authority_fence',x."source_authority_fence",'source_authority_ref',x."source_authority_ref",'team_id',x."team_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")->>'channel_id')=NEW.id::text
    AND NOT security.valid_execution_environment_instances_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'source_authority_fence',x."source_authority_fence",'source_authority_ref',x."source_authority_ref",'team_id',x."team_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."execution_environment_templates" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id")->>'channel_id')=NEW.id::text
    AND NOT security.valid_execution_environment_templates_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."plans" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'team_id',x."team_id")->>'channel_id')=NEW.id::text
    AND NOT security.valid_plans_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."thoughts" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'channel_id')=NEW.id::text
    AND NOT security.valid_thoughts_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."token_ledger_events" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'local_inference_binding_id',x."local_inference_binding_id",'local_inference_host_id',x."local_inference_host_id",'model_id',x."model_id",'organization_id',x."organization_id",'project_id',x."project_id",'provider_id',x."provider_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'channel_id')=NEW.id::text
    AND NOT security.valid_token_ledger_events_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'local_inference_binding_id',x."local_inference_binding_id",'local_inference_host_id',x."local_inference_host_id",'model_id',x."model_id",'organization_id',x."organization_id",'project_id',x."project_id",'provider_id',x."provider_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."user_alerts" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'channel_id')=NEW.id::text
    AND NOT security.valid_user_alerts_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."user_push_surface_presence" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'root_message_id',x."root_message_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'channel_id')=NEW.id::text
    AND NOT security.valid_user_push_surface_presence_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'root_message_id',x."root_message_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."workflow_installations" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id")->>'channel_id')=NEW.id::text
    AND NOT security.valid_workflow_installations_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_channels_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_channels_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."channels"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_channels_parent_dependents();
CREATE FUNCTION security.recheck_cloud_browser_sessions_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."browser_personal_access_grants" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'session_id',x."session_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'session_id')=NEW.id::text
    AND NOT security.valid_browser_personal_access_grants_parents(jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'session_id',x."session_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_cloud_browser_sessions_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_cloud_browser_sessions_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."cloud_browser_sessions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_cloud_browser_sessions_parent_dependents();
CREATE FUNCTION security.recheck_comms_connections_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."gmail_draft_actions" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('connection_id',x."connection_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'owner_user_id',x."owner_user_id",'team_id',x."team_id")->>'connection_id')=NEW.id::text
    AND NOT security.valid_gmail_draft_actions_parents(jsonb_build_object('connection_id',x."connection_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'owner_user_id',x."owner_user_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."send_authorization_grants" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('connection_id',x."connection_id",'granted_by_user_id',x."granted_by_user_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id")->>'connection_id')=NEW.id::text
    AND NOT security.valid_send_authorization_grants_parents(jsonb_build_object('connection_id',x."connection_id",'granted_by_user_id',x."granted_by_user_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_comms_connections_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_comms_connections_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."comms_connections"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_comms_connections_parent_dependents();
CREATE FUNCTION security.recheck_comms_contacts_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."comms_contacts" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'merged_into_id',x."merged_into_id",'organization_id',x."organization_id",'team_id',x."team_id")->>'merged_into_id')=NEW.id::text
    AND NOT security.valid_comms_contacts_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'merged_into_id',x."merged_into_id",'organization_id',x."organization_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_comms_contacts_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_comms_contacts_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."comms_contacts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_comms_contacts_parent_dependents();
CREATE FUNCTION security.recheck_comms_endpoints_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."comms_meta_comments" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('connection_id',x."connection_id",'endpoint_id',x."endpoint_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id")->>'endpoint_id')=NEW.id::text
    AND NOT security.valid_comms_meta_comments_parents(jsonb_build_object('connection_id',x."connection_id",'endpoint_id',x."endpoint_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_comms_endpoints_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_comms_endpoints_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."comms_endpoints"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_comms_endpoints_parent_dependents();
CREATE FUNCTION security.recheck_comms_messages_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."comms_activities" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('conversation_id',x."conversation_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'team_id',x."team_id")->>'message_id')=NEW.id::text
    AND NOT security.valid_comms_activities_parents(jsonb_build_object('conversation_id',x."conversation_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."comms_messages" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('conversation_id',x."conversation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'reply_to_message_id',x."reply_to_message_id",'stream_id',x."stream_id",'team_id',x."team_id")->>'reply_to_message_id')=NEW.id::text
    AND NOT security.valid_comms_messages_parents(jsonb_build_object('conversation_id',x."conversation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'reply_to_message_id',x."reply_to_message_id",'stream_id',x."stream_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_comms_messages_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_comms_messages_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."comms_messages"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_comms_messages_parent_dependents();
CREATE FUNCTION security.recheck_comms_resources_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."comms_subscriptions" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('connection_id',x."connection_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'resource_id',x."resource_id",'team_id',x."team_id")->>'resource_id')=NEW.id::text
    AND NOT security.valid_comms_subscriptions_parents(jsonb_build_object('connection_id',x."connection_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'resource_id',x."resource_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."comms_sync_jobs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('connection_id',x."connection_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'resource_id',x."resource_id",'team_id',x."team_id")->>'resource_id')=NEW.id::text
    AND NOT security.valid_comms_sync_jobs_parents(jsonb_build_object('connection_id',x."connection_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'resource_id',x."resource_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_comms_resources_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_comms_resources_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."comms_resources"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_comms_resources_parent_dependents();
CREATE FUNCTION security.recheck_dashboard_datasets_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."dashboard_data_sources" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'latest_dataset_id',x."latest_dataset_id",'organization_id',x."organization_id",'team_id',x."team_id")->>'latest_dataset_id')=NEW.id::text
    AND NOT security.valid_dashboard_data_sources_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'latest_dataset_id',x."latest_dataset_id",'organization_id',x."organization_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_dashboard_datasets_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_dashboard_datasets_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."dashboard_datasets"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_dashboard_datasets_parent_dependents();
CREATE FUNCTION security.recheck_dashboard_widgets_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."dashboard_widget_snapshots" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('dashboard_id',x."dashboard_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'widget_id',x."widget_id")->>'widget_id')=NEW.id::text
    AND NOT security.valid_dashboard_widget_snapshots_parents(jsonb_build_object('dashboard_id',x."dashboard_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'widget_id',x."widget_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_dashboard_widgets_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_dashboard_widgets_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."dashboard_widgets"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_dashboard_widgets_parent_dependents();
CREATE FUNCTION security.recheck_email_conversations_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."attachments" x
   WHERE x.isolation_state='active' AND ((SELECT jsonb_build_object('conversation_id',p."conversation_id") FROM public."email_messages" p WHERE p."id"::text=jsonb_build_object('email_message_id',x."email_message_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'task_comment_id',x."task_comment_id",'task_id',x."task_id",'team_id',x."team_id")->>'email_message_id' AND p.isolation_state='active')->>'conversation_id')=NEW.id::text
    AND NOT security.valid_attachments_parents(jsonb_build_object('email_message_id',x."email_message_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'task_comment_id',x."task_comment_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."email_messages" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('conversation_id',x."conversation_id",'id',x."id",'isolation_state',x."isolation_state",'mailbox_id',x."mailbox_id",'organization_id',x."organization_id",'sent_by_run_id',x."sent_by_run_id",'team_id',x."team_id")->>'conversation_id')=NEW.id::text
    AND NOT security.valid_email_messages_parents(jsonb_build_object('conversation_id',x."conversation_id",'id',x."id",'isolation_state',x."isolation_state",'mailbox_id',x."mailbox_id",'organization_id',x."organization_id",'sent_by_run_id',x."sent_by_run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_email_conversations_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_email_conversations_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."email_conversations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_email_conversations_parent_dependents();
CREATE FUNCTION security.recheck_email_messages_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."attachments" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('email_message_id',x."email_message_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'task_comment_id',x."task_comment_id",'task_id',x."task_id",'team_id',x."team_id")->>'email_message_id')=NEW.id::text
    AND NOT security.valid_attachments_parents(jsonb_build_object('email_message_id',x."email_message_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'task_comment_id',x."task_comment_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_email_messages_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_email_messages_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."email_messages"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_email_messages_parent_dependents();
CREATE FUNCTION security.recheck_execution_environment_instances_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."execution_usage_ledger" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'id',x."id",'instance_id',x."instance_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id",'template_id',x."template_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")->>'instance_id')=NEW.id::text
    AND NOT security.valid_execution_usage_ledger_parents(jsonb_build_object('agent_id',x."agent_id",'id',x."id",'instance_id',x."instance_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id",'template_id',x."template_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_execution_environment_instances_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_execution_environment_instances_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."execution_environment_instances"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_execution_environment_instances_parent_dependents();
CREATE FUNCTION security.recheck_executors_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."executor_private_assignments" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'user_id',x."user_id")->>'executor_id')=NEW.id::text
    AND NOT security.valid_executor_private_assignments_parents(jsonb_build_object('agent_id',x."agent_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'user_id',x."user_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_executors_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_executors_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."executors"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_executors_parent_dependents();
CREATE FUNCTION security.recheck_executor_bindings_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."executor_commands" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('binding_id',x."binding_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'tool_call_id',x."tool_call_id")->>'binding_id')=NEW.id::text
    AND NOT security.valid_executor_commands_parents(jsonb_build_object('binding_id',x."binding_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'tool_call_id',x."tool_call_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."executor_continuations" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('binding_id',x."binding_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id")->>'binding_id')=NEW.id::text
    AND NOT security.valid_executor_continuations_parents(jsonb_build_object('binding_id',x."binding_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."tool_calls" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'executor_binding_id',x."executor_binding_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_tool_call_id',x."parent_tool_call_id",'run_id',x."run_id",'team_id',x."team_id")->>'executor_binding_id')=NEW.id::text
    AND NOT security.valid_tool_calls_parents(jsonb_build_object('agent_id',x."agent_id",'executor_binding_id',x."executor_binding_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_tool_call_id',x."parent_tool_call_id",'run_id',x."run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_executor_bindings_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_executor_bindings_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."executor_bindings"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_executor_bindings_parent_dependents();
CREATE FUNCTION security.recheck_executor_capability_revisions_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."executor_availability_candidates" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'capability_revision_id',x."capability_revision_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id")->>'capability_revision_id')=NEW.id::text
    AND NOT security.valid_executor_availability_candidates_parents(jsonb_build_object('agent_id',x."agent_id",'capability_revision_id',x."capability_revision_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."executor_bindings" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('capability_revision_id',x."capability_revision_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'lease_id',x."lease_id",'organization_id',x."organization_id",'run_id',x."run_id",'session_id',x."session_id",'standing_policy_id',x."standing_policy_id",'team_id',x."team_id",'ticket_work_id',x."ticket_work_id")->>'capability_revision_id')=NEW.id::text
    AND NOT security.valid_executor_bindings_parents(jsonb_build_object('capability_revision_id',x."capability_revision_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'lease_id',x."lease_id",'organization_id',x."organization_id",'run_id',x."run_id",'session_id',x."session_id",'standing_policy_id',x."standing_policy_id",'team_id',x."team_id",'ticket_work_id',x."ticket_work_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_executor_capability_revisions_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_executor_capability_revisions_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."executor_capability_revisions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_executor_capability_revisions_parent_dependents();
CREATE FUNCTION security.recheck_executor_conversation_leases_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."executor_bindings" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('capability_revision_id',x."capability_revision_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'lease_id',x."lease_id",'organization_id',x."organization_id",'run_id',x."run_id",'session_id',x."session_id",'standing_policy_id',x."standing_policy_id",'team_id',x."team_id",'ticket_work_id',x."ticket_work_id")->>'lease_id')=NEW.id::text
    AND NOT security.valid_executor_bindings_parents(jsonb_build_object('capability_revision_id',x."capability_revision_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'lease_id',x."lease_id",'organization_id',x."organization_id",'run_id',x."run_id",'session_id',x."session_id",'standing_policy_id',x."standing_policy_id",'team_id',x."team_id",'ticket_work_id',x."ticket_work_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_executor_conversation_leases_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_executor_conversation_leases_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."executor_conversation_leases"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_executor_conversation_leases_parent_dependents();
CREATE FUNCTION security.recheck_executor_sessions_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."executor_bindings" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('capability_revision_id',x."capability_revision_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'lease_id',x."lease_id",'organization_id',x."organization_id",'run_id',x."run_id",'session_id',x."session_id",'standing_policy_id',x."standing_policy_id",'team_id',x."team_id",'ticket_work_id',x."ticket_work_id")->>'session_id')=NEW.id::text
    AND NOT security.valid_executor_bindings_parents(jsonb_build_object('capability_revision_id',x."capability_revision_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'lease_id',x."lease_id",'organization_id',x."organization_id",'run_id',x."run_id",'session_id',x."session_id",'standing_policy_id',x."standing_policy_id",'team_id',x."team_id",'ticket_work_id',x."ticket_work_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_executor_sessions_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_executor_sessions_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."executor_sessions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_executor_sessions_parent_dependents();
CREATE FUNCTION security.recheck_executor_standing_policies_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."agent_ticket_work" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'policy_id',x."policy_id",'project_id',x."project_id",'started_by_event_id',x."started_by_event_id",'task_id',x."task_id",'team_id',x."team_id",'trigger_id',x."trigger_id")->>'policy_id')=NEW.id::text
    AND NOT security.valid_agent_ticket_work_parents(jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'policy_id',x."policy_id",'project_id',x."project_id",'started_by_event_id',x."started_by_event_id",'task_id',x."task_id",'team_id',x."team_id",'trigger_id',x."trigger_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."executor_bindings" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('capability_revision_id',x."capability_revision_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'lease_id',x."lease_id",'organization_id',x."organization_id",'run_id',x."run_id",'session_id',x."session_id",'standing_policy_id',x."standing_policy_id",'team_id',x."team_id",'ticket_work_id',x."ticket_work_id")->>'standing_policy_id')=NEW.id::text
    AND NOT security.valid_executor_bindings_parents(jsonb_build_object('capability_revision_id',x."capability_revision_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'lease_id',x."lease_id",'organization_id',x."organization_id",'run_id',x."run_id",'session_id',x."session_id",'standing_policy_id',x."standing_policy_id",'team_id',x."team_id",'ticket_work_id',x."ticket_work_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_executor_standing_policies_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_executor_standing_policies_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."executor_standing_policies"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_executor_standing_policies_parent_dependents();
CREATE FUNCTION security.recheck_inference_credential_bindings_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."inference_providers" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('active_credential_binding_id',x."active_credential_binding_id",'data_kind',x."data_kind",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id")->>'active_credential_binding_id')=NEW.id::text
    AND NOT security.valid_inference_providers_parents(jsonb_build_object('active_credential_binding_id',x."active_credential_binding_id",'data_kind',x."data_kind",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_inference_credential_bindings_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_inference_credential_bindings_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."inference_credential_bindings"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_inference_credential_bindings_parent_dependents();
CREATE FUNCTION security.recheck_inference_models_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."token_ledger_events" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'local_inference_binding_id',x."local_inference_binding_id",'local_inference_host_id',x."local_inference_host_id",'model_id',x."model_id",'organization_id',x."organization_id",'project_id',x."project_id",'provider_id',x."provider_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'model_id')=NEW.id::text
    AND NOT security.valid_token_ledger_events_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'local_inference_binding_id',x."local_inference_binding_id",'local_inference_host_id',x."local_inference_host_id",'model_id',x."model_id",'organization_id',x."organization_id",'project_id',x."project_id",'provider_id',x."provider_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_inference_models_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_inference_models_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."inference_models"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_inference_models_parent_dependents();
CREATE FUNCTION security.recheck_inference_resource_admissions_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."local_inference_attempts" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('binding_id',x."binding_id",'host_id',x."host_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'resource_admission_id',x."resource_admission_id",'run_id',x."run_id",'team_id',x."team_id")->>'resource_admission_id')=NEW.id::text
    AND NOT security.valid_local_inference_attempts_parents(jsonb_build_object('binding_id',x."binding_id",'host_id',x."host_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'resource_admission_id',x."resource_admission_id",'run_id',x."run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_inference_resource_admissions_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_inference_resource_admissions_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."inference_resource_admissions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_inference_resource_admissions_parent_dependents();
CREATE FUNCTION security.recheck_inference_routing_profile_revisions_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."inference_routing_profiles" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('current_revision_id',x."current_revision_id",'data_kind',x."data_kind",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id")->>'current_revision_id')=NEW.id::text
    AND NOT security.valid_inference_routing_profiles_parents(jsonb_build_object('current_revision_id',x."current_revision_id",'data_kind',x."data_kind",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."outcome_job_specialists" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_job_id',x."outcome_job_id",'routing_profile_id',x."routing_profile_id",'routing_profile_revision_id',x."routing_profile_revision_id",'setup_revision_id',x."setup_revision_id",'team_id',x."team_id")->>'routing_profile_revision_id')=NEW.id::text
    AND NOT security.valid_outcome_job_specialists_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_job_id',x."outcome_job_id",'routing_profile_id',x."routing_profile_id",'routing_profile_revision_id',x."routing_profile_revision_id",'setup_revision_id',x."setup_revision_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_inference_routing_profile_revisions_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_inference_routing_profile_revisions_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."inference_routing_profile_revisions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_inference_routing_profile_revisions_parent_dependents();
CREATE FUNCTION security.recheck_iterations_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."board_shared_iterations" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('board_id',x."board_id",'isolation_state',x."isolation_state",'iteration_id',x."iteration_id",'organization_id',x."organization_id",'project_id',x."project_id",'source_organization_id',x."source_organization_id",'team_id',x."team_id")->>'iteration_id')=NEW.id::text
    AND NOT security.valid_board_shared_iterations_parents(jsonb_build_object('board_id',x."board_id",'isolation_state',x."isolation_state",'iteration_id',x."iteration_id",'organization_id',x."organization_id",'project_id',x."project_id",'source_organization_id',x."source_organization_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."tasks" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'iteration_id',x."iteration_id",'organization_id',x."organization_id",'parent_task_id',x."parent_task_id",'project_id',x."project_id",'run_id',x."run_id",'team_id',x."team_id",'type_id',x."type_id")->>'iteration_id')=NEW.id::text
    AND NOT security.valid_tasks_parents(jsonb_build_object('agent_id',x."agent_id",'board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'iteration_id',x."iteration_id",'organization_id',x."organization_id",'parent_task_id',x."parent_task_id",'project_id',x."project_id",'run_id',x."run_id",'team_id',x."team_id",'type_id',x."type_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_iterations_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_iterations_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."iterations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_iterations_parent_dependents();
CREATE FUNCTION security.recheck_knowledge_pages_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."board_shared_resources" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('board_id',x."board_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'project_id',x."project_id",'source_organization_id',x."source_organization_id",'team_id',x."team_id")->>'page_id')=NEW.id::text
    AND NOT security.valid_board_shared_resources_parents(jsonb_build_object('board_id',x."board_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'project_id',x."project_id",'source_organization_id',x."source_organization_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."knowledge_pages" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_page_id',x."parent_page_id",'project_id',x."project_id",'published_version_id',x."published_version_id",'space_id',x."space_id",'team_id',x."team_id")->>'parent_page_id')=NEW.id::text
    AND NOT security.valid_knowledge_pages_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_page_id',x."parent_page_id",'project_id',x."project_id",'published_version_id',x."published_version_id",'space_id',x."space_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."knowledge_page_annotations" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('anchor_version_id',x."anchor_version_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'parent_id',x."parent_id",'space_id',x."space_id",'team_id',x."team_id")->>'page_id')=NEW.id::text
    AND NOT security.valid_knowledge_page_annotations_parents(jsonb_build_object('anchor_version_id',x."anchor_version_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'parent_id',x."parent_id",'space_id',x."space_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."knowledge_page_chunks" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'project_id',x."project_id",'team_id',x."team_id",'version_id',x."version_id")->>'page_id')=NEW.id::text
    AND NOT security.valid_knowledge_page_chunks_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'project_id',x."project_id",'team_id',x."team_id",'version_id',x."version_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."knowledge_page_shares" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'space_id',x."space_id",'team_id',x."team_id")->>'page_id')=NEW.id::text
    AND NOT security.valid_knowledge_page_shares_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'space_id',x."space_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."run_document_sessions" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'attachment_id',x."attachment_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'override_parent_page_id',x."override_parent_page_id",'override_space_id',x."override_space_id",'page_id',x."page_id",'parent_page_id',x."parent_page_id",'run_id',x."run_id",'space_id',x."space_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'override_parent_page_id')=NEW.id::text
    AND NOT security.valid_run_document_sessions_parents(jsonb_build_object('agent_id',x."agent_id",'attachment_id',x."attachment_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'override_parent_page_id',x."override_parent_page_id",'override_space_id',x."override_space_id",'page_id',x."page_id",'parent_page_id',x."parent_page_id",'run_id',x."run_id",'space_id',x."space_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."run_document_sessions" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'attachment_id',x."attachment_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'override_parent_page_id',x."override_parent_page_id",'override_space_id',x."override_space_id",'page_id',x."page_id",'parent_page_id',x."parent_page_id",'run_id',x."run_id",'space_id',x."space_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'parent_page_id')=NEW.id::text
    AND NOT security.valid_run_document_sessions_parents(jsonb_build_object('agent_id',x."agent_id",'attachment_id',x."attachment_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'override_parent_page_id',x."override_parent_page_id",'override_space_id',x."override_space_id",'page_id',x."page_id",'parent_page_id',x."parent_page_id",'run_id',x."run_id",'space_id',x."space_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_knowledge_pages_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_knowledge_pages_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."knowledge_pages"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_knowledge_pages_parent_dependents();
CREATE FUNCTION security.recheck_knowledge_page_annotations_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."knowledge_page_annotations" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('anchor_version_id',x."anchor_version_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'parent_id',x."parent_id",'space_id',x."space_id",'team_id',x."team_id")->>'parent_id')=NEW.id::text
    AND NOT security.valid_knowledge_page_annotations_parents(jsonb_build_object('anchor_version_id',x."anchor_version_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'parent_id',x."parent_id",'space_id',x."space_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_knowledge_page_annotations_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_knowledge_page_annotations_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."knowledge_page_annotations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_knowledge_page_annotations_parent_dependents();
CREATE FUNCTION security.recheck_knowledge_page_versions_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."knowledge_pages" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_page_id',x."parent_page_id",'project_id',x."project_id",'published_version_id',x."published_version_id",'space_id',x."space_id",'team_id',x."team_id")->>'published_version_id')=NEW.id::text
    AND NOT security.valid_knowledge_pages_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_page_id',x."parent_page_id",'project_id',x."project_id",'published_version_id',x."published_version_id",'space_id',x."space_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."knowledge_page_annotations" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('anchor_version_id',x."anchor_version_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'parent_id',x."parent_id",'space_id',x."space_id",'team_id',x."team_id")->>'anchor_version_id')=NEW.id::text
    AND NOT security.valid_knowledge_page_annotations_parents(jsonb_build_object('anchor_version_id',x."anchor_version_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'parent_id',x."parent_id",'space_id',x."space_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."knowledge_page_chunks" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'project_id',x."project_id",'team_id',x."team_id",'version_id',x."version_id")->>'version_id')=NEW.id::text
    AND NOT security.valid_knowledge_page_chunks_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'project_id',x."project_id",'team_id',x."team_id",'version_id',x."version_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."spreadsheet_heads" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'snapshot_version_id',x."snapshot_version_id",'team_id',x."team_id")->>'snapshot_version_id')=NEW.id::text
    AND NOT security.valid_spreadsheet_heads_parents(jsonb_build_object('isolation_state',x."isolation_state",'organization_id',x."organization_id",'page_id',x."page_id",'snapshot_version_id',x."snapshot_version_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_knowledge_page_versions_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_knowledge_page_versions_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."knowledge_page_versions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_knowledge_page_versions_parent_dependents();
CREATE FUNCTION security.recheck_knowledge_spaces_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."knowledge_pages" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_page_id',x."parent_page_id",'project_id',x."project_id",'published_version_id',x."published_version_id",'space_id',x."space_id",'team_id',x."team_id")->>'space_id')=NEW.id::text
    AND NOT security.valid_knowledge_pages_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_page_id',x."parent_page_id",'project_id',x."project_id",'published_version_id',x."published_version_id",'space_id',x."space_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."storage_usage_events" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('attachment_id',x."attachment_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'space_id',x."space_id",'team_id',x."team_id",'uploader_id',x."uploader_id")->>'space_id')=NEW.id::text
    AND NOT security.valid_storage_usage_events_parents(jsonb_build_object('attachment_id',x."attachment_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'space_id',x."space_id",'team_id',x."team_id",'uploader_id',x."uploader_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_knowledge_spaces_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_knowledge_spaces_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."knowledge_spaces"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_knowledge_spaces_parent_dependents();
CREATE FUNCTION security.recheck_local_inference_hosts_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."local_inference_attempts" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('binding_id',x."binding_id",'host_id',x."host_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'resource_admission_id',x."resource_admission_id",'run_id',x."run_id",'team_id',x."team_id")->>'host_id')=NEW.id::text
    AND NOT security.valid_local_inference_attempts_parents(jsonb_build_object('binding_id',x."binding_id",'host_id',x."host_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'resource_admission_id',x."resource_admission_id",'run_id',x."run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_local_inference_hosts_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_local_inference_hosts_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."local_inference_hosts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_local_inference_hosts_parent_dependents();
CREATE FUNCTION security.recheck_mailbox_connections_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."mailbox_send_actions" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('connection_id',x."connection_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'owner_user_id',x."owner_user_id",'team_id',x."team_id")->>'connection_id')=NEW.id::text
    AND NOT security.valid_mailbox_send_actions_parents(jsonb_build_object('connection_id',x."connection_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'owner_user_id',x."owner_user_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_mailbox_connections_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_mailbox_connections_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."mailbox_connections"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_mailbox_connections_parent_dependents();
CREATE FUNCTION security.recheck_messages_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."agent_app_connection_requests" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'continuation_run_id',x."continuation_run_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_run_id',x."origin_run_id",'origin_trigger_message_id',x."origin_trigger_message_id",'selected_catalog_entry_id',x."selected_catalog_entry_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'message_id')=NEW.id::text
    AND NOT security.valid_agent_app_connection_requests_parents(jsonb_build_object('agent_id',x."agent_id",'continuation_run_id',x."continuation_run_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_run_id',x."origin_run_id",'origin_trigger_message_id',x."origin_trigger_message_id",'selected_catalog_entry_id',x."selected_catalog_entry_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_app_connection_requests" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'continuation_run_id',x."continuation_run_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_run_id',x."origin_run_id",'origin_trigger_message_id',x."origin_trigger_message_id",'selected_catalog_entry_id',x."selected_catalog_entry_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'origin_trigger_message_id')=NEW.id::text
    AND NOT security.valid_agent_app_connection_requests_parents(jsonb_build_object('agent_id',x."agent_id",'continuation_run_id',x."continuation_run_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_run_id',x."origin_run_id",'origin_trigger_message_id',x."origin_trigger_message_id",'selected_catalog_entry_id',x."selected_catalog_entry_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_cards" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'response_message_id',x."response_message_id",'resumed_by_run_id',x."resumed_by_run_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id",'wait_run_id',x."wait_run_id")->>'message_id')=NEW.id::text
    AND NOT security.valid_agent_cards_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'response_message_id',x."response_message_id",'resumed_by_run_id',x."resumed_by_run_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id",'wait_run_id',x."wait_run_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_cards" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'response_message_id',x."response_message_id",'resumed_by_run_id',x."resumed_by_run_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id",'wait_run_id',x."wait_run_id")->>'response_message_id')=NEW.id::text
    AND NOT security.valid_agent_cards_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'response_message_id',x."response_message_id",'resumed_by_run_id',x."resumed_by_run_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id",'wait_run_id',x."wait_run_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_handoff_requests" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('brief_message_id',x."brief_message_id",'destination_channel_id',x."destination_channel_id",'destination_thread_id',x."destination_thread_id",'from_agent_id',x."from_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_run_id',x."origin_run_id",'team_id',x."team_id")->>'brief_message_id')=NEW.id::text
    AND NOT security.valid_agent_handoff_requests_parents(jsonb_build_object('brief_message_id',x."brief_message_id",'destination_channel_id',x."destination_channel_id",'destination_thread_id',x."destination_thread_id",'from_agent_id',x."from_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_run_id',x."origin_run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."announcement_deliveries" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'reminder_message_id',x."reminder_message_id",'team_id',x."team_id")->>'message_id')=NEW.id::text
    AND NOT security.valid_announcement_deliveries_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'reminder_message_id',x."reminder_message_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."announcement_deliveries" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'reminder_message_id',x."reminder_message_id",'team_id',x."team_id")->>'reminder_message_id')=NEW.id::text
    AND NOT security.valid_announcement_deliveries_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'reminder_message_id',x."reminder_message_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."attachments" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('email_message_id',x."email_message_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'task_comment_id',x."task_comment_id",'task_id',x."task_id",'team_id',x."team_id")->>'message_id')=NEW.id::text
    AND NOT security.valid_attachments_parents(jsonb_build_object('email_message_id',x."email_message_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'task_comment_id',x."task_comment_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."executor_conversation_leases" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'launch_run_id',x."launch_run_id",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'root_message_id')=NEW.id::text
    AND NOT security.valid_executor_conversation_leases_parents(jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'launch_run_id',x."launch_run_id",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."messages" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'root_message_id')=NEW.id::text
    AND NOT security.valid_messages_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."message_conversation_read_states" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'last_read_message_id',x."last_read_message_id",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'team_id',x."team_id")->>'last_read_message_id')=NEW.id::text
    AND NOT security.valid_message_conversation_read_states_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'last_read_message_id',x."last_read_message_id",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."message_conversation_read_states" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'last_read_message_id',x."last_read_message_id",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'team_id',x."team_id")->>'root_message_id')=NEW.id::text
    AND NOT security.valid_message_conversation_read_states_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'last_read_message_id',x."last_read_message_id",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."product_integration_runs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_agent_id',x."origin_agent_id",'origin_run_id',x."origin_run_id",'product_slug',x."product_slug",'result_message_id',x."result_message_id",'team_id',x."team_id",'thread_id',x."thread_id",'wake_message_id',x."wake_message_id")->>'message_id')=NEW.id::text
    AND NOT security.valid_product_integration_runs_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_agent_id',x."origin_agent_id",'origin_run_id',x."origin_run_id",'product_slug',x."product_slug",'result_message_id',x."result_message_id",'team_id',x."team_id",'thread_id',x."thread_id",'wake_message_id',x."wake_message_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."product_integration_runs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_agent_id',x."origin_agent_id",'origin_run_id',x."origin_run_id",'product_slug',x."product_slug",'result_message_id',x."result_message_id",'team_id',x."team_id",'thread_id',x."thread_id",'wake_message_id',x."wake_message_id")->>'result_message_id')=NEW.id::text
    AND NOT security.valid_product_integration_runs_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_agent_id',x."origin_agent_id",'origin_run_id',x."origin_run_id",'product_slug',x."product_slug",'result_message_id',x."result_message_id",'team_id',x."team_id",'thread_id',x."thread_id",'wake_message_id',x."wake_message_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."product_integration_runs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_agent_id',x."origin_agent_id",'origin_run_id',x."origin_run_id",'product_slug',x."product_slug",'result_message_id',x."result_message_id",'team_id',x."team_id",'thread_id',x."thread_id",'wake_message_id',x."wake_message_id")->>'wake_message_id')=NEW.id::text
    AND NOT security.valid_product_integration_runs_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_agent_id',x."origin_agent_id",'origin_run_id',x."origin_run_id",'product_slug',x."product_slug",'result_message_id',x."result_message_id",'team_id',x."team_id",'thread_id',x."thread_id",'wake_message_id',x."wake_message_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."runs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'continuation_of_run_id',x."continuation_of_run_id",'delegation_invocation_id',x."delegation_invocation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_profile_revision_id',x."outcome_profile_revision_id",'restart_of_run_id',x."restart_of_run_id",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id",'trigger_message_id',x."trigger_message_id")->>'trigger_message_id')=NEW.id::text
    AND NOT security.valid_runs_parents(jsonb_build_object('agent_id',x."agent_id",'continuation_of_run_id',x."continuation_of_run_id",'delegation_invocation_id',x."delegation_invocation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_profile_revision_id',x."outcome_profile_revision_id",'restart_of_run_id',x."restart_of_run_id",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id",'trigger_message_id',x."trigger_message_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."run_checkpoints" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'consumed_by_run_id',x."consumed_by_run_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'root_message_id')=NEW.id::text
    AND NOT security.valid_run_checkpoints_parents(jsonb_build_object('agent_id',x."agent_id",'consumed_by_run_id',x."consumed_by_run_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."run_thread_pending_messages" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'isolation_state',x."isolation_state",'mailbox_message_id',x."mailbox_message_id",'message_id',x."message_id",'organization_id',x."organization_id",'seq',x."seq",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")->>'message_id')=NEW.id::text
    AND NOT security.valid_run_thread_pending_messages_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'isolation_state',x."isolation_state",'mailbox_message_id',x."mailbox_message_id",'message_id',x."message_id",'organization_id',x."organization_id",'seq',x."seq",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."user_alerts" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'message_id')=NEW.id::text
    AND NOT security.valid_user_alerts_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."user_push_surface_presence" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'root_message_id',x."root_message_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'root_message_id')=NEW.id::text
    AND NOT security.valid_user_push_surface_presence_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'root_message_id',x."root_message_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."voice_sessions" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id",'transcript_message_id',x."transcript_message_id",'user_id',x."user_id")->>'transcript_message_id')=NEW.id::text
    AND NOT security.valid_voice_sessions_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id",'transcript_message_id',x."transcript_message_id",'user_id',x."user_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."workflow_runs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_channel_id',x."origin_channel_id",'origin_message_id',x."origin_message_id",'origin_thread_id',x."origin_thread_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'reply_root_message_id',x."reply_root_message_id",'retried_from_workflow_run_id',x."retried_from_workflow_run_id",'team_id',x."team_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")->>'origin_message_id')=NEW.id::text
    AND NOT security.valid_workflow_runs_parents(jsonb_build_object('id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_channel_id',x."origin_channel_id",'origin_message_id',x."origin_message_id",'origin_thread_id',x."origin_thread_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'reply_root_message_id',x."reply_root_message_id",'retried_from_workflow_run_id',x."retried_from_workflow_run_id",'team_id',x."team_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."workflow_runs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_channel_id',x."origin_channel_id",'origin_message_id',x."origin_message_id",'origin_thread_id',x."origin_thread_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'reply_root_message_id',x."reply_root_message_id",'retried_from_workflow_run_id',x."retried_from_workflow_run_id",'team_id',x."team_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")->>'reply_root_message_id')=NEW.id::text
    AND NOT security.valid_workflow_runs_parents(jsonb_build_object('id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_channel_id',x."origin_channel_id",'origin_message_id',x."origin_message_id",'origin_thread_id',x."origin_thread_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'reply_root_message_id',x."reply_root_message_id",'retried_from_workflow_run_id',x."retried_from_workflow_run_id",'team_id',x."team_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_messages_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_messages_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."messages"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_messages_parent_dependents();
CREATE FUNCTION security.recheck_outcome_job_setup_revisions_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."outcome_jobs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('approved_setup_revision_id',x."approved_setup_revision_id",'current_setup_revision_id',x."current_setup_revision_id",'id',x."id",'isolation_state',x."isolation_state",'lead_agent_id',x."lead_agent_id",'organization_id',x."organization_id",'origin_thread_id',x."origin_thread_id",'project_id',x."project_id",'root_run_id',x."root_run_id",'task_id',x."task_id",'team_id',x."team_id")->>'approved_setup_revision_id')=NEW.id::text
    AND NOT security.valid_outcome_jobs_parents(jsonb_build_object('approved_setup_revision_id',x."approved_setup_revision_id",'current_setup_revision_id',x."current_setup_revision_id",'id',x."id",'isolation_state',x."isolation_state",'lead_agent_id',x."lead_agent_id",'organization_id',x."organization_id",'origin_thread_id',x."origin_thread_id",'project_id',x."project_id",'root_run_id',x."root_run_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."outcome_jobs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('approved_setup_revision_id',x."approved_setup_revision_id",'current_setup_revision_id',x."current_setup_revision_id",'id',x."id",'isolation_state',x."isolation_state",'lead_agent_id',x."lead_agent_id",'organization_id',x."organization_id",'origin_thread_id',x."origin_thread_id",'project_id',x."project_id",'root_run_id',x."root_run_id",'task_id',x."task_id",'team_id',x."team_id")->>'current_setup_revision_id')=NEW.id::text
    AND NOT security.valid_outcome_jobs_parents(jsonb_build_object('approved_setup_revision_id',x."approved_setup_revision_id",'current_setup_revision_id',x."current_setup_revision_id",'id',x."id",'isolation_state',x."isolation_state",'lead_agent_id',x."lead_agent_id",'organization_id',x."organization_id",'origin_thread_id',x."origin_thread_id",'project_id',x."project_id",'root_run_id',x."root_run_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."outcome_job_specialists" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_job_id',x."outcome_job_id",'routing_profile_id',x."routing_profile_id",'routing_profile_revision_id',x."routing_profile_revision_id",'setup_revision_id',x."setup_revision_id",'team_id',x."team_id")->>'setup_revision_id')=NEW.id::text
    AND NOT security.valid_outcome_job_specialists_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_job_id',x."outcome_job_id",'routing_profile_id',x."routing_profile_id",'routing_profile_revision_id',x."routing_profile_revision_id",'setup_revision_id',x."setup_revision_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_outcome_job_setup_revisions_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_outcome_job_setup_revisions_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."outcome_job_setup_revisions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_outcome_job_setup_revisions_parent_dependents();
CREATE FUNCTION security.recheck_plans_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."resource_locks" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'plan_id',x."plan_id",'run_id',x."run_id",'team_id',x."team_id")->>'plan_id')=NEW.id::text
    AND NOT security.valid_resource_locks_parents(jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'plan_id',x."plan_id",'run_id',x."run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_plans_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_plans_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."plans"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_plans_parent_dependents();
CREATE FUNCTION security.recheck_plan_steps_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."agent_mailbox_messages" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'team_id',x."team_id",'thread_id',x."thread_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")->>'plan_step_id')=NEW.id::text
    AND NOT security.valid_agent_mailbox_messages_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'team_id',x."team_id",'thread_id',x."thread_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."workflow_runs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_channel_id',x."origin_channel_id",'origin_message_id',x."origin_message_id",'origin_thread_id',x."origin_thread_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'reply_root_message_id',x."reply_root_message_id",'retried_from_workflow_run_id',x."retried_from_workflow_run_id",'team_id',x."team_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")->>'plan_step_id')=NEW.id::text
    AND NOT security.valid_workflow_runs_parents(jsonb_build_object('id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_channel_id',x."origin_channel_id",'origin_message_id',x."origin_message_id",'origin_thread_id',x."origin_thread_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'reply_root_message_id',x."reply_root_message_id",'retried_from_workflow_run_id',x."retried_from_workflow_run_id",'team_id',x."team_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_plan_steps_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_plan_steps_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."plan_steps"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_plan_steps_parent_dependents();
CREATE FUNCTION security.recheck_runs_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."agent_app_connection_requests" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'continuation_run_id',x."continuation_run_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_run_id',x."origin_run_id",'origin_trigger_message_id',x."origin_trigger_message_id",'selected_catalog_entry_id',x."selected_catalog_entry_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'continuation_run_id')=NEW.id::text
    AND NOT security.valid_agent_app_connection_requests_parents(jsonb_build_object('agent_id',x."agent_id",'continuation_run_id',x."continuation_run_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_run_id',x."origin_run_id",'origin_trigger_message_id',x."origin_trigger_message_id",'selected_catalog_entry_id',x."selected_catalog_entry_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_app_connection_requests" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'continuation_run_id',x."continuation_run_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_run_id',x."origin_run_id",'origin_trigger_message_id',x."origin_trigger_message_id",'selected_catalog_entry_id',x."selected_catalog_entry_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'origin_run_id')=NEW.id::text
    AND NOT security.valid_agent_app_connection_requests_parents(jsonb_build_object('agent_id',x."agent_id",'continuation_run_id',x."continuation_run_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_run_id',x."origin_run_id",'origin_trigger_message_id',x."origin_trigger_message_id",'selected_catalog_entry_id',x."selected_catalog_entry_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_cards" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'response_message_id',x."response_message_id",'resumed_by_run_id',x."resumed_by_run_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id",'wait_run_id',x."wait_run_id")->>'resumed_by_run_id')=NEW.id::text
    AND NOT security.valid_agent_cards_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'response_message_id',x."response_message_id",'resumed_by_run_id',x."resumed_by_run_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id",'wait_run_id',x."wait_run_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_cards" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'response_message_id',x."response_message_id",'resumed_by_run_id',x."resumed_by_run_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id",'wait_run_id',x."wait_run_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_agent_cards_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'response_message_id',x."response_message_id",'resumed_by_run_id',x."resumed_by_run_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id",'wait_run_id',x."wait_run_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_cards" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'response_message_id',x."response_message_id",'resumed_by_run_id',x."resumed_by_run_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id",'wait_run_id',x."wait_run_id")->>'wait_run_id')=NEW.id::text
    AND NOT security.valid_agent_cards_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'response_message_id',x."response_message_id",'resumed_by_run_id',x."resumed_by_run_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id",'wait_run_id',x."wait_run_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_delegations" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('continuation_run_id',x."continuation_run_id",'coordinator_agent_id',x."coordinator_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_run_id',x."parent_run_id",'relationship_id',x."relationship_id",'return_thread_id',x."return_thread_id",'target_agent_id',x."target_agent_id",'target_run_id',x."target_run_id",'team_id',x."team_id")->>'continuation_run_id')=NEW.id::text
    AND NOT security.valid_agent_delegations_parents(jsonb_build_object('continuation_run_id',x."continuation_run_id",'coordinator_agent_id',x."coordinator_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_run_id',x."parent_run_id",'relationship_id',x."relationship_id",'return_thread_id',x."return_thread_id",'target_agent_id',x."target_agent_id",'target_run_id',x."target_run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_delegations" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('continuation_run_id',x."continuation_run_id",'coordinator_agent_id',x."coordinator_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_run_id',x."parent_run_id",'relationship_id',x."relationship_id",'return_thread_id',x."return_thread_id",'target_agent_id',x."target_agent_id",'target_run_id',x."target_run_id",'team_id',x."team_id")->>'parent_run_id')=NEW.id::text
    AND NOT security.valid_agent_delegations_parents(jsonb_build_object('continuation_run_id',x."continuation_run_id",'coordinator_agent_id',x."coordinator_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_run_id',x."parent_run_id",'relationship_id',x."relationship_id",'return_thread_id',x."return_thread_id",'target_agent_id',x."target_agent_id",'target_run_id',x."target_run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_delegations" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('continuation_run_id',x."continuation_run_id",'coordinator_agent_id',x."coordinator_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_run_id',x."parent_run_id",'relationship_id',x."relationship_id",'return_thread_id',x."return_thread_id",'target_agent_id',x."target_agent_id",'target_run_id',x."target_run_id",'team_id',x."team_id")->>'target_run_id')=NEW.id::text
    AND NOT security.valid_agent_delegations_parents(jsonb_build_object('continuation_run_id',x."continuation_run_id",'coordinator_agent_id',x."coordinator_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_run_id',x."parent_run_id",'relationship_id',x."relationship_id",'return_thread_id',x."return_thread_id",'target_agent_id',x."target_agent_id",'target_run_id',x."target_run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_handoff_requests" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('brief_message_id',x."brief_message_id",'destination_channel_id',x."destination_channel_id",'destination_thread_id',x."destination_thread_id",'from_agent_id',x."from_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_run_id',x."origin_run_id",'team_id',x."team_id")->>'origin_run_id')=NEW.id::text
    AND NOT security.valid_agent_handoff_requests_parents(jsonb_build_object('brief_message_id',x."brief_message_id",'destination_channel_id',x."destination_channel_id",'destination_thread_id',x."destination_thread_id",'from_agent_id',x."from_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_run_id',x."origin_run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_reminders" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'created_by_run_id',x."created_by_run_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id",'work_id',x."work_id")->>'created_by_run_id')=NEW.id::text
    AND NOT security.valid_agent_reminders_parents(jsonb_build_object('agent_id',x."agent_id",'created_by_run_id',x."created_by_run_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id",'work_id',x."work_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_todos" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('active_run_id',x."active_run_id",'agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'template_id',x."template_id",'thread_id',x."thread_id")->>'active_run_id')=NEW.id::text
    AND NOT security.valid_agent_todos_parents(jsonb_build_object('active_run_id',x."active_run_id",'agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'template_id',x."template_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_todo_templates" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'proposed_by_run_id',x."proposed_by_run_id",'team_id',x."team_id")->>'proposed_by_run_id')=NEW.id::text
    AND NOT security.valid_agent_todo_templates_parents(jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'proposed_by_run_id',x."proposed_by_run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."approval_requests" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_approval_requests_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."browser_personal_access_grants" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'session_id',x."session_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_browser_personal_access_grants_parents(jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'session_id',x."session_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."cloud_browser_sessions" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_browser_id',x."agent_browser_id",'agent_id',x."agent_id",'connection_id',x."connection_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_cloud_browser_sessions_parents(jsonb_build_object('agent_browser_id',x."agent_browser_id",'agent_id',x."agent_id",'connection_id',x."connection_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."connector_usage_events" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_connector_usage_events_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."email_messages" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('conversation_id',x."conversation_id",'id',x."id",'isolation_state',x."isolation_state",'mailbox_id',x."mailbox_id",'organization_id',x."organization_id",'sent_by_run_id',x."sent_by_run_id",'team_id',x."team_id")->>'sent_by_run_id')=NEW.id::text
    AND NOT security.valid_email_messages_parents(jsonb_build_object('conversation_id',x."conversation_id",'id',x."id",'isolation_state',x."isolation_state",'mailbox_id',x."mailbox_id",'organization_id',x."organization_id",'sent_by_run_id',x."sent_by_run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."execution_environment_instances" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'source_authority_fence',x."source_authority_fence",'source_authority_ref',x."source_authority_ref",'team_id',x."team_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_execution_environment_instances_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'source_authority_fence',x."source_authority_fence",'source_authority_ref',x."source_authority_ref",'team_id',x."team_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."executor_availability_candidates" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'capability_revision_id',x."capability_revision_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_executor_availability_candidates_parents(jsonb_build_object('agent_id',x."agent_id",'capability_revision_id',x."capability_revision_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."executor_bindings" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('capability_revision_id',x."capability_revision_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'lease_id',x."lease_id",'organization_id',x."organization_id",'run_id',x."run_id",'session_id',x."session_id",'standing_policy_id',x."standing_policy_id",'team_id',x."team_id",'ticket_work_id',x."ticket_work_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_executor_bindings_parents(jsonb_build_object('capability_revision_id',x."capability_revision_id",'executor_id',x."executor_id",'id',x."id",'isolation_state',x."isolation_state",'lease_id',x."lease_id",'organization_id',x."organization_id",'run_id',x."run_id",'session_id',x."session_id",'standing_policy_id',x."standing_policy_id",'team_id',x."team_id",'ticket_work_id',x."ticket_work_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."executor_conversation_leases" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'launch_run_id',x."launch_run_id",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'launch_run_id')=NEW.id::text
    AND NOT security.valid_executor_conversation_leases_parents(jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'launch_run_id',x."launch_run_id",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."local_inference_attempts" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('binding_id',x."binding_id",'host_id',x."host_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'resource_admission_id',x."resource_admission_id",'run_id',x."run_id",'team_id',x."team_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_local_inference_attempts_parents(jsonb_build_object('binding_id',x."binding_id",'host_id',x."host_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'resource_admission_id',x."resource_admission_id",'run_id',x."run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."outcome_jobs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('approved_setup_revision_id',x."approved_setup_revision_id",'current_setup_revision_id',x."current_setup_revision_id",'id',x."id",'isolation_state',x."isolation_state",'lead_agent_id',x."lead_agent_id",'organization_id',x."organization_id",'origin_thread_id',x."origin_thread_id",'project_id',x."project_id",'root_run_id',x."root_run_id",'task_id',x."task_id",'team_id',x."team_id")->>'root_run_id')=NEW.id::text
    AND NOT security.valid_outcome_jobs_parents(jsonb_build_object('approved_setup_revision_id',x."approved_setup_revision_id",'current_setup_revision_id',x."current_setup_revision_id",'id',x."id",'isolation_state',x."isolation_state",'lead_agent_id',x."lead_agent_id",'organization_id',x."organization_id",'origin_thread_id',x."origin_thread_id",'project_id',x."project_id",'root_run_id',x."root_run_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."outcome_job_access_blocks" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'delegation_id',x."delegation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_job_id',x."outcome_job_id",'run_id',x."run_id",'team_id',x."team_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_outcome_job_access_blocks_parents(jsonb_build_object('agent_id',x."agent_id",'delegation_id',x."delegation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_job_id',x."outcome_job_id",'run_id',x."run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."outcome_job_artifacts" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_job_id',x."outcome_job_id",'produced_by_agent_id',x."produced_by_agent_id",'produced_by_run_id',x."produced_by_run_id",'team_id',x."team_id")->>'produced_by_run_id')=NEW.id::text
    AND NOT security.valid_outcome_job_artifacts_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_job_id',x."outcome_job_id",'produced_by_agent_id',x."produced_by_agent_id",'produced_by_run_id',x."produced_by_run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."outcome_job_setup_revisions" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('approval_card_id',x."approval_card_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_job_id',x."outcome_job_id",'proposed_by_agent_id',x."proposed_by_agent_id",'proposed_by_run_id',x."proposed_by_run_id",'team_id',x."team_id")->>'proposed_by_run_id')=NEW.id::text
    AND NOT security.valid_outcome_job_setup_revisions_parents(jsonb_build_object('approval_card_id',x."approval_card_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_job_id',x."outcome_job_id",'proposed_by_agent_id',x."proposed_by_agent_id",'proposed_by_run_id',x."proposed_by_run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."plans" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'team_id',x."team_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_plans_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."product_integration_runs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_agent_id',x."origin_agent_id",'origin_run_id',x."origin_run_id",'product_slug',x."product_slug",'result_message_id',x."result_message_id",'team_id',x."team_id",'thread_id',x."thread_id",'wake_message_id',x."wake_message_id")->>'origin_run_id')=NEW.id::text
    AND NOT security.valid_product_integration_runs_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_agent_id',x."origin_agent_id",'origin_run_id',x."origin_run_id",'product_slug',x."product_slug",'result_message_id',x."result_message_id",'team_id',x."team_id",'thread_id',x."thread_id",'wake_message_id',x."wake_message_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."resource_locks" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'plan_id',x."plan_id",'run_id',x."run_id",'team_id',x."team_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_resource_locks_parents(jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'plan_id',x."plan_id",'run_id',x."run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."runs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'continuation_of_run_id',x."continuation_of_run_id",'delegation_invocation_id',x."delegation_invocation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_profile_revision_id',x."outcome_profile_revision_id",'restart_of_run_id',x."restart_of_run_id",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id",'trigger_message_id',x."trigger_message_id")->>'continuation_of_run_id')=NEW.id::text
    AND NOT security.valid_runs_parents(jsonb_build_object('agent_id',x."agent_id",'continuation_of_run_id',x."continuation_of_run_id",'delegation_invocation_id',x."delegation_invocation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_profile_revision_id',x."outcome_profile_revision_id",'restart_of_run_id',x."restart_of_run_id",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id",'trigger_message_id',x."trigger_message_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."runs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'continuation_of_run_id',x."continuation_of_run_id",'delegation_invocation_id',x."delegation_invocation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_profile_revision_id',x."outcome_profile_revision_id",'restart_of_run_id',x."restart_of_run_id",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id",'trigger_message_id',x."trigger_message_id")->>'restart_of_run_id')=NEW.id::text
    AND NOT security.valid_runs_parents(jsonb_build_object('agent_id',x."agent_id",'continuation_of_run_id',x."continuation_of_run_id",'delegation_invocation_id',x."delegation_invocation_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'outcome_profile_revision_id',x."outcome_profile_revision_id",'restart_of_run_id',x."restart_of_run_id",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id",'trigger_message_id',x."trigger_message_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."run_checkpoints" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'consumed_by_run_id',x."consumed_by_run_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'consumed_by_run_id')=NEW.id::text
    AND NOT security.valid_run_checkpoints_parents(jsonb_build_object('agent_id',x."agent_id",'consumed_by_run_id',x."consumed_by_run_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."run_checkpoints" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'consumed_by_run_id',x."consumed_by_run_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_run_checkpoints_parents(jsonb_build_object('agent_id',x."agent_id",'consumed_by_run_id',x."consumed_by_run_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'root_message_id',x."root_message_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."run_document_sessions" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'attachment_id',x."attachment_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'override_parent_page_id',x."override_parent_page_id",'override_space_id',x."override_space_id",'page_id',x."page_id",'parent_page_id',x."parent_page_id",'run_id',x."run_id",'space_id',x."space_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_run_document_sessions_parents(jsonb_build_object('agent_id',x."agent_id",'attachment_id',x."attachment_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'override_parent_page_id',x."override_parent_page_id",'override_space_id',x."override_space_id",'page_id',x."page_id",'parent_page_id',x."parent_page_id",'run_id',x."run_id",'space_id',x."space_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."tasks" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'iteration_id',x."iteration_id",'organization_id',x."organization_id",'parent_task_id',x."parent_task_id",'project_id',x."project_id",'run_id',x."run_id",'team_id',x."team_id",'type_id',x."type_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_tasks_parents(jsonb_build_object('agent_id',x."agent_id",'board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'iteration_id',x."iteration_id",'organization_id',x."organization_id",'parent_task_id',x."parent_task_id",'project_id',x."project_id",'run_id',x."run_id",'team_id',x."team_id",'type_id',x."type_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."task_set_attempts" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'item_id',x."item_id",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_task_set_attempts_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'item_id',x."item_id",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."temporary_context_sessions" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_temporary_context_sessions_parents(jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."token_ledger_events" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'local_inference_binding_id',x."local_inference_binding_id",'local_inference_host_id',x."local_inference_host_id",'model_id',x."model_id",'organization_id',x."organization_id",'project_id',x."project_id",'provider_id',x."provider_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_token_ledger_events_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'local_inference_binding_id',x."local_inference_binding_id",'local_inference_host_id',x."local_inference_host_id",'model_id',x."model_id",'organization_id',x."organization_id",'project_id',x."project_id",'provider_id',x."provider_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."tool_calls" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'executor_binding_id',x."executor_binding_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_tool_call_id',x."parent_tool_call_id",'run_id',x."run_id",'team_id',x."team_id")->>'run_id')=NEW.id::text
    AND NOT security.valid_tool_calls_parents(jsonb_build_object('agent_id',x."agent_id",'executor_binding_id',x."executor_binding_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_tool_call_id',x."parent_tool_call_id",'run_id',x."run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."workflow_step_runs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_run_id',x."agent_run_id",'assigned_agent_id',x."assigned_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id")->>'agent_run_id')=NEW.id::text
    AND NOT security.valid_workflow_step_runs_parents(jsonb_build_object('agent_run_id',x."agent_run_id",'assigned_agent_id',x."assigned_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_runs_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_runs_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."runs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_runs_parent_dependents();
CREATE FUNCTION security.recheck_tasks_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."agent_ticket_work" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'policy_id',x."policy_id",'project_id',x."project_id",'started_by_event_id',x."started_by_event_id",'task_id',x."task_id",'team_id',x."team_id",'trigger_id',x."trigger_id")->>'task_id')=NEW.id::text
    AND NOT security.valid_agent_ticket_work_parents(jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'policy_id',x."policy_id",'project_id',x."project_id",'started_by_event_id',x."started_by_event_id",'task_id',x."task_id",'team_id',x."team_id",'trigger_id',x."trigger_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."approval_requests" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id")->>'task_id')=NEW.id::text
    AND NOT security.valid_approval_requests_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."connector_usage_events" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'task_id')=NEW.id::text
    AND NOT security.valid_connector_usage_events_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."outcome_jobs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('approved_setup_revision_id',x."approved_setup_revision_id",'current_setup_revision_id',x."current_setup_revision_id",'id',x."id",'isolation_state',x."isolation_state",'lead_agent_id',x."lead_agent_id",'organization_id',x."organization_id",'origin_thread_id',x."origin_thread_id",'project_id',x."project_id",'root_run_id',x."root_run_id",'task_id',x."task_id",'team_id',x."team_id")->>'task_id')=NEW.id::text
    AND NOT security.valid_outcome_jobs_parents(jsonb_build_object('approved_setup_revision_id',x."approved_setup_revision_id",'current_setup_revision_id',x."current_setup_revision_id",'id',x."id",'isolation_state',x."isolation_state",'lead_agent_id',x."lead_agent_id",'organization_id',x."organization_id",'origin_thread_id',x."origin_thread_id",'project_id',x."project_id",'root_run_id',x."root_run_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."tasks" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'iteration_id',x."iteration_id",'organization_id',x."organization_id",'parent_task_id',x."parent_task_id",'project_id',x."project_id",'run_id',x."run_id",'team_id',x."team_id",'type_id',x."type_id")->>'parent_task_id')=NEW.id::text
    AND NOT security.valid_tasks_parents(jsonb_build_object('agent_id',x."agent_id",'board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'iteration_id',x."iteration_id",'organization_id',x."organization_id",'parent_task_id',x."parent_task_id",'project_id',x."project_id",'run_id',x."run_id",'team_id',x."team_id",'type_id',x."type_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."task_board_placements" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('board_id',x."board_id",'column_id',x."column_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'task_id',x."task_id",'team_id',x."team_id")->>'task_id')=NEW.id::text
    AND NOT security.valid_task_board_placements_parents(jsonb_build_object('board_id',x."board_id",'column_id',x."column_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."task_comments" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'source_id',x."source_id",'task_id',x."task_id",'team_id',x."team_id")->>'task_id')=NEW.id::text
    AND NOT security.valid_task_comments_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'source_id',x."source_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."task_external_assets" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'source_id',x."source_id",'task_comment_id',x."task_comment_id",'task_id',x."task_id",'team_id',x."team_id")->>'task_id')=NEW.id::text
    AND NOT security.valid_task_external_assets_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'source_id',x."source_id",'task_comment_id',x."task_comment_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."task_external_links" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'source_id',x."source_id",'task_id',x."task_id",'team_id',x."team_id")->>'task_id')=NEW.id::text
    AND NOT security.valid_task_external_links_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'source_id',x."source_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."task_label_links" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('isolation_state',x."isolation_state",'label_id',x."label_id",'organization_id',x."organization_id",'task_id',x."task_id",'team_id',x."team_id")->>'task_id')=NEW.id::text
    AND NOT security.valid_task_label_links_parents(jsonb_build_object('isolation_state',x."isolation_state",'label_id',x."label_id",'organization_id',x."organization_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."token_ledger_events" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'local_inference_binding_id',x."local_inference_binding_id",'local_inference_host_id',x."local_inference_host_id",'model_id',x."model_id",'organization_id',x."organization_id",'project_id',x."project_id",'provider_id',x."provider_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'task_id')=NEW.id::text
    AND NOT security.valid_token_ledger_events_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'local_inference_binding_id',x."local_inference_binding_id",'local_inference_host_id',x."local_inference_host_id",'model_id',x."model_id",'organization_id',x."organization_id",'project_id',x."project_id",'provider_id',x."provider_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_tasks_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_tasks_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."tasks"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_tasks_parent_dependents();
CREATE FUNCTION security.recheck_task_comments_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."attachments" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('email_message_id',x."email_message_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'task_comment_id',x."task_comment_id",'task_id',x."task_id",'team_id',x."team_id")->>'task_comment_id')=NEW.id::text
    AND NOT security.valid_attachments_parents(jsonb_build_object('email_message_id',x."email_message_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'task_comment_id',x."task_comment_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."task_external_assets" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'source_id',x."source_id",'task_comment_id',x."task_comment_id",'task_id',x."task_id",'team_id',x."team_id")->>'task_comment_id')=NEW.id::text
    AND NOT security.valid_task_external_assets_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'source_id',x."source_id",'task_comment_id',x."task_comment_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_task_comments_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_task_comments_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."task_comments"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_task_comments_parent_dependents();
CREATE FUNCTION security.recheck_task_events_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."agent_ticket_work" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'policy_id',x."policy_id",'project_id',x."project_id",'started_by_event_id',x."started_by_event_id",'task_id',x."task_id",'team_id',x."team_id",'trigger_id',x."trigger_id")->>'started_by_event_id')=NEW.id::text
    AND NOT security.valid_agent_ticket_work_parents(jsonb_build_object('agent_id',x."agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'policy_id',x."policy_id",'project_id',x."project_id",'started_by_event_id',x."started_by_event_id",'task_id',x."task_id",'team_id',x."team_id",'trigger_id',x."trigger_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_task_events_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_task_events_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."task_events"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_task_events_parent_dependents();
CREATE FUNCTION security.recheck_task_field_definitions_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."board_shared_fields" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('board_id',x."board_id",'field_definition_id',x."field_definition_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'source_organization_id',x."source_organization_id",'team_id',x."team_id")->>'field_definition_id')=NEW.id::text
    AND NOT security.valid_board_shared_fields_parents(jsonb_build_object('board_id',x."board_id",'field_definition_id',x."field_definition_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'source_organization_id',x."source_organization_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_task_field_definitions_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_task_field_definitions_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."task_field_definitions"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_task_field_definitions_parent_dependents();
CREATE FUNCTION security.recheck_task_labels_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."task_label_links" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('isolation_state',x."isolation_state",'label_id',x."label_id",'organization_id',x."organization_id",'task_id',x."task_id",'team_id',x."team_id")->>'label_id')=NEW.id::text
    AND NOT security.valid_task_label_links_parents(jsonb_build_object('isolation_state',x."isolation_state",'label_id',x."label_id",'organization_id',x."organization_id",'task_id',x."task_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_task_labels_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_task_labels_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."task_labels"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_task_labels_parent_dependents();
CREATE FUNCTION security.recheck_task_sets_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."task_set_attempts" x
   WHERE x.isolation_state='active' AND ((SELECT jsonb_build_object('task_set_id',p."task_set_id") FROM public."task_set_items" p WHERE p."id"::text=jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'item_id',x."item_id",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id")->>'item_id' AND p.isolation_state='active')->>'task_set_id')=NEW.id::text
    AND NOT security.valid_task_set_attempts_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'item_id',x."item_id",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_task_sets_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_task_sets_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."task_sets"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_task_sets_parent_dependents();
CREATE FUNCTION security.recheck_task_set_attempts_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."task_set_items" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('current_attempt_id',x."current_attempt_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id")->>'current_attempt_id')=NEW.id::text
    AND NOT security.valid_task_set_items_parents(jsonb_build_object('current_attempt_id',x."current_attempt_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_task_set_attempts_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_task_set_attempts_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."task_set_attempts"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_task_set_attempts_parent_dependents();
CREATE FUNCTION security.recheck_task_set_items_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."task_sets" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('current_item_id',x."current_item_id",'execution_agent_id',x."execution_agent_id",'execution_thread_id',x."execution_thread_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id")->>'current_item_id')=NEW.id::text
    AND NOT security.valid_task_sets_parents(jsonb_build_object('current_item_id',x."current_item_id",'execution_agent_id',x."execution_agent_id",'execution_thread_id',x."execution_thread_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."task_set_attempts" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'item_id',x."item_id",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id")->>'item_id')=NEW.id::text
    AND NOT security.valid_task_set_attempts_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'item_id',x."item_id",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_task_set_items_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_task_set_items_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."task_set_items"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_task_set_items_parent_dependents();
CREATE FUNCTION security.recheck_task_types_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."tasks" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'iteration_id',x."iteration_id",'organization_id',x."organization_id",'parent_task_id',x."parent_task_id",'project_id',x."project_id",'run_id',x."run_id",'team_id',x."team_id",'type_id',x."type_id")->>'type_id')=NEW.id::text
    AND NOT security.valid_tasks_parents(jsonb_build_object('agent_id',x."agent_id",'board_id',x."board_id",'id',x."id",'isolation_state',x."isolation_state",'iteration_id',x."iteration_id",'organization_id',x."organization_id",'parent_task_id',x."parent_task_id",'project_id',x."project_id",'run_id',x."run_id",'team_id',x."team_id",'type_id',x."type_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_task_types_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_task_types_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."task_types"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_task_types_parent_dependents();
CREATE FUNCTION security.recheck_threads_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."agent_cards" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'response_message_id',x."response_message_id",'resumed_by_run_id',x."resumed_by_run_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id",'wait_run_id',x."wait_run_id")->>'thread_id')=NEW.id::text
    AND NOT security.valid_agent_cards_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'response_message_id',x."response_message_id",'resumed_by_run_id',x."resumed_by_run_id",'run_id',x."run_id",'team_id',x."team_id",'thread_id',x."thread_id",'wait_run_id',x."wait_run_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_handoff_requests" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('brief_message_id',x."brief_message_id",'destination_channel_id',x."destination_channel_id",'destination_thread_id',x."destination_thread_id",'from_agent_id',x."from_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_run_id',x."origin_run_id",'team_id',x."team_id")->>'destination_thread_id')=NEW.id::text
    AND NOT security.valid_agent_handoff_requests_parents(jsonb_build_object('brief_message_id',x."brief_message_id",'destination_channel_id',x."destination_channel_id",'destination_thread_id',x."destination_thread_id",'from_agent_id',x."from_agent_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_run_id',x."origin_run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_mailbox_messages" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'team_id',x."team_id",'thread_id',x."thread_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")->>'thread_id')=NEW.id::text
    AND NOT security.valid_agent_mailbox_messages_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'team_id',x."team_id",'thread_id',x."thread_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_triggers" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'scope_board_id',x."scope_board_id",'scope_project_id',x."scope_project_id",'target_channel_id',x."target_channel_id",'target_thread_id',x."target_thread_id",'team_id',x."team_id")->>'target_thread_id')=NEW.id::text
    AND NOT security.valid_agent_triggers_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'scope_board_id',x."scope_board_id",'scope_project_id',x."scope_project_id",'target_channel_id',x."target_channel_id",'target_thread_id',x."target_thread_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."agent_trigger_subject_threads" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('isolation_state',x."isolation_state",'organization_id',x."organization_id",'subject_key',x."subject_key",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_id',x."trigger_id")->>'thread_id')=NEW.id::text
    AND NOT security.valid_agent_trigger_subject_threads_parents(jsonb_build_object('isolation_state',x."isolation_state",'organization_id',x."organization_id",'subject_key',x."subject_key",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_id',x."trigger_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."board_watchers" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'thread_id')=NEW.id::text
    AND NOT security.valid_board_watchers_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."connector_usage_events" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'thread_id')=NEW.id::text
    AND NOT security.valid_connector_usage_events_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."email_conversations" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'mailbox_id',x."mailbox_id",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'thread_id')=NEW.id::text
    AND NOT security.valid_email_conversations_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'mailbox_id',x."mailbox_id",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."product_integration_runs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_agent_id',x."origin_agent_id",'origin_run_id',x."origin_run_id",'product_slug',x."product_slug",'result_message_id',x."result_message_id",'team_id',x."team_id",'thread_id',x."thread_id",'wake_message_id',x."wake_message_id")->>'thread_id')=NEW.id::text
    AND NOT security.valid_product_integration_runs_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'origin_agent_id',x."origin_agent_id",'origin_run_id',x."origin_run_id",'product_slug',x."product_slug",'result_message_id',x."result_message_id",'team_id',x."team_id",'thread_id',x."thread_id",'wake_message_id',x."wake_message_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."run_thread_pending_messages" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'isolation_state',x."isolation_state",'mailbox_message_id',x."mailbox_message_id",'message_id',x."message_id",'organization_id',x."organization_id",'seq',x."seq",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")->>'thread_id')=NEW.id::text
    AND NOT security.valid_run_thread_pending_messages_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'isolation_state',x."isolation_state",'mailbox_message_id',x."mailbox_message_id",'message_id',x."message_id",'organization_id',x."organization_id",'seq',x."seq",'team_id',x."team_id",'thread_id',x."thread_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."thoughts" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'thread_id')=NEW.id::text
    AND NOT security.valid_thoughts_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."token_ledger_events" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'local_inference_binding_id',x."local_inference_binding_id",'local_inference_host_id',x."local_inference_host_id",'model_id',x."model_id",'organization_id',x."organization_id",'project_id',x."project_id",'provider_id',x."provider_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'thread_id')=NEW.id::text
    AND NOT security.valid_token_ledger_events_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'local_inference_binding_id',x."local_inference_binding_id",'local_inference_host_id',x."local_inference_host_id",'model_id',x."model_id",'organization_id',x."organization_id",'project_id',x."project_id",'provider_id',x."provider_id",'run_id',x."run_id",'task_id',x."task_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."user_alerts" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'thread_id')=NEW.id::text
    AND NOT security.valid_user_alerts_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'message_id',x."message_id",'organization_id',x."organization_id",'project_id',x."project_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."user_push_surface_presence" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'root_message_id',x."root_message_id",'team_id',x."team_id",'thread_id',x."thread_id")->>'thread_id')=NEW.id::text
    AND NOT security.valid_user_push_surface_presence_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'root_message_id',x."root_message_id",'team_id',x."team_id",'thread_id',x."thread_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."voice_sessions" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id",'transcript_message_id',x."transcript_message_id",'user_id',x."user_id")->>'thread_id')=NEW.id::text
    AND NOT security.valid_voice_sessions_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id",'transcript_message_id',x."transcript_message_id",'user_id',x."user_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."workflow_runs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_channel_id',x."origin_channel_id",'origin_message_id',x."origin_message_id",'origin_thread_id',x."origin_thread_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'reply_root_message_id',x."reply_root_message_id",'retried_from_workflow_run_id',x."retried_from_workflow_run_id",'team_id',x."team_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")->>'origin_thread_id')=NEW.id::text
    AND NOT security.valid_workflow_runs_parents(jsonb_build_object('id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_channel_id',x."origin_channel_id",'origin_message_id',x."origin_message_id",'origin_thread_id',x."origin_thread_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'reply_root_message_id',x."reply_root_message_id",'retried_from_workflow_run_id',x."retried_from_workflow_run_id",'team_id',x."team_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_threads_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_threads_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."threads"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_threads_parent_dependents();
CREATE FUNCTION security.recheck_tool_calls_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."executor_commands" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('binding_id',x."binding_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'tool_call_id',x."tool_call_id")->>'tool_call_id')=NEW.id::text
    AND NOT security.valid_executor_commands_parents(jsonb_build_object('binding_id',x."binding_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'tool_call_id',x."tool_call_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."tool_calls" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'executor_binding_id',x."executor_binding_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_tool_call_id',x."parent_tool_call_id",'run_id',x."run_id",'team_id',x."team_id")->>'parent_tool_call_id')=NEW.id::text
    AND NOT security.valid_tool_calls_parents(jsonb_build_object('agent_id',x."agent_id",'executor_binding_id',x."executor_binding_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'parent_tool_call_id',x."parent_tool_call_id",'run_id',x."run_id",'team_id',x."team_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_tool_calls_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_tool_calls_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."tool_calls"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_tool_calls_parent_dependents();
CREATE FUNCTION security.recheck_voice_installations_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."voice_device_credentials" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'user_id',x."user_id")->>'installation_id')=NEW.id::text
    AND NOT security.valid_voice_device_credentials_parents(jsonb_build_object('id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'user_id',x."user_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."voice_sessions" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id",'transcript_message_id',x."transcript_message_id",'user_id',x."user_id")->>'installation_id')=NEW.id::text
    AND NOT security.valid_voice_sessions_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'thread_id',x."thread_id",'transcript_message_id',x."transcript_message_id",'user_id',x."user_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_voice_installations_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_voice_installations_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."voice_installations"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_voice_installations_parent_dependents();
CREATE FUNCTION security.recheck_workflow_runs_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."execution_environment_instances" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'source_authority_fence',x."source_authority_fence",'source_authority_ref',x."source_authority_ref",'team_id',x."team_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")->>'workflow_run_id')=NEW.id::text
    AND NOT security.valid_execution_environment_instances_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'source_authority_fence',x."source_authority_fence",'source_authority_ref',x."source_authority_ref",'team_id',x."team_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."workflow_runs" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_channel_id',x."origin_channel_id",'origin_message_id',x."origin_message_id",'origin_thread_id',x."origin_thread_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'reply_root_message_id',x."reply_root_message_id",'retried_from_workflow_run_id',x."retried_from_workflow_run_id",'team_id',x."team_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")->>'retried_from_workflow_run_id')=NEW.id::text
    AND NOT security.valid_workflow_runs_parents(jsonb_build_object('id',x."id",'installation_id',x."installation_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'origin_channel_id',x."origin_channel_id",'origin_message_id',x."origin_message_id",'origin_thread_id',x."origin_thread_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'reply_root_message_id',x."reply_root_message_id",'retried_from_workflow_run_id',x."retried_from_workflow_run_id",'team_id',x."team_id",'trigger_delivery_id',x."trigger_delivery_id",'trigger_id',x."trigger_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."workflow_state_entries" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'workflow_installation_id',x."workflow_installation_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")->>'workflow_run_id')=NEW.id::text
    AND NOT security.valid_workflow_state_entries_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'workflow_installation_id',x."workflow_installation_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_workflow_runs_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_workflow_runs_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."workflow_runs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_workflow_runs_parent_dependents();
CREATE FUNCTION security.recheck_workflow_step_runs_parent_dependents() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,security AS $reverse$
 BEGIN
  IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public."agent_mailbox_messages" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'team_id',x."team_id",'thread_id',x."thread_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")->>'workflow_step_run_id')=NEW.id::text
    AND NOT security.valid_agent_mailbox_messages_parents(jsonb_build_object('channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'plan_id',x."plan_id",'plan_step_id',x."plan_step_id",'team_id',x."team_id",'thread_id',x."thread_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."execution_environment_instances" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'source_authority_fence',x."source_authority_fence",'source_authority_ref',x."source_authority_ref",'team_id',x."team_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")->>'workflow_step_run_id')=NEW.id::text
    AND NOT security.valid_execution_environment_instances_parents(jsonb_build_object('agent_id',x."agent_id",'channel_id',x."channel_id",'id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'project_id',x."project_id",'run_id',x."run_id",'source_authority_fence',x."source_authority_fence",'source_authority_ref',x."source_authority_ref",'team_id',x."team_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."execution_usage_ledger" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('agent_id',x."agent_id",'id',x."id",'instance_id',x."instance_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id",'template_id',x."template_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")->>'workflow_step_run_id')=NEW.id::text
    AND NOT security.valid_execution_usage_ledger_parents(jsonb_build_object('agent_id',x."agent_id",'id',x."id",'instance_id',x."instance_id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'run_id',x."run_id",'team_id',x."team_id",'template_id',x."template_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
IF EXISTS(SELECT 1 FROM public."workflow_state_entries" x
   WHERE x.isolation_state='active' AND (jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'workflow_installation_id',x."workflow_installation_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")->>'workflow_step_run_id')=NEW.id::text
    AND NOT security.valid_workflow_state_entries_parents(jsonb_build_object('id',x."id",'isolation_state',x."isolation_state",'organization_id',x."organization_id",'team_id',x."team_id",'workflow_installation_id',x."workflow_installation_id",'workflow_run_id',x."workflow_run_id",'workflow_step_run_id',x."workflow_step_run_id")) LIMIT 1) THEN
   RAISE EXCEPTION 'Scoped dependent lineage refused' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $reverse$;
 ALTER FUNCTION security.recheck_workflow_step_runs_parent_dependents() OWNER TO nessie_reference_guard_owner;
 REVOKE ALL ON FUNCTION security.recheck_workflow_step_runs_parent_dependents() FROM PUBLIC;
 CREATE CONSTRAINT TRIGGER isolation_111_dependents AFTER UPDATE ON public."workflow_step_runs"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.recheck_workflow_step_runs_parent_dependents();
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."agent_access_credentials" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_access_credentials" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","continuation_run_id","id","isolation_state","message_id","organization_id","origin_run_id","origin_trigger_message_id","selected_catalog_entry_id","team_id","thread_id") ON public."agent_app_connection_requests" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_app_connection_requests" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."agent_authorization_requests" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_authorization_requests" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","channel_id","id","isolation_state","organization_id","principal_user_id","team_id") ON public."agent_bindings" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_bindings" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."agent_browser_logins" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_browser_logins" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."agent_browser_tabs" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_browser_tabs" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","connection_id","id","isolation_state","organization_id","team_id") ON public."agent_browsers" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_browsers" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","channel_id","id","isolation_state","message_id","organization_id","response_message_id","resumed_by_run_id","run_id","team_id","thread_id","wait_run_id") ON public."agent_cards" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_cards" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","isolation_state","organization_id","team_id","user_id") ON public."agent_conversation_suggestions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_conversation_suggestions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","id","isolation_state","organization_id","page_id","role","team_id") ON public."agent_core_documents" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_core_documents" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("continuation_run_id","coordinator_agent_id","id","isolation_state","organization_id","outcome_job_id","parent_run_id","relationship_id","return_thread_id","target_agent_id","target_run_id","team_id") ON public."agent_delegations" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_delegations" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("brief_message_id","destination_channel_id","destination_thread_id","from_agent_id","id","isolation_state","organization_id","origin_run_id","team_id") ON public."agent_handoff_requests" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_handoff_requests" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","host_id","id","isolation_state","organization_id","team_id") ON public."agent_local_inference_bindings" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_local_inference_bindings" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("channel_id","id","isolation_state","organization_id","plan_id","plan_step_id","team_id","thread_id","to_agent_id","workflow_run_id","workflow_step_run_id") ON public."agent_mailbox_messages" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_mailbox_messages" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","channel_id","domain_id","id","isolation_state","organization_id","team_id") ON public."agent_mailboxes" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_mailboxes" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","created_by_run_id","id","isolation_state","organization_id","team_id","thread_id","work_id") ON public."agent_reminders" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_reminders" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."agent_specialist_graph_revisions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_specialist_graph_revisions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("coordinator_agent_id","id","isolation_state","organization_id","specialist_agent_id","team_id") ON public."agent_specialists" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_specialists" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","id","isolation_state","organization_id","policy_id","project_id","started_by_event_id","task_id","team_id","thread_id","trigger_id") ON public."agent_ticket_work" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_ticket_work" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","id","isolation_state","organization_id","proposed_by_run_id","team_id") ON public."agent_todo_templates" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_todo_templates" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("active_run_id","agent_id","id","isolation_state","organization_id","team_id","template_id","thread_id") ON public."agent_todos" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_todos" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id","trigger_id") ON public."agent_trigger_deliveries" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_trigger_deliveries" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("isolation_state","organization_id","subject_key","team_id","thread_id","trigger_id") ON public."agent_trigger_subject_threads" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_trigger_subject_threads" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","id","isolation_state","organization_id","scope_board_id","scope_project_id","target_channel_id","target_thread_id","team_id") ON public."agent_triggers" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agent_triggers" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","owner_user_id","parent_agent_id","routing_profile_id","team_id") ON public."agents" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."agents" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","message_id","organization_id","reminder_message_id","team_id") ON public."announcement_deliveries" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."announcement_deliveries" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","channel_id","id","isolation_state","organization_id","project_id","run_id","task_id","team_id") ON public."approval_requests" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."approval_requests" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("email_message_id","id","isolation_state","knowledge_page_id","message_id","organization_id","task_comment_id","task_id","team_id","uploader_id") ON public."attachments" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."attachments" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."audit_logs" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."audit_logs" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id") ON public."automatic_membership_reconciliations" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."automatic_membership_reconciliations" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."automatic_membership_rules" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."automatic_membership_rules" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("board_id","id","isolation_state","organization_id","team_id") ON public."board_columns" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."board_columns" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("board_id","isolation_state","organization_id","project_id","source_organization_id","team_id") ON public."board_share_publications" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."board_share_publications" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("board_id","field_definition_id","isolation_state","organization_id","project_id","source_organization_id","team_id") ON public."board_shared_fields" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."board_shared_fields" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("board_id","isolation_state","iteration_id","organization_id","project_id","source_organization_id","team_id") ON public."board_shared_iterations" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."board_shared_iterations" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("board_id","isolation_state","organization_id","page_id","project_id","source_organization_id","team_id") ON public."board_shared_resources" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."board_shared_resources" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("board_id","id","isolation_state","organization_id","project_id","team_id") ON public."board_sources" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."board_sources" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."board_watch_notifications" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."board_watch_notifications" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("channel_id","id","isolation_state","organization_id","team_id","thread_id") ON public."board_watchers" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."board_watchers" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","project_id","team_id") ON public."boards" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."boards" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."browser_cookie_imports" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."browser_cookie_imports" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","id","isolation_state","organization_id","run_id","session_id","team_id","thread_id") ON public."browser_personal_access_grants" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."browser_personal_access_grants" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."budget_alerts" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."budget_alerts" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."budget_reservations" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."budget_reservations" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."calls" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."calls" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("channel_id","isolation_state","organization_id","team_id","user_id") ON public."channel_members" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."channel_members" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","project_id","team_id","type","visibility") ON public."channels" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."channels" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."cloud_browser_connections" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."cloud_browser_connections" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_browser_id","agent_id","connection_id","id","isolation_state","organization_id","run_id","team_id","thread_id") ON public."cloud_browser_sessions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."cloud_browser_sessions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("conversation_id","id","isolation_state","message_id","organization_id","team_id") ON public."comms_activities" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_activities" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","owner_user_id","team_id") ON public."comms_connections" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_connections" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_contact_identities" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_contact_identities" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_contact_judgements" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_contact_judgements" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_contact_merges" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_contact_merges" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_contact_record_links" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_contact_record_links" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_contact_suggestions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_contact_suggestions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","merged_into_id","organization_id","team_id") ON public."comms_contacts" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_contacts" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("conversation_id","isolation_state","organization_id","stream_id","team_id") ON public."comms_conversation_streams" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_conversation_streams" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_conversations" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_conversations" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_crm_authorities" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_crm_authorities" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_endpoint_agent_access" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_endpoint_agent_access" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","meta_page_connection_id","organization_id","team_id") ON public."comms_endpoints" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_endpoints" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_events" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_events" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("conversation_id","id","isolation_state","organization_id","reply_to_message_id","stream_id","team_id") ON public."comms_messages" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_messages" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("connection_id","endpoint_id","id","isolation_state","organization_id","team_id") ON public."comms_meta_comments" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_meta_comments" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_meta_connect_sessions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_meta_connect_sessions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_meta_page_connections" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_meta_page_connections" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("connection_id","id","isolation_state","organization_id","team_id") ON public."comms_resources" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_resources" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."comms_streams" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_streams" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("connection_id","id","isolation_state","organization_id","resource_id","team_id") ON public."comms_subscriptions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_subscriptions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("connection_id","id","isolation_state","organization_id","resource_id","team_id") ON public."comms_sync_jobs" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."comms_sync_jobs" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","channel_id","id","isolation_state","organization_id","project_id","run_id","task_id","team_id","thread_id") ON public."connector_usage_events" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."connector_usage_events" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","latest_dataset_id","organization_id","team_id") ON public."dashboard_data_sources" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."dashboard_data_sources" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","source_id","team_id") ON public."dashboard_datasets" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."dashboard_datasets" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."dashboard_deltas" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."dashboard_deltas" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."dashboard_embed_placements" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."dashboard_embed_placements" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."dashboard_grants" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."dashboard_grants" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."dashboard_source_materials" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."dashboard_source_materials" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."dashboard_versions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."dashboard_versions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("dashboard_id","id","isolation_state","organization_id","team_id","widget_id") ON public."dashboard_widget_snapshots" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."dashboard_widget_snapshots" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("dashboard_id","id","isolation_state","organization_id","team_id") ON public."dashboard_widgets" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."dashboard_widgets" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."dashboards" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."dashboards" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."disclosure_grants" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."disclosure_grants" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","mailbox_id","organization_id","team_id","thread_id") ON public."email_conversations" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."email_conversations" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("control_provenance_digest","data_kind","id","isolation_state","organization_id","team_id") ON public."email_domains" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."email_domains" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("conversation_id","id","isolation_state","mailbox_id","organization_id","sent_by_run_id","team_id") ON public."email_messages" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."email_messages" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","channel_id","id","isolation_state","organization_id","project_id","run_id","source_authority_fence","source_authority_ref","team_id","template_id","workflow_run_id","workflow_step_run_id") ON public."execution_environment_instances" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."execution_environment_instances" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("channel_id","id","isolation_state","organization_id","project_id","team_id") ON public."execution_environment_templates" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."execution_environment_templates" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."execution_leases" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."execution_leases" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","id","instance_id","isolation_state","organization_id","run_id","team_id","template_id","workflow_run_id","workflow_step_run_id") ON public."execution_usage_ledger" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."execution_usage_ledger" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."executor_agent_operation_grants" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."executor_agent_operation_grants" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","capability_revision_id","executor_id","id","isolation_state","organization_id","run_id","team_id") ON public."executor_availability_candidates" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."executor_availability_candidates" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("capability_revision_id","executor_id","id","isolation_state","lease_id","organization_id","run_id","session_id","standing_policy_id","team_id","ticket_work_id") ON public."executor_bindings" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."executor_bindings" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("executor_id","id","isolation_state","organization_id","team_id") ON public."executor_capability_revisions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."executor_capability_revisions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("binding_id","id","isolation_state","organization_id","team_id","tool_call_id") ON public."executor_commands" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."executor_commands" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("binding_id","executor_id","id","isolation_state","organization_id","team_id") ON public."executor_continuations" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."executor_continuations" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","executor_id","id","isolation_state","launch_run_id","organization_id","root_message_id","team_id","thread_id") ON public."executor_conversation_leases" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."executor_conversation_leases" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("executor_id","isolation_state","organization_id","session_id","team_id") ON public."executor_host_sessions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."executor_host_sessions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","executor_id","id","isolation_state","organization_id","team_id","user_id") ON public."executor_private_assignments" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."executor_private_assignments" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("executor_id","id","isolation_state","organization_id","run_id","team_id") ON public."executor_sessions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."executor_sessions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","id","isolation_state","organization_id","team_id","trigger_id") ON public."executor_standing_policies" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."executor_standing_policies" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","pairing_owner_user_id","pairing_team_id","team_id") ON public."executors" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."executors" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("connection_id","id","isolation_state","organization_id","owner_user_id","team_id") ON public."gmail_draft_actions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."gmail_draft_actions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("control_provenance_digest","data_kind","id","isolation_state","organization_id","provider_id","team_id") ON public."inference_credential_bindings" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."inference_credential_bindings" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("control_provenance_digest","data_kind","id","isolation_state","organization_id","provider_id","team_id") ON public."inference_models" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."inference_models" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("active_credential_binding_id","control_provenance_digest","data_kind","id","isolation_state","organization_id","team_id") ON public."inference_providers" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."inference_providers" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("attempt_id","id","isolation_state","organization_id","resource_id","run_id","team_id") ON public."inference_resource_admissions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."inference_resource_admissions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("control_provenance_digest","data_kind","id","isolation_state","organization_id","profile_id","team_id") ON public."inference_routing_profile_revisions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."inference_routing_profile_revisions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("control_provenance_digest","current_revision_id","data_kind","id","isolation_state","organization_id","team_id") ON public."inference_routing_profiles" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."inference_routing_profiles" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","project_id","team_id") ON public."iterations" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."iterations" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."knowledge_document_evidence" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."knowledge_document_evidence" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."knowledge_page_annotation_reactions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."knowledge_page_annotation_reactions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("anchor_version_id","id","isolation_state","organization_id","page_id","parent_id","space_id","team_id") ON public."knowledge_page_annotations" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."knowledge_page_annotations" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","page_id","project_id","team_id","version_id") ON public."knowledge_page_chunks" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."knowledge_page_chunks" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."knowledge_page_links" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."knowledge_page_links" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","page_id","space_id","team_id") ON public."knowledge_page_shares" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."knowledge_page_shares" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("attachment_id","id","isolation_state","organization_id","page_id","team_id") ON public."knowledge_page_versions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."knowledge_page_versions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","parent_page_id","project_id","published_version_id","space_id","team_id") ON public."knowledge_pages" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."knowledge_pages" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","project_id","team_id") ON public."knowledge_spaces" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."knowledge_spaces" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("binding_id","host_id","id","isolation_state","organization_id","resource_admission_id","run_id","team_id") ON public."local_inference_attempts" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."local_inference_attempts" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("binding_id","host_id","id","isolation_state","organization_id","team_id") ON public."local_inference_challenges" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."local_inference_challenges" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."local_inference_frames" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."local_inference_frames" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","inference_resource_id","isolation_state","organization_id","team_id") ON public."local_inference_hosts" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."local_inference_hosts" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."local_inference_resources" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."local_inference_resources" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."mailbox_connection_agent_access" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."mailbox_connection_agent_access" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","owner_user_id","team_id") ON public."mailbox_connections" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."mailbox_connections" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("connection_id","id","isolation_state","organization_id","owner_user_id","team_id") ON public."mailbox_send_actions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."mailbox_send_actions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("control_provenance_digest","data_kind","id","isolation_state","organization_id","team_id") ON public."mcp_catalog_entries" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."mcp_catalog_entries" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("catalog_entry_id","id","organization_id") ON public."mcp_catalog_organization_locks" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."mcp_catalog_organization_locks" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."mcp_server_credential_overrides" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."mcp_server_credential_overrides" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("catalog_entry_id","data_kind","isolation_state","organization_id","team_id") ON public."mcp_server_health" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."mcp_server_health" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("catalog_entry_id","id","isolation_state","organization_id","team_id") ON public."mcp_server_instances" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."mcp_server_instances" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."message_basis_scopes" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."message_basis_scopes" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","last_read_message_id","organization_id","root_message_id","team_id") ON public."message_conversation_read_states" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."message_conversation_read_states" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."message_disclosure_sources" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."message_disclosure_sources" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."message_reactions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."message_reactions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","root_message_id","team_id","thread_id") ON public."messages" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."messages" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."model_subscriptions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."model_subscriptions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","delegation_id","id","isolation_state","organization_id","outcome_job_id","run_id","team_id") ON public."outcome_job_access_blocks" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."outcome_job_access_blocks" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","outcome_job_id","produced_by_agent_id","produced_by_run_id","team_id") ON public."outcome_job_artifacts" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."outcome_job_artifacts" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","id","isolation_state","organization_id","planned_agent_id","team_id") ON public."outcome_job_configured_agents" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."outcome_job_configured_agents" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("approval_card_id","id","isolation_state","organization_id","outcome_job_id","proposed_by_agent_id","proposed_by_run_id","team_id") ON public."outcome_job_setup_revisions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."outcome_job_setup_revisions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","outcome_job_id","routing_profile_id","routing_profile_revision_id","setup_revision_id","team_id") ON public."outcome_job_specialists" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."outcome_job_specialists" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("approved_setup_revision_id","current_setup_revision_id","id","isolation_state","lead_agent_id","organization_id","origin_thread_id","project_id","root_run_id","task_id","team_id") ON public."outcome_jobs" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."outcome_jobs" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","id","isolation_state","organization_id","page_id","role","team_id","user_id") ON public."personal_agent_core_overlays" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."personal_agent_core_overlays" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","plan_id","team_id") ON public."plan_steps" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."plan_steps" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","channel_id","id","isolation_state","organization_id","project_id","run_id","team_id") ON public."plans" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."plans" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("channel_id","id","isolation_state","message_id","organization_id","origin_agent_id","origin_run_id","product_slug","result_message_id","team_id","thread_id","wake_message_id") ON public."product_integration_runs" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."product_integration_runs" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."push_deliveries" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."push_deliveries" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."realtime_events" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."realtime_events" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","id","isolation_state","organization_id","plan_id","run_id","team_id") ON public."resource_locks" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."resource_locks" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."run_basis_scopes" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."run_basis_scopes" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."run_checkpoint_disclosure_sources" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."run_checkpoint_disclosure_sources" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","consumed_by_run_id","id","isolation_state","organization_id","root_message_id","run_id","team_id","thread_id") ON public."run_checkpoints" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."run_checkpoints" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","role","run_id","team_id","version_id") ON public."run_core_document_snapshots" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."run_core_document_snapshots" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."run_document_chunks" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."run_document_chunks" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","attachment_id","id","isolation_state","organization_id","override_parent_page_id","override_space_id","page_id","parent_page_id","run_id","space_id","team_id","thread_id") ON public."run_document_sessions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."run_document_sessions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."run_thinking_chunks" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."run_thinking_chunks" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","channel_id","isolation_state","mailbox_message_id","message_id","organization_id","seq","team_id","thread_id","trigger_delivery_id","trigger_id") ON public."run_thread_pending_messages" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."run_thread_pending_messages" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."run_tool_effects" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."run_tool_effects" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","continuation_of_run_id","delegation_invocation_id","id","isolation_state","organization_id","outcome_job_id","outcome_profile_revision_id","principal_user_id","restart_of_run_id","team_id","thread_id","trigger_delivery_id","trigger_id","trigger_message_id") ON public."runs" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."runs" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."scope_disclosure_grants" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."scope_disclosure_grants" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."scoped_settings" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."scoped_settings" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."secret_grants" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."secret_grants" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."secrets" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."secrets" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("connection_id","granted_by_user_id","id","isolation_state","organization_id","team_id") ON public."send_authorization_grants" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."send_authorization_grants" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("isolation_state","organization_id","page_id","snapshot_version_id","team_id") ON public."spreadsheet_heads" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."spreadsheet_heads" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."spreadsheet_op_batches" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."spreadsheet_op_batches" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("attachment_id","id","isolation_state","organization_id","project_id","space_id","team_id","uploader_id") ON public."storage_usage_events" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."storage_usage_events" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("board_id","column_id","isolation_state","organization_id","task_id","team_id") ON public."task_board_placements" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."task_board_placements" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."task_checklists" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."task_checklists" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","source_id","task_id","team_id") ON public."task_comments" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."task_comments" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","task_id","team_id") ON public."task_events" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."task_events" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","source_id","task_comment_id","task_id","team_id") ON public."task_external_assets" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."task_external_assets" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","source_id","task_id","team_id") ON public."task_external_links" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."task_external_links" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","project_id","team_id") ON public."task_field_definitions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."task_field_definitions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("isolation_state","label_id","organization_id","task_id","team_id") ON public."task_label_links" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."task_label_links" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("board_id","id","isolation_state","organization_id","project_id","source_id","team_id") ON public."task_labels" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."task_labels" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","item_id","organization_id","run_id","team_id") ON public."task_set_attempts" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."task_set_attempts" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."task_set_item_revisions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."task_set_item_revisions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("current_attempt_id","id","isolation_state","organization_id","task_set_id","team_id") ON public."task_set_items" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."task_set_items" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."task_set_steps" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."task_set_steps" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("current_item_id","execution_agent_id","execution_thread_id","id","isolation_state","organization_id","team_id") ON public."task_sets" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."task_sets" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("board_id","id","isolation_state","organization_id","project_id","team_id") ON public."task_types" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."task_types" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","board_id","id","isolation_state","iteration_id","organization_id","parent_task_id","project_id","run_id","team_id","type_id") ON public."tasks" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."tasks" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","id","isolation_state","organization_id","run_id","team_id","thread_id") ON public."temporary_context_sessions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."temporary_context_sessions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."thought_disclosure_sources" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."thought_disclosure_sources" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."thought_links" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."thought_links" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."thought_recalls" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."thought_recalls" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("channel_id","id","isolation_state","organization_id","project_id","team_id","thread_id") ON public."thoughts" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."thoughts" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."thread_read_states" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."thread_read_states" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."thread_stream_events" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."thread_stream_events" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","channel_id","id","isolation_state","organization_id","team_id") ON public."threads" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."threads" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","channel_id","id","isolation_state","local_inference_binding_id","local_inference_host_id","model_id","organization_id","project_id","provider_id","run_id","task_id","team_id","thread_id") ON public."token_ledger_events" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."token_ledger_events" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_id","executor_binding_id","id","isolation_state","organization_id","parent_tool_call_id","run_id","team_id") ON public."tool_calls" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."tool_calls" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id","tool_id") ON public."tool_grants" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."tool_grants" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("control_provenance_digest","data_kind","id","isolation_state","organization_id","team_id") ON public."tool_registry_entries" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."tool_registry_entries" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("channel_id","id","isolation_state","message_id","organization_id","project_id","team_id","thread_id") ON public."user_alerts" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."user_alerts" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("isolation_state","organization_id","team_id","user_id") ON public."user_presence" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."user_presence" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("channel_id","id","isolation_state","organization_id","project_id","root_message_id","team_id","thread_id") ON public."user_push_surface_presence" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."user_push_surface_presence" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id") ON public."user_status_rules" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."user_status_rules" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","installation_id","isolation_state","organization_id","team_id","user_id") ON public."voice_device_credentials" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."voice_device_credentials" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","user_id") ON public."voice_installations" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."voice_installations" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("channel_id","id","installation_id","isolation_state","organization_id","team_id","thread_id","transcript_message_id","user_id") ON public."voice_sessions" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."voice_sessions" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("channel_id","id","isolation_state","organization_id","project_id","team_id") ON public."workflow_installations" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."workflow_installations" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","installation_id","isolation_state","organization_id","origin_channel_id","origin_message_id","origin_thread_id","plan_id","plan_step_id","reply_root_message_id","retried_from_workflow_run_id","source_authority_fence","source_authority_ref","team_id","trigger_delivery_id","trigger_id") ON public."workflow_runs" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."workflow_runs" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("id","isolation_state","organization_id","team_id","workflow_installation_id","workflow_run_id","workflow_step_run_id") ON public."workflow_state_entries" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."workflow_state_entries" FOR SELECT TO nessie_reference_guard_owner USING(true);
GRANT SELECT("agent_run_id","assigned_agent_id","id","isolation_state","organization_id","team_id","workflow_run_id") ON public."workflow_step_runs" TO nessie_reference_guard_owner;
CREATE POLICY parent_metadata_read ON public."workflow_step_runs" FOR SELECT TO nessie_reference_guard_owner USING(true);
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('valid_product_integration_runs_parents','enforce_product_integration_runs_parents','valid_board_share_publications_parents','enforce_board_share_publications_parents','valid_board_shared_fields_parents','enforce_board_shared_fields_parents','valid_board_shared_iterations_parents','enforce_board_shared_iterations_parents','valid_board_shared_resources_parents','enforce_board_shared_resources_parents','valid_board_watchers_parents','enforce_board_watchers_parents','valid_board_watch_notifications_parents','enforce_board_watch_notifications_parents','valid_task_board_placements_parents','enforce_task_board_placements_parents','valid_board_sources_parents','enforce_board_sources_parents','valid_task_external_links_parents','enforce_task_external_links_parents','valid_task_labels_parents','enforce_task_labels_parents','valid_task_types_parents','enforce_task_types_parents','valid_task_label_links_parents','enforce_task_label_links_parents','valid_task_comments_parents','enforce_task_comments_parents','valid_task_external_assets_parents','enforce_task_external_assets_parents','valid_threads_parents','enforce_threads_parents','valid_thread_read_states_parents','enforce_thread_read_states_parents','valid_message_conversation_read_states_parents','enforce_message_conversation_read_states_parents','valid_user_alerts_parents','enforce_user_alerts_parents','valid_announcement_deliveries_parents','enforce_announcement_deliveries_parents','valid_thread_stream_events_parents','enforce_thread_stream_events_parents','valid_realtime_events_parents','enforce_realtime_events_parents','valid_user_presence_parents','enforce_user_presence_parents','valid_user_push_surface_presence_parents','enforce_user_push_surface_presence_parents','valid_user_status_rules_parents','enforce_user_status_rules_parents','valid_messages_parents','enforce_messages_parents','valid_message_basis_scopes_parents','enforce_message_basis_scopes_parents','valid_run_checkpoint_disclosure_sources_parents','enforce_run_checkpoint_disclosure_sources_parents','valid_thought_disclosure_sources_parents','enforce_thought_disclosure_sources_parents','valid_message_disclosure_sources_parents','enforce_message_disclosure_sources_parents','valid_disclosure_grants_parents','enforce_disclosure_grants_parents','valid_scope_disclosure_grants_parents','enforce_scope_disclosure_grants_parents','valid_run_basis_scopes_parents','enforce_run_basis_scopes_parents','valid_message_reactions_parents','enforce_message_reactions_parents','valid_agents_parents','enforce_agents_parents','valid_agent_specialists_parents','enforce_agent_specialists_parents','valid_agent_specialist_graph_revisions_parents','enforce_agent_specialist_graph_revisions_parents','valid_agent_delegations_parents','enforce_agent_delegations_parents','valid_outcome_jobs_parents','enforce_outcome_jobs_parents','valid_outcome_job_setup_revisions_parents','enforce_outcome_job_setup_revisions_parents','valid_outcome_job_specialists_parents','enforce_outcome_job_specialists_parents','valid_outcome_job_configured_agents_parents','enforce_outcome_job_configured_agents_parents','valid_outcome_job_access_blocks_parents','enforce_outcome_job_access_blocks_parents','valid_outcome_job_artifacts_parents','enforce_outcome_job_artifacts_parents','valid_inference_providers_parents','enforce_inference_providers_parents','valid_inference_credential_bindings_parents','enforce_inference_credential_bindings_parents','valid_inference_models_parents','enforce_inference_models_parents','valid_inference_routing_profiles_parents','enforce_inference_routing_profiles_parents','valid_inference_routing_profile_revisions_parents','enforce_inference_routing_profile_revisions_parents','valid_agent_bindings_parents','enforce_agent_bindings_parents','valid_runs_parents','enforce_runs_parents','valid_agent_cards_parents','enforce_agent_cards_parents','valid_agent_app_connection_requests_parents','enforce_agent_app_connection_requests_parents','valid_agent_handoff_requests_parents','enforce_agent_handoff_requests_parents','valid_run_checkpoints_parents','enforce_run_checkpoints_parents','valid_run_tool_effects_parents','enforce_run_tool_effects_parents','valid_run_document_sessions_parents','enforce_run_document_sessions_parents','valid_run_document_chunks_parents','enforce_run_document_chunks_parents','valid_run_thinking_chunks_parents','enforce_run_thinking_chunks_parents','valid_run_thread_pending_messages_parents','enforce_run_thread_pending_messages_parents','valid_agent_triggers_parents','enforce_agent_triggers_parents','valid_agent_trigger_subject_threads_parents','enforce_agent_trigger_subject_threads_parents','valid_agent_ticket_work_parents','enforce_agent_ticket_work_parents','valid_agent_reminders_parents','enforce_agent_reminders_parents','valid_plans_parents','enforce_plans_parents','valid_agent_todo_templates_parents','enforce_agent_todo_templates_parents','valid_agent_todos_parents','enforce_agent_todos_parents','valid_plan_steps_parents','enforce_plan_steps_parents','valid_agent_mailbox_messages_parents','enforce_agent_mailbox_messages_parents','valid_workflow_installations_parents','enforce_workflow_installations_parents','valid_workflow_state_entries_parents','enforce_workflow_state_entries_parents','valid_workflow_runs_parents','enforce_workflow_runs_parents','valid_workflow_step_runs_parents','enforce_workflow_step_runs_parents','valid_execution_environment_templates_parents','enforce_execution_environment_templates_parents','valid_execution_environment_instances_parents','enforce_execution_environment_instances_parents','valid_execution_leases_parents','enforce_execution_leases_parents','valid_execution_usage_ledger_parents','enforce_execution_usage_ledger_parents','valid_resource_locks_parents','enforce_resource_locks_parents','valid_tool_registry_entries_parents','enforce_tool_registry_entries_parents','valid_mcp_catalog_entries_parents','enforce_mcp_catalog_entries_parents','valid_mcp_catalog_organization_locks_parents','enforce_mcp_catalog_organization_locks_parents','valid_mcp_server_health_parents','enforce_mcp_server_health_parents','valid_mcp_server_instances_parents','enforce_mcp_server_instances_parents','valid_mcp_server_credential_overrides_parents','enforce_mcp_server_credential_overrides_parents','valid_tool_grants_parents','enforce_tool_grants_parents','valid_temporary_context_sessions_parents','enforce_temporary_context_sessions_parents','valid_tasks_parents','enforce_tasks_parents','valid_task_checklists_parents','enforce_task_checklists_parents','valid_tool_calls_parents','enforce_tool_calls_parents','valid_executors_parents','enforce_executors_parents','valid_executor_host_sessions_parents','enforce_executor_host_sessions_parents','valid_executor_private_assignments_parents','enforce_executor_private_assignments_parents','valid_executor_agent_operation_grants_parents','enforce_executor_agent_operation_grants_parents','valid_executor_sessions_parents','enforce_executor_sessions_parents','valid_executor_bindings_parents','enforce_executor_bindings_parents','valid_executor_conversation_leases_parents','enforce_executor_conversation_leases_parents','valid_executor_availability_candidates_parents','enforce_executor_availability_candidates_parents','valid_executor_standing_policies_parents','enforce_executor_standing_policies_parents','valid_executor_commands_parents','enforce_executor_commands_parents','valid_executor_continuations_parents','enforce_executor_continuations_parents','valid_approval_requests_parents','enforce_approval_requests_parents','valid_audit_logs_parents','enforce_audit_logs_parents','valid_token_ledger_events_parents','enforce_token_ledger_events_parents','valid_budget_alerts_parents','enforce_budget_alerts_parents','valid_budget_reservations_parents','enforce_budget_reservations_parents','valid_connector_usage_events_parents','enforce_connector_usage_events_parents','valid_storage_usage_events_parents','enforce_storage_usage_events_parents','valid_thoughts_parents','enforce_thoughts_parents','valid_knowledge_spaces_parents','enforce_knowledge_spaces_parents','valid_knowledge_pages_parents','enforce_knowledge_pages_parents','valid_spreadsheet_heads_parents','enforce_spreadsheet_heads_parents','valid_spreadsheet_op_batches_parents','enforce_spreadsheet_op_batches_parents','valid_knowledge_page_shares_parents','enforce_knowledge_page_shares_parents','valid_knowledge_page_versions_parents','enforce_knowledge_page_versions_parents','valid_knowledge_document_evidence_parents','enforce_knowledge_document_evidence_parents','valid_agent_core_documents_parents','enforce_agent_core_documents_parents','valid_personal_agent_core_overlays_parents','enforce_personal_agent_core_overlays_parents','valid_run_core_document_snapshots_parents','enforce_run_core_document_snapshots_parents','valid_knowledge_page_chunks_parents','enforce_knowledge_page_chunks_parents','valid_knowledge_page_links_parents','enforce_knowledge_page_links_parents','valid_knowledge_page_annotations_parents','enforce_knowledge_page_annotations_parents','valid_knowledge_page_annotation_reactions_parents','enforce_knowledge_page_annotation_reactions_parents','valid_thought_links_parents','enforce_thought_links_parents','valid_thought_recalls_parents','enforce_thought_recalls_parents','valid_calls_parents','enforce_calls_parents','valid_secrets_parents','enforce_secrets_parents','valid_secret_grants_parents','enforce_secret_grants_parents','valid_attachments_parents','enforce_attachments_parents','valid_push_deliveries_parents','enforce_push_deliveries_parents','valid_comms_connections_parents','enforce_comms_connections_parents','valid_gmail_draft_actions_parents','enforce_gmail_draft_actions_parents','valid_send_authorization_grants_parents','enforce_send_authorization_grants_parents','valid_comms_sync_jobs_parents','enforce_comms_sync_jobs_parents','valid_comms_events_parents','enforce_comms_events_parents','valid_comms_subscriptions_parents','enforce_comms_subscriptions_parents','valid_dashboards_parents','enforce_dashboards_parents','valid_dashboard_data_sources_parents','enforce_dashboard_data_sources_parents','valid_dashboard_datasets_parents','enforce_dashboard_datasets_parents','valid_dashboard_source_materials_parents','enforce_dashboard_source_materials_parents','valid_dashboard_widgets_parents','enforce_dashboard_widgets_parents','valid_dashboard_widget_snapshots_parents','enforce_dashboard_widget_snapshots_parents','valid_dashboard_versions_parents','enforce_dashboard_versions_parents','valid_dashboard_deltas_parents','enforce_dashboard_deltas_parents','valid_dashboard_grants_parents','enforce_dashboard_grants_parents','valid_dashboard_embed_placements_parents','enforce_dashboard_embed_placements_parents','valid_agent_mailboxes_parents','enforce_agent_mailboxes_parents','valid_email_conversations_parents','enforce_email_conversations_parents','valid_email_messages_parents','enforce_email_messages_parents','valid_voice_device_credentials_parents','enforce_voice_device_credentials_parents','valid_voice_sessions_parents','enforce_voice_sessions_parents','valid_model_subscriptions_parents','enforce_model_subscriptions_parents','valid_scoped_settings_parents','enforce_scoped_settings_parents','valid_local_inference_hosts_parents','enforce_local_inference_hosts_parents','valid_agent_local_inference_bindings_parents','enforce_agent_local_inference_bindings_parents','valid_local_inference_challenges_parents','enforce_local_inference_challenges_parents','valid_local_inference_attempts_parents','enforce_local_inference_attempts_parents','valid_local_inference_frames_parents','enforce_local_inference_frames_parents','valid_cloud_browser_connections_parents','enforce_cloud_browser_connections_parents','valid_cloud_browser_sessions_parents','enforce_cloud_browser_sessions_parents','valid_browser_personal_access_grants_parents','enforce_browser_personal_access_grants_parents','valid_browser_cookie_imports_parents','enforce_browser_cookie_imports_parents','valid_agent_browsers_parents','enforce_agent_browsers_parents','valid_agent_browser_tabs_parents','enforce_agent_browser_tabs_parents','valid_agent_browser_logins_parents','enforce_agent_browser_logins_parents','valid_mailbox_connections_parents','enforce_mailbox_connections_parents','valid_mailbox_send_actions_parents','enforce_mailbox_send_actions_parents','valid_mailbox_connection_agent_access_parents','enforce_mailbox_connection_agent_access_parents','valid_automatic_membership_rules_parents','enforce_automatic_membership_rules_parents','valid_automatic_membership_reconciliations_parents','enforce_automatic_membership_reconciliations_parents','valid_agent_authorization_requests_parents','enforce_agent_authorization_requests_parents','valid_agent_access_credentials_parents','enforce_agent_access_credentials_parents','valid_local_inference_resources_parents','enforce_local_inference_resources_parents','valid_inference_resource_admissions_parents','enforce_inference_resource_admissions_parents','valid_task_sets_parents','enforce_task_sets_parents','valid_task_set_items_parents','enforce_task_set_items_parents','valid_task_set_attempts_parents','enforce_task_set_attempts_parents','valid_task_set_item_revisions_parents','enforce_task_set_item_revisions_parents','valid_task_set_steps_parents','enforce_task_set_steps_parents','valid_agent_conversation_suggestions_parents','enforce_agent_conversation_suggestions_parents','valid_comms_endpoints_parents','enforce_comms_endpoints_parents','valid_comms_streams_parents','enforce_comms_streams_parents','valid_comms_conversations_parents','enforce_comms_conversations_parents','valid_comms_conversation_streams_parents','enforce_comms_conversation_streams_parents','valid_comms_messages_parents','enforce_comms_messages_parents','valid_comms_activities_parents','enforce_comms_activities_parents','valid_comms_meta_page_connections_parents','enforce_comms_meta_page_connections_parents','valid_comms_meta_comments_parents','enforce_comms_meta_comments_parents','valid_comms_meta_connect_sessions_parents','enforce_comms_meta_connect_sessions_parents','valid_comms_endpoint_agent_access_parents','enforce_comms_endpoint_agent_access_parents','valid_comms_crm_authorities_parents','enforce_comms_crm_authorities_parents','valid_comms_contacts_parents','enforce_comms_contacts_parents','valid_comms_contact_identities_parents','enforce_comms_contact_identities_parents','valid_comms_contact_record_links_parents','enforce_comms_contact_record_links_parents','valid_comms_contact_suggestions_parents','enforce_comms_contact_suggestions_parents','valid_comms_contact_judgements_parents','enforce_comms_contact_judgements_parents','valid_comms_contact_merges_parents','enforce_comms_contact_merges_parents','valid_agent_trigger_deliveries_parents','enforce_agent_trigger_deliveries_parents','recheck_agents_parent_dependents','recheck_agent_browsers_parent_dependents','recheck_agent_cards_parent_dependents','recheck_agent_delegations_parent_dependents','recheck_agent_local_inference_bindings_parent_dependents','recheck_agent_mailboxes_parent_dependents','recheck_agent_mailbox_messages_parent_dependents','recheck_agent_specialists_parent_dependents','recheck_agent_ticket_work_parent_dependents','recheck_agent_todo_templates_parent_dependents','recheck_agent_triggers_parent_dependents','recheck_agent_trigger_deliveries_parent_dependents','recheck_attachments_parent_dependents','recheck_boards_parent_dependents','recheck_board_columns_parent_dependents','recheck_board_sources_parent_dependents','recheck_channels_parent_dependents','recheck_cloud_browser_sessions_parent_dependents','recheck_comms_connections_parent_dependents','recheck_comms_contacts_parent_dependents','recheck_comms_endpoints_parent_dependents','recheck_comms_messages_parent_dependents','recheck_comms_resources_parent_dependents','recheck_dashboard_datasets_parent_dependents','recheck_dashboard_widgets_parent_dependents','recheck_email_conversations_parent_dependents','recheck_email_messages_parent_dependents','recheck_execution_environment_instances_parent_dependents','recheck_executors_parent_dependents','recheck_executor_bindings_parent_dependents','recheck_executor_capability_revisions_parent_dependents','recheck_executor_conversation_leases_parent_dependents','recheck_executor_sessions_parent_dependents','recheck_executor_standing_policies_parent_dependents','recheck_inference_credential_bindings_parent_dependents','recheck_inference_models_parent_dependents','recheck_inference_resource_admissions_parent_dependents','recheck_inference_routing_profile_revisions_parent_dependents','recheck_iterations_parent_dependents','recheck_knowledge_pages_parent_dependents','recheck_knowledge_page_annotations_parent_dependents','recheck_knowledge_page_versions_parent_dependents','recheck_knowledge_spaces_parent_dependents','recheck_local_inference_hosts_parent_dependents','recheck_mailbox_connections_parent_dependents','recheck_messages_parent_dependents','recheck_outcome_job_setup_revisions_parent_dependents','recheck_plans_parent_dependents','recheck_plan_steps_parent_dependents','recheck_runs_parent_dependents','recheck_tasks_parent_dependents','recheck_task_comments_parent_dependents','recheck_task_events_parent_dependents','recheck_task_field_definitions_parent_dependents','recheck_task_labels_parent_dependents','recheck_task_sets_parent_dependents','recheck_task_set_attempts_parent_dependents','recheck_task_set_items_parent_dependents','recheck_task_types_parent_dependents','recheck_threads_parent_dependents','recheck_tool_calls_parent_dependents','recheck_voice_installations_parent_dependents','recheck_workflow_runs_parent_dependents','recheck_workflow_step_runs_parent_dependents');
SELECT security.record_table_contracts('public',ARRAY['agent_access_credentials','agent_app_connection_requests','agent_authorization_requests','agent_bindings','agent_browser_logins','agent_browser_tabs','agent_browsers','agent_cards','agent_conversation_suggestions','agent_core_documents','agent_delegations','agent_handoff_requests','agent_local_inference_bindings','agent_mailbox_messages','agent_mailboxes','agent_reminders','agent_specialist_graph_revisions','agent_specialists','agent_ticket_work','agent_todo_templates','agent_todos','agent_trigger_deliveries','agent_trigger_subject_threads','agent_triggers','agents','announcement_deliveries','approval_requests','attachments','audit_logs','automatic_membership_reconciliations','automatic_membership_rules','board_columns','board_share_publications','board_shared_fields','board_shared_iterations','board_shared_resources','board_sources','board_watch_notifications','board_watchers','boards','browser_cookie_imports','browser_personal_access_grants','budget_alerts','budget_reservations','calls','channel_members','channels','cloud_browser_connections','cloud_browser_sessions','comms_activities','comms_connections','comms_contact_identities','comms_contact_judgements','comms_contact_merges','comms_contact_record_links','comms_contact_suggestions','comms_contacts','comms_conversation_streams','comms_conversations','comms_crm_authorities','comms_endpoint_agent_access','comms_endpoints','comms_events','comms_messages','comms_meta_comments','comms_meta_connect_sessions','comms_meta_page_connections','comms_resources','comms_streams','comms_subscriptions','comms_sync_jobs','connector_usage_events','dashboard_data_sources','dashboard_datasets','dashboard_deltas','dashboard_embed_placements','dashboard_grants','dashboard_source_materials','dashboard_versions','dashboard_widget_snapshots','dashboard_widgets','dashboards','disclosure_grants','email_conversations','email_domains','email_messages','execution_environment_instances','execution_environment_templates','execution_leases','execution_usage_ledger','executor_agent_operation_grants','executor_availability_candidates','executor_bindings','executor_capability_revisions','executor_commands','executor_continuations','executor_conversation_leases','executor_host_sessions','executor_private_assignments','executor_sessions','executor_standing_policies','executors','gmail_draft_actions','inference_credential_bindings','inference_models','inference_providers','inference_resource_admissions','inference_routing_profile_revisions','inference_routing_profiles','iterations','knowledge_document_evidence','knowledge_page_annotation_reactions','knowledge_page_annotations','knowledge_page_chunks','knowledge_page_links','knowledge_page_shares','knowledge_page_versions','knowledge_pages','knowledge_spaces','local_inference_attempts','local_inference_challenges','local_inference_frames','local_inference_hosts','local_inference_resources','mailbox_connection_agent_access','mailbox_connections','mailbox_send_actions','mcp_catalog_entries','mcp_catalog_organization_locks','mcp_server_credential_overrides','mcp_server_health','mcp_server_instances','message_basis_scopes','message_conversation_read_states','message_disclosure_sources','message_reactions','messages','model_subscriptions','outcome_job_access_blocks','outcome_job_artifacts','outcome_job_configured_agents','outcome_job_setup_revisions','outcome_job_specialists','outcome_jobs','personal_agent_core_overlays','plan_steps','plans','product_integration_runs','push_deliveries','realtime_events','resource_locks','run_basis_scopes','run_checkpoint_disclosure_sources','run_checkpoints','run_core_document_snapshots','run_document_chunks','run_document_sessions','run_thinking_chunks','run_thread_pending_messages','run_tool_effects','runs','scope_disclosure_grants','scoped_settings','secret_grants','secrets','send_authorization_grants','spreadsheet_heads','spreadsheet_op_batches','storage_usage_events','task_board_placements','task_checklists','task_comments','task_events','task_external_assets','task_external_links','task_field_definitions','task_label_links','task_labels','task_set_attempts','task_set_item_revisions','task_set_items','task_set_steps','task_sets','task_types','tasks','temporary_context_sessions','thought_disclosure_sources','thought_links','thought_recalls','thoughts','thread_read_states','thread_stream_events','threads','token_ledger_events','tool_calls','tool_grants','tool_registry_entries','user_alerts','user_presence','user_push_surface_presence','user_status_rules','voice_device_credentials','voice_installations','voice_sessions','workflow_installations','workflow_runs','workflow_state_entries','workflow_step_runs']);
