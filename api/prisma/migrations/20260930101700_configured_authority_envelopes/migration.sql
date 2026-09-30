-- Original source capture is separate from configuration generation and scheduling progress.
ALTER TABLE public."agent_ticket_work" ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;
CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public."agent_ticket_work" FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('agent_id','task_id','project_id','thread_id','policy_id','executor_id','started_by_user_id','trigger_id','ended_at','ended_reason');
ALTER TABLE public."gmail_draft_actions" ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;
CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public."gmail_draft_actions" FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('owner_user_id','connection_id','provider_draft_id','provider_thread_id','content_fingerprint','revision','message_id','send_after');
ALTER TABLE public."dashboard_data_sources" ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;
CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public."dashboard_data_sources" FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('kind','origin','path','query_params','credential_ref','credential_mode','credential_header','authority_user_id','access_mode','transform','output_columns','refresh_mode','interval_minutes','cache_ttl_seconds','created_by_type','created_by','archived_at');
ALTER TABLE public."board_sources" ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;
CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public."board_sources" FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('board_id','project_id','connection_id','provider','container','container_key','write_mode','state_mapping','field_mappings','sync_window_days','created_by_user_id');
ALTER TABLE public."comms_connections" ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;
CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public."comms_connections" FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('owner_user_id','provider','external_tenant_id','external_user_id','status','granted_scopes','requested_capabilities','disabled_capabilities','provider_account_id');
ALTER TABLE public."comms_endpoints" ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;
CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public."comms_endpoints" FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('provider','external_account_id','status','mailbox_connection_id','monitor_user_id','sender_activated_by_user_id','meta_page_connection_id','room_channel_id');
ALTER TABLE public."comms_meta_page_connections" ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;
CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public."comms_meta_page_connections" FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('page_id','instagram_account_id','status','granted_scopes','page_tasks','connected_by_user_id');
ALTER TABLE public."product_integration_runs" ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;
CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public."product_integration_runs" FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('product_slug','requested_by_user_id','connector_id','channel_id','thread_id','origin_kind','origin_agent_id','origin_run_id','origin_tool_call_id','principal_user_id','uoa_identity','input_json','source_scopes','disclosure_sources','scope_json');
ALTER TABLE public."product_team_enablements" ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;
CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public."product_team_enablements" FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('product_slug','enabled','external_org_id','external_team_id','configured_by_user_id','metadata_json');
ALTER TABLE public."executor_standing_policies" ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;
CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public."executor_standing_policies" FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('author_user_id','trigger_id','agent_id','host_profile','trigger_digest','pinned_terms','author_origin','confirmed_at','ended_at','ended_by_user_id');
ALTER TABLE public."mailbox_send_actions" ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;
CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public."mailbox_send_actions" FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('owner_user_id','connection_id','client_request_id','content_fingerprint','message_id');
ALTER TABLE public."agent_triggers" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."agent_triggers" ADD CONSTRAINT "iso_agent_triggers_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."workflow_installations" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."workflow_installations" ADD CONSTRAINT "iso_workflow_installations_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."outcome_jobs" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."outcome_jobs" ADD CONSTRAINT "iso_outcome_jobs_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."task_sets" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."task_sets" ADD CONSTRAINT "iso_task_sets_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."agent_todos" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."agent_todos" ADD CONSTRAINT "iso_agent_todos_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."agent_reminders" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."agent_reminders" ADD CONSTRAINT "iso_agent_reminders_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."agent_ticket_work" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."agent_ticket_work" ADD CONSTRAINT "iso_agent_ticket_work_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."gmail_draft_actions" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."gmail_draft_actions" ADD CONSTRAINT "iso_gmail_draft_actions_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."dashboard_data_sources" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."dashboard_data_sources" ADD CONSTRAINT "iso_dashboard_data_sources_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."board_sources" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."board_sources" ADD CONSTRAINT "iso_board_sources_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."comms_connections" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."comms_connections" ADD CONSTRAINT "iso_comms_connections_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."comms_endpoints" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."comms_endpoints" ADD CONSTRAINT "iso_comms_endpoints_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."comms_meta_page_connections" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."comms_meta_page_connections" ADD CONSTRAINT "iso_comms_meta_page_connections_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."product_integration_runs" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."product_integration_runs" ADD CONSTRAINT "iso_product_integration_runs_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."product_team_enablements" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."product_team_enablements" ADD CONSTRAINT "iso_product_team_enablements_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."executor_standing_policies" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."executor_standing_policies" ADD CONSTRAINT "iso_executor_standing_policies_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."mailbox_send_actions" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."mailbox_send_actions" ADD CONSTRAINT "iso_mailbox_send_actions_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."agent_delegations" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."agent_delegations" ADD CONSTRAINT "iso_agent_delegations_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."agent_trigger_deliveries" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."agent_trigger_deliveries" ADD CONSTRAINT "iso_agent_trigger_deliveries_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."agent_mailbox_messages" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."agent_mailbox_messages" ADD CONSTRAINT "iso_agent_mailbox_messages_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."run_thread_pending_messages" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."run_thread_pending_messages" ADD CONSTRAINT "iso_run_thread_pending_messages_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."comms_subscriptions" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."comms_subscriptions" ADD CONSTRAINT "iso_comms_subscriptions_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
ALTER TABLE public."comms_contact_identities" ADD COLUMN source_authority_ref uuid, ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public."comms_contact_identities" ADD CONSTRAINT "iso_comms_contact_identities_source_envelope" CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL) AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
CREATE FUNCTION security.guard_source_envelope() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $source$
DECLARE incoming jsonb := to_jsonb(NEW); previous jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.source_authority_ref IS NULL THEN RETURN NEW; END IF;
  IF TG_ARGV[0]='anchor' THEN
   RAISE EXCEPTION 'Configured source requires fixed capture after creation' USING ERRCODE='23514';
  END IF;
  IF to_regprocedure('security.source_snapshot_permitted(text,jsonb)') IS NULL THEN
   RAISE EXCEPTION 'Source snapshot proof is missing' USING ERRCODE='42501';
  END IF;
  IF NOT security.source_snapshot_permitted(TG_TABLE_NAME,incoming) THEN
   RAISE EXCEPTION 'Source snapshot refused' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
 END IF;
 previous := to_jsonb(OLD);
 IF incoming->'source_authority_ref' IS NOT DISTINCT FROM previous->'source_authority_ref'
  AND incoming->'source_authority_fence' IS NOT DISTINCT FROM previous->'source_authority_fence' THEN RETURN NEW; END IF;
 IF TG_ARGV[0]<>'anchor' OR NOT pg_has_role(session_user,'nessie_auth_control','MEMBER')
  OR incoming-ARRAY['source_authority_ref','source_authority_fence']
    IS DISTINCT FROM previous-ARRAY['source_authority_ref','source_authority_fence'] THEN
  RAISE EXCEPTION 'Source snapshot is immutable' USING ERRCODE='23514';
 END IF;
 IF to_regprocedure('security.auth_source_capture_permitted(text,jsonb,jsonb)') IS NULL THEN
  RAISE EXCEPTION 'Source capture authority is missing' USING ERRCODE='42501';
 END IF;
 IF NOT security.auth_source_capture_permitted(TG_TABLE_NAME,previous,incoming) THEN
  RAISE EXCEPTION 'Source capture refused' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $source$;
