-- Stable subject references are never duplicate UOA membership authority.
CREATE OR REPLACE FUNCTION security.valid_agents_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'parent_agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."id"::text=r->>'parent_agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'avatar_attachment_id' IS NULL OR EXISTS(SELECT 1 FROM public."attachments" t WHERE t."id"::text=r->>'avatar_attachment_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'routing_profile_id' IS NULL OR EXISTS(SELECT 1 FROM public."inference_routing_profiles" t WHERE t."id"::text=r->>'routing_profile_id' AND t.isolation_state='active' AND (((t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id' AND t.data_kind IN ('TEAM_PROFILE')) OR (t.data_kind IN ('ORG_ROUTING_POLICY') AND t.control_provenance_digest ~ '^[0-9a-f]{64}$' AND t."team_id" IS NULL AND (t."organization_id" IS NULL OR t."organization_id"::text=r->>'organization_id'))))))) AND
  ((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'owner_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'owner_user_id'))) AND
  ((r->>'model_subscription_id' IS NULL OR EXISTS(SELECT 1 FROM public."model_subscriptions" t WHERE t."id"::text=r->>'model_subscription_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'local_inference_binding_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_local_inference_bindings" t WHERE t."id"::text=r->>'local_inference_binding_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
CREATE OR REPLACE FUNCTION security.valid_model_subscriptions_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
CREATE OR REPLACE FUNCTION security.valid_scoped_settings_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'updated_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'updated_by_user_id'))) AND
  ((r->>'data_kind' NOT IN ('TEAM_SETTING_OR_PERSON_TEAM_SETTING') OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))),false)
$references$;
CREATE OR REPLACE FUNCTION security.valid_cloud_browser_connections_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'project_id' IS NULL OR EXISTS(SELECT 1 FROM public."projects" t WHERE t."id"::text=r->>'project_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
CREATE OR REPLACE FUNCTION security.valid_browser_personal_access_grants_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  ((r->>'organization_id' IS NULL OR r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'run_id' IS NULL OR r->>'agent_id' IS NULL OR r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."runs" t WHERE t."id"::text=r->>'run_id' AND t."agent_id"::text=r->>'agent_id' AND t."thread_id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'session_id' IS NULL OR EXISTS(SELECT 1 FROM public."cloud_browser_sessions" t WHERE t."id"::text=r->>'session_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
CREATE OR REPLACE FUNCTION security.valid_browser_cookie_imports_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'actor_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'actor_id'))) AND
  ((r->>'organization_id' IS NULL OR r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'thread_id' IS NULL OR EXISTS(SELECT 1 FROM public."threads" t WHERE t."id"::text=r->>'thread_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR r->>'executor_id' IS NULL OR EXISTS(SELECT 1 FROM public."executors" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'executor_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
CREATE OR REPLACE FUNCTION security.valid_agent_browsers_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'organization_id' IS NULL OR r->>'agent_id' IS NULL OR EXISTS(SELECT 1 FROM public."agents" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'agent_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'organization_id' IS NULL OR r->>'connection_id' IS NULL OR EXISTS(SELECT 1 FROM public."cloud_browser_connections" t WHERE t."organization_id"::text=r->>'organization_id' AND t."id"::text=r->>'connection_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'principal_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'principal_user_id'))) AND
  ((r->>'handed_back_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'handed_back_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
CREATE OR REPLACE FUNCTION security.valid_agent_browser_logins_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'agent_browser_id' IS NULL OR EXISTS(SELECT 1 FROM public."agent_browsers" t WHERE t."id"::text=r->>'agent_browser_id' AND t.isolation_state='active' AND (t."organization_id"::text=r->>'organization_id' AND t."team_id"::text=r->>'team_id')))) AND
  ((r->>'user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
CREATE OR REPLACE FUNCTION security.valid_mailbox_connections_references(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $references$
 SELECT COALESCE(((r->>'organization_id' IS NULL OR EXISTS(SELECT 1 FROM public."organizations" t WHERE t."id"::text=r->>'organization_id' AND t.id::text=r->>'organization_id'))) AND
  ((r->>'team_id' IS NULL OR EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed))) AND
  ((r->>'owner_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'owner_user_id'))) AND
  ((r->>'created_by_user_id' IS NULL OR EXISTS(SELECT 1 FROM public."users" t WHERE t."id"::text=r->>'created_by_user_id'))) AND
  (EXISTS(SELECT 1 FROM public."teams" t WHERE t."id"::text=r->>'team_id' AND t.id::text=r->>'team_id' AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)),false)
$references$;
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('valid_agents_references','valid_model_subscriptions_references','valid_scoped_settings_references','valid_cloud_browser_connections_references','valid_browser_personal_access_grants_references','valid_browser_cookie_imports_references','valid_agent_browsers_references','valid_agent_browser_logins_references','valid_mailbox_connections_references') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