ALTER FUNCTION security.guard_source_envelope() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.guard_source_envelope() FROM PUBLIC;

CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."agent_triggers" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('anchor');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."workflow_installations" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('anchor');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."outcome_jobs" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('anchor');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."task_sets" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('anchor');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."agent_todos" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('anchor');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."agent_reminders" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('anchor');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."agent_ticket_work" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('anchor');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."gmail_draft_actions" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('anchor');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."dashboard_data_sources" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('anchor');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."board_sources" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('anchor');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."comms_connections" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('anchor');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."comms_endpoints" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('anchor');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."comms_meta_page_connections" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('anchor');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."product_integration_runs" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('anchor');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."product_team_enablements" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('anchor');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."executor_standing_policies" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('anchor');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."mailbox_send_actions" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('anchor');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."agent_delegations" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('snapshot');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."agent_trigger_deliveries" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('snapshot');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."agent_mailbox_messages" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('snapshot');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."run_thread_pending_messages" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('snapshot');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."comms_subscriptions" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('snapshot');
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public."comms_contact_identities" FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('snapshot');
CREATE OR REPLACE FUNCTION security.guard_content_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $owner$
DECLARE scope jsonb; row_data jsonb := to_jsonb(NEW); previous jsonb;
  org_column text := TG_ARGV[0]; team_column text := TG_ARGV[1]; default_kind text := TG_ARGV[2];
BEGIN
  -- Explicit offline migration role only; never an application/system GUC.
  IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' THEN
    previous := to_jsonb(OLD);
    IF row_data->org_column IS DISTINCT FROM previous->org_column
      OR row_data->team_column IS DISTINCT FROM previous->team_column
      OR row_data->'isolation_state' IS DISTINCT FROM previous->'isolation_state'
      OR row_data->'data_kind' IS DISTINCT FROM previous->'data_kind'
      OR row_data->'control_provenance_digest' IS DISTINCT FROM previous->'control_provenance_digest' THEN
      RAISE EXCEPTION 'Immutable isolation ownership' USING ERRCODE='23514';
    END IF;
  END IF;
  IF current_user='nessie_dispatch_broker_owner' AND TG_TABLE_SCHEMA='public'
    AND TG_TABLE_NAME='queue_jobs' AND TG_OP='UPDATE' THEN
    IF to_regprocedure('security.dispatch_queue_transition_permitted(jsonb,jsonb)') IS NULL THEN
      RAISE EXCEPTION 'Dispatch transition authority is missing' USING ERRCODE='42501';
    END IF;
    IF NOT security.dispatch_queue_transition_permitted(previous,row_data) THEN
      RAISE EXCEPTION 'Dispatch transition refused' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  IF current_user='nessie_policy_broker_owner' AND TG_TABLE_SCHEMA='public'
    AND TG_OP IN ('INSERT','UPDATE') AND ((TG_TABLE_NAME='inference_providers' AND row_data->>'data_kind'='ORG_PROVIDER_POLICY') OR (TG_TABLE_NAME='inference_credential_bindings' AND row_data->>'data_kind'='ORG_BROKER_CREDENTIAL') OR (TG_TABLE_NAME='inference_models' AND row_data->>'data_kind'='ORG_MODEL_POLICY') OR (TG_TABLE_NAME='inference_routing_profiles' AND row_data->>'data_kind'='ORG_ROUTING_POLICY') OR (TG_TABLE_NAME='inference_routing_profile_revisions' AND row_data->>'data_kind'='ORG_POLICY_REVISION') OR (TG_TABLE_NAME='policy_rules' AND row_data->>'data_kind'='ORG_ACCESS_POLICY') OR (TG_TABLE_NAME='policy_bindings' AND row_data->>'data_kind'='ORG_ACCESS_BINDING') OR (TG_TABLE_NAME='budgets' AND row_data->>'data_kind'='ORG_CAP_POLICY') OR (TG_TABLE_NAME='model_pricing_profiles' AND row_data->>'data_kind'='APPROVED_RATE_POLICY') OR (TG_TABLE_NAME='email_domains' AND row_data->>'data_kind'='ORG_DOMAIN_AUTHORITY') OR (TG_TABLE_NAME='scoped_settings' AND row_data->>'data_kind'='ORG_ACCESS_SETTING') OR (TG_TABLE_NAME='local_inference_policy_versions' AND row_data->>'data_kind'='ORG_POLICY_VERSION')) THEN
    IF row_data->>team_column IS NOT NULL OR row_data->>'control_provenance_digest' !~ '^[0-9a-f]{64}$'
      OR row_data->>'control_provenance_digest' IS NULL
      OR to_regprocedure('security.policy_control_write_permitted(text,text,jsonb,jsonb)') IS NULL THEN
      RAISE EXCEPTION 'Control branch proof is missing' USING ERRCODE='42501';
    END IF;
    IF NOT security.policy_control_write_permitted(TG_TABLE_NAME,TG_OP,COALESCE(previous,'{}'::jsonb),row_data) THEN
      RAISE EXCEPTION 'Control branch refused' USING ERRCODE='42501';
    END IF;
    IF TG_OP='INSERT' THEN NEW := jsonb_populate_record(NEW,row_data || '{"isolation_state":"active"}'::jsonb); END IF;
    RETURN NEW;
  END IF;
  IF current_user='nessie_descriptor_broker_owner' AND TG_TABLE_SCHEMA='public'
    AND TG_OP IN ('INSERT','UPDATE') AND ((TG_TABLE_NAME='tool_registry_entries' AND row_data->>'data_kind'='PLATFORM_DESCRIPTOR') OR (TG_TABLE_NAME='mcp_catalog_entries' AND row_data->>'data_kind'='PLATFORM_DESCRIPTOR') OR (TG_TABLE_NAME='mcp_server_health' AND row_data->>'data_kind'='PUBLIC_DESCRIPTOR_HEALTH') OR (TG_TABLE_NAME='mcp_oauth_clients' AND row_data->>'data_kind'='ISSUER_REGISTRATION')) THEN
    IF row_data->>team_column IS NOT NULL OR row_data->>'control_provenance_digest' !~ '^[0-9a-f]{64}$'
      OR row_data->>'control_provenance_digest' IS NULL
      OR to_regprocedure('security.descriptor_control_write_permitted(text,text,jsonb,jsonb)') IS NULL THEN
      RAISE EXCEPTION 'Control branch proof is missing' USING ERRCODE='42501';
    END IF;
    IF NOT security.descriptor_control_write_permitted(TG_TABLE_NAME,TG_OP,COALESCE(previous,'{}'::jsonb),row_data) THEN
      RAISE EXCEPTION 'Control branch refused' USING ERRCODE='42501';
    END IF;
    IF TG_OP='INSERT' THEN NEW := jsonb_populate_record(NEW,row_data || '{"isolation_state":"active"}'::jsonb); END IF;
    RETURN NEW;
  END IF;
  IF current_user='nessie_auth_broker_owner' AND TG_TABLE_SCHEMA='public' AND TG_OP='UPDATE'
    AND TG_TABLE_NAME IN ('agent_triggers','workflow_installations','outcome_jobs','task_sets','agent_todos','agent_reminders','agent_ticket_work','gmail_draft_actions','dashboard_data_sources','board_sources','comms_connections','comms_endpoints','comms_meta_page_connections','product_integration_runs','product_team_enablements','executor_standing_policies','mailbox_send_actions')
    AND row_data-ARRAY['source_authority_ref','source_authority_fence']
      IS NOT DISTINCT FROM previous-ARRAY['source_authority_ref','source_authority_fence'] THEN
    IF to_regprocedure('security.auth_source_capture_permitted(text,jsonb,jsonb)') IS NULL THEN
      RAISE EXCEPTION 'Source capture authority is missing' USING ERRCODE='42501';
    END IF;
    IF NOT security.auth_source_capture_permitted(TG_TABLE_NAME,previous,row_data) THEN
      RAISE EXCEPTION 'Source capture refused' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  scope := security.require_team_scope();
  IF (row_data->>org_column IS NOT NULL AND row_data->>org_column<>scope->>'organizationId')
    OR (row_data->>team_column IS NOT NULL AND row_data->>team_column<>scope->>'teamId') THEN
    RAISE EXCEPTION 'Owner mismatch' USING ERRCODE='23514';
  END IF;
  IF default_kind<>'' AND row_data->>'data_kind' IS NOT NULL AND row_data->>'data_kind'<>default_kind THEN
    RAISE EXCEPTION 'Serving writes require the private kind' USING ERRCODE='23514';
  END IF;
  IF row_data->>'control_provenance_digest' IS NOT NULL THEN
    RAISE EXCEPTION 'Serving writes cannot supply control provenance' USING ERRCODE='23514';
  END IF;
  row_data := row_data || jsonb_build_object(org_column,scope->>'organizationId',team_column,scope->>'teamId','isolation_state','active');
  IF default_kind<>'' THEN row_data := row_data || jsonb_build_object('data_kind',default_kind); END IF;
  NEW := jsonb_populate_record(NEW,row_data);
  RETURN NEW;
END $owner$;

REVOKE ALL ON FUNCTION security.guard_content_owner() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.guard_content_owner() TO nessie_runtime,nessie_dispatch_broker_owner,
 nessie_auth_broker_owner,nessie_policy_broker_owner,nessie_descriptor_broker_owner;
CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public.local_inference_policy_versions
 FOR EACH ROW EXECUTE FUNCTION security.guard_content_owner('organization_id','','');
INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('guard_source_envelope');
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('guard_content_owner') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
CREATE OR REPLACE FUNCTION security.check_closed_catalogue(expected_class text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path=pg_catalog,security AS $catalogue$
BEGIN
  IF NOT security.check_serving_role(expected_class) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    LEFT JOIN security.protected_catalogue r ON r.schema_name=n.nspname AND r.object_name=c.relname
      AND r.object_kind=CASE WHEN c.relkind='S' THEN 'sequence' ELSE 'table' END
    WHERE n.nspname IN ('public','security') AND c.relkind IN ('r','p','S','v','m','f') AND c.relname<>'_prisma_migrations'
      AND (r.object_name IS NULL OR r.definition_digest IS DISTINCT FROM security.table_contract_digest(c.oid)
        OR r.structure_digest IS DISTINCT FROM security.table_structure_digest(c.oid)
        OR (c.relkind IN ('r','p') AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity)))) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM security.protected_catalogue r LEFT JOIN pg_namespace n ON n.nspname=r.schema_name
    LEFT JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=r.object_name
    WHERE r.object_kind IN ('table','sequence') AND c.oid IS NULL) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    LEFT JOIN security.protected_catalogue r ON r.schema_name=n.nspname AND r.object_name=p.proname
      AND r.object_kind='function' AND r.signature=p.proargtypes::text
    WHERE n.nspname IN ('public','security') AND NOT EXISTS(SELECT 1 FROM pg_depend d JOIN pg_extension e ON e.oid=d.refobjid
      JOIN security.protected_catalogue x ON x.object_kind='extension' AND x.object_name=e.extname AND x.definition_digest=e.extversion
      WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
    AND (r.object_name IS NULL OR r.definition_digest IS DISTINCT FROM security.function_contract_digest(p.oid)
      OR r.privilege_digest IS DISTINCT FROM encode(public.digest(COALESCE(p.proacl::text,'') || ':' || p.proowner::text,'sha256'),'hex'))) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_extension e LEFT JOIN security.protected_catalogue r ON r.object_kind='extension' AND r.object_name=e.extname
    WHERE e.extname<>'plpgsql' AND (r.object_name IS NULL OR r.definition_digest<>e.extversion)) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('nessie_data_owner','nessie_scope_verifier','nessie_runtime','nessie_auth_control',
    'nessie_policy_control','nessie_dispatch_control','nessie_descriptor_control','nessie_budget_predicate_owner','nessie_directory_asset_owner',
    'nessie_audit_integrity','nessie_auth_broker_owner','nessie_policy_broker_owner','nessie_dispatch_broker_owner',
    'nessie_descriptor_broker_owner','nessie_catalogue_guard','nessie_audit_anchor_owner','nessie_reference_guard_owner')
    AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN RETURN false; END IF;
  IF has_table_privilege(session_user,'public._prisma_migrations','SELECT')
    OR has_table_privilege(session_user,'security.scope_signing_keys','SELECT') THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('public','security','pg_catalog','information_schema')
    AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%' AND c.relkind IN ('r','p','v','m','f')
    AND has_table_privilege(session_user,c.oid,'SELECT,INSERT,UPDATE,DELETE')) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname NOT IN ('public','security','pg_catalog','information_schema')
      AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%'
      AND has_function_privilege(session_user,p.oid,'EXECUTE')
      AND NOT EXISTS(SELECT 1 FROM pg_depend d JOIN pg_extension e ON e.oid=d.refobjid
        JOIN security.protected_catalogue r ON r.object_kind='extension' AND r.object_name=e.extname
          AND r.definition_digest=e.extversion WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e'))
    THEN RETURN false; END IF;
  RETURN true;
END $catalogue$;

ALTER FUNCTION security.check_closed_catalogue(text) OWNER TO nessie_catalogue_guard;
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ('check_closed_catalogue') AND r.schema_name=n.nspname AND r.object_name=p.proname AND r.object_kind='function' AND r.signature=p.proargtypes::text;
SELECT security.record_table_contracts('public',ARRAY['agent_delegations','agent_mailbox_messages','agent_reminders','agent_ticket_work','agent_todos','agent_trigger_deliveries','agent_triggers','board_sources','comms_connections','comms_contact_identities','comms_endpoints','comms_meta_page_connections','comms_subscriptions','dashboard_data_sources','executor_standing_policies','gmail_draft_actions','local_inference_policy_versions','mailbox_send_actions','outcome_jobs','product_integration_runs','product_team_enablements','run_thread_pending_messages','task_sets','workflow_installations']);
