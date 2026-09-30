-- Exact-team active namespaces preserve sealed historical bytes without suppressing new work.
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.agent_delegations_correlation_key_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."agent_delegations_correlation_key_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_delegations',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_3d18ec5bc5de9501bca7" ON public."agent_delegations"("organization_id","team_id","correlation_key") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.agent_triggers_internal_event_one_live'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."agent_triggers_internal_event_one_live"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','agent_triggers',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_1af8a2381649265f224f" ON public."agent_triggers"("organization_id","team_id","event_name","scope_kind","scope_ref") WHERE isolation_state='active' AND (((scope_exclusive = true) AND (enabled = true) AND (status = 'active'::"AgentTriggerStatus")));
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.board_source_connections_organization_id_owner_user_id_prov_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."board_source_connections_organization_id_owner_user_id_prov_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_source_connections',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_a05b1017a3b5ea33f175" ON public."board_source_connections"("organization_id","team_id","owner_user_id","provider","external_account_id","external_tenant_id") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.board_source_identity_links_organization_id_provider_extern_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."board_source_identity_links_organization_id_provider_extern_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','board_source_identity_links',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_a3c6bf6232d688d7275e" ON public."board_source_identity_links"("organization_id","team_id","provider","external_tenant_key","external_user_id") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.budget_alerts_scope_type_scope_id_period_start_kind_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."budget_alerts_scope_type_scope_id_period_start_kind_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','budget_alerts',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_426bd24b6ac6ea5db12d" ON public."budget_alerts"("organization_id","team_id","scope_type","scope_id","period_start","kind") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.budgets_scope_type_scope_id_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."budgets_scope_type_scope_id_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','budgets',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_c25b89a233e2d530289d" ON public."budgets"("organization_id","team_id","scope_type","scope_id") WHERE isolation_state='active' AND (true) AND data_kind IN ('TEAM_CAP');
CREATE UNIQUE INDEX "budgets_scope_type_scope_id_key" ON public."budgets"("scope_type","scope_id") WHERE isolation_state='active' AND (true) AND data_kind IN ('ORG_CAP_POLICY');
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.cloud_browser_connections_org_scope_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."cloud_browser_connections_org_scope_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','cloud_browser_connections',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_3170ce5351d5d77eac6b" ON public."cloud_browser_connections"("organization_id","team_id") WHERE isolation_state='active' AND ((scope = 'organization'::"CloudBrowserConnectionScope"));
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.cloud_browser_connections_team_scope_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."cloud_browser_connections_team_scope_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','cloud_browser_connections',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_412e824209da0879c838" ON public."cloud_browser_connections"("organization_id","team_id") WHERE isolation_state='active' AND ((scope = 'team'::"CloudBrowserConnectionScope"));
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.cloud_browser_connections_user_scope_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."cloud_browser_connections_user_scope_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','cloud_browser_connections',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_6f433c1d8d1f1bcb8d92" ON public."cloud_browser_connections"("organization_id","team_id","user_id") WHERE isolation_state='active' AND ((scope = 'user'::"CloudBrowserConnectionScope"));
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.comms_connections_organization_id_owner_user_id_provider_ext_ke'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."comms_connections_organization_id_owner_user_id_provider_ext_ke"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_connections',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_3392bf1e1abf6b2aac83" ON public."comms_connections"("organization_id","team_id","owner_user_id","provider","external_tenant_id","external_user_id") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.comms_contact_judgements_pair_key_input_hash_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."comms_contact_judgements_pair_key_input_hash_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_contact_judgements',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_e53cabcf76d0c51cf5b7" ON public."comms_contact_judgements"("organization_id","team_id","pair_key","input_hash") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.comms_contact_suggestions_pair_key_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."comms_contact_suggestions_pair_key_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_contact_suggestions',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_17ceac3a730e971fe765" ON public."comms_contact_suggestions"("organization_id","team_id","pair_key") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.comms_endpoints_meta_single_owner'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."comms_endpoints_meta_single_owner"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_endpoints',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_9322c48701fbeb6bc646" ON public."comms_endpoints"("organization_id","team_id","provider","external_account_id") WHERE isolation_state='active' AND (((provider = ANY (ARRAY['facebook'::"CommsEndpointProvider", 'instagram'::"CommsEndpointProvider"])) AND (status <> 'disconnected'::"CommsEndpointStatus")));
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.comms_endpoints_organization_id_provider_external_account_i_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."comms_endpoints_organization_id_provider_external_account_i_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_endpoints',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_10b0633062aec53135d6" ON public."comms_endpoints"("organization_id","team_id","provider","external_account_id") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.comms_messages_client_request_id_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."comms_messages_client_request_id_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_messages',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_d25e0c6476f5b89613a3" ON public."comms_messages"("organization_id","team_id","client_request_id") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.comms_meta_comments_send_key_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."comms_meta_comments_send_key_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_meta_comments',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_cd341609629caef8435b" ON public."comms_meta_comments"("organization_id","team_id","send_key") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.comms_meta_page_connections_organization_id_page_id_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."comms_meta_page_connections_organization_id_page_id_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','comms_meta_page_connections',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_bb7288ed52352c756397" ON public."comms_meta_page_connections"("organization_id","team_id","page_id") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.dashboard_data_sources_organization_id_name_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."dashboard_data_sources_organization_id_name_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','dashboard_data_sources',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_837a16c041457b9284f9" ON public."dashboard_data_sources"("organization_id","team_id","name") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.email_domains_domain_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."email_domains_domain_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','email_domains',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_06699b12c71a46084072" ON public."email_domains"("organization_id","team_id","domain") WHERE isolation_state='active' AND (true) AND data_kind IN ('TEAM_MAIL_DOMAIN_CONFIG');
CREATE UNIQUE INDEX "email_domains_domain_key" ON public."email_domains"("domain") WHERE isolation_state='active' AND (true) AND data_kind IN ('ORG_DOMAIN_AUTHORITY');
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.email_messages_receipt_id_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."email_messages_receipt_id_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','email_messages',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_344fe649b9b34c5b0b38" ON public."email_messages"("organization_id","team_id","receipt_id") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.email_messages_send_key_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."email_messages_send_key_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','email_messages',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_ad44a6f84b7325692d4d" ON public."email_messages"("organization_id","team_id","send_key") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.favorites_user_id_organization_id_target_type_target_id_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."favorites_user_id_organization_id_target_type_target_id_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','favorites',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_999f666c5e5291131163" ON public."favorites"("organization_id","team_id","user_id","target_type","target_id") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.inference_resource_admissions_reservation_key_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."inference_resource_admissions_reservation_key_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','inference_resource_admissions',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_267121e599369d8f9283" ON public."inference_resource_admissions"("organization_id","team_id","reservation_key") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.inference_routing_profiles_organization_id_label_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."inference_routing_profiles_organization_id_label_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','inference_routing_profiles',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_e80e5ecede646e73eeed" ON public."inference_routing_profiles"("organization_id","team_id","label") WHERE isolation_state='active' AND (true) AND data_kind IN ('TEAM_PROFILE');
CREATE UNIQUE INDEX "inference_routing_profiles_organization_id_label_key" ON public."inference_routing_profiles"("organization_id","label") WHERE isolation_state='active' AND (true) AND data_kind IN ('ORG_ROUTING_POLICY');
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.local_inference_attempts_invocation_id_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."local_inference_attempts_invocation_id_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','local_inference_attempts',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_a0207969e03710980ff2" ON public."local_inference_attempts"("organization_id","team_id","invocation_id") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.local_inference_attempts_poll_request_id_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."local_inference_attempts_poll_request_id_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','local_inference_attempts',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_7fbb59a882d440c7b96d" ON public."local_inference_attempts"("organization_id","team_id","poll_request_id") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.mailbox_connections_team_address_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."mailbox_connections_team_address_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','mailbox_connections',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_1afcc526e9b5974cbf6f" ON public."mailbox_connections"("organization_id","team_id","address") WHERE isolation_state='active' AND (owner_user_id IS NULL);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.mailbox_connections_user_address_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."mailbox_connections_user_address_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','mailbox_connections',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_de13ae822fd1f4898336" ON public."mailbox_connections"("organization_id","team_id","owner_user_id","address") WHERE isolation_state='active' AND ((owner_user_id IS NOT NULL));
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.mcp_catalog_entries_organization_owner_name_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."mcp_catalog_entries_organization_owner_name_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','mcp_catalog_entries',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_2064fb8da4faab5ad231" ON public."mcp_catalog_entries"("organization_id","team_id","owner_user_id","name") WHERE isolation_state='active' AND (visibility='private') AND data_kind IN ('TEAM_CATALOG_ENTRY');
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.mcp_catalog_entries_organization_public_name_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."mcp_catalog_entries_organization_public_name_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','mcp_catalog_entries',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_6bcf69cdaf1b0bfeed38" ON public."mcp_catalog_entries"("organization_id","team_id","name") WHERE isolation_state='active' AND (visibility='public') AND data_kind IN ('TEAM_CATALOG_ENTRY');
CREATE UNIQUE INDEX "mcp_catalog_entries_organization_public_name_key" ON public."mcp_catalog_entries"("organization_id","name") WHERE isolation_state='active' AND (((visibility = 'public'::"McpCatalogVisibility") AND (organization_id IS NOT NULL))) AND data_kind IN ('PLATFORM_DESCRIPTOR');
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.mcp_catalog_entries_public_name_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."mcp_catalog_entries_public_name_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','mcp_catalog_entries',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "mcp_catalog_entries_public_name_key" ON public."mcp_catalog_entries"("name") WHERE isolation_state='active' AND (((visibility = 'public'::"McpCatalogVisibility") AND (organization_id IS NULL))) AND data_kind IN ('PLATFORM_DESCRIPTOR');
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.mcp_catalog_entries_registry_name_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."mcp_catalog_entries_registry_name_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','mcp_catalog_entries',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_5f40a8197ead85131567" ON public."mcp_catalog_entries"("organization_id","team_id","registry_name") WHERE isolation_state='active' AND ((registry_name IS NOT NULL)) AND data_kind IN ('TEAM_CATALOG_ENTRY');
CREATE UNIQUE INDEX "mcp_catalog_entries_registry_name_key" ON public."mcp_catalog_entries"("registry_name") WHERE isolation_state='active' AND ((registry_name IS NOT NULL)) AND data_kind IN ('PLATFORM_DESCRIPTOR');
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.mcp_catalog_entries_slug_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."mcp_catalog_entries_slug_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','mcp_catalog_entries',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_5ae7103aab658d880057" ON public."mcp_catalog_entries"("organization_id","team_id","slug") WHERE isolation_state='active' AND (true) AND data_kind IN ('TEAM_CATALOG_ENTRY');
CREATE UNIQUE INDEX "mcp_catalog_entries_slug_key" ON public."mcp_catalog_entries"("slug") WHERE isolation_state='active' AND (true) AND data_kind IN ('PLATFORM_DESCRIPTOR');
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.mcp_oauth_clients_organization_id_issuer_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."mcp_oauth_clients_organization_id_issuer_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','mcp_oauth_clients',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_dc5150abcb0ca9fa968a" ON public."mcp_oauth_clients"("organization_id","team_id","issuer") WHERE isolation_state='active' AND (true) AND data_kind IN ('TEAM_CLIENT');
CREATE UNIQUE INDEX "mcp_oauth_clients_organization_id_issuer_key" ON public."mcp_oauth_clients"("organization_id","issuer") WHERE isolation_state='active' AND (true) AND data_kind IN ('ISSUER_REGISTRATION');
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.mcp_server_instances_catalog_entry_id_scope_type_scope_id_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."mcp_server_instances_catalog_entry_id_scope_type_scope_id_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','mcp_server_instances',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_613b6c12d1b97bd34efa" ON public."mcp_server_instances"("organization_id","team_id","catalog_entry_id","scope_type","scope_id") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.model_pricing_profiles_active_unique'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."model_pricing_profiles_active_unique"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','model_pricing_profiles',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_51a983c52b95d2c203c6" ON public."model_pricing_profiles"("organization_id","team_id","provider","model_pattern") WHERE isolation_state='active' AND ((effective_to IS NULL)) AND data_kind IN ('TEAM_PRICE_PROFILE');
CREATE UNIQUE INDEX "model_pricing_profiles_active_unique" ON public."model_pricing_profiles"("organization_id","provider","model_pattern") WHERE isolation_state='active' AND ((effective_to IS NULL)) AND data_kind IN ('APPROVED_RATE_POLICY');
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.model_subscriptions_organization_id_user_id_provider_provid_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."model_subscriptions_organization_id_user_id_provider_provid_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','model_subscriptions',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_b48846167de42f4786da" ON public."model_subscriptions"("organization_id","team_id","user_id","provider","provider_account_id") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.policy_rules_organization_id_seed_key_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."policy_rules_organization_id_seed_key_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','policy_rules',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_4459bad9fd57d635d372" ON public."policy_rules"("organization_id","team_id","seed_key") WHERE isolation_state='active' AND ((seed_key IS NOT NULL)) AND data_kind IN ('TEAM_POLICY');
CREATE UNIQUE INDEX "policy_rules_organization_id_seed_key_key" ON public."policy_rules"("organization_id","seed_key") WHERE isolation_state='active' AND ((seed_key IS NOT NULL)) AND data_kind IN ('ORG_ACCESS_POLICY');
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.product_account_links_organization_id_user_id_product_slug_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."product_account_links_organization_id_user_id_product_slug_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','product_account_links',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_831b2604b3fa7c3880c8" ON public."product_account_links"("organization_id","team_id","user_id","product_slug") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.product_integration_runs_person_origin_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."product_integration_runs_person_origin_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','product_integration_runs',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_155bfba9ab4af774ca1d" ON public."product_integration_runs"("organization_id","team_id","requested_by_user_id","origin_tool_call_id") WHERE isolation_state='active' AND ((origin_kind = 'person'::text));
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.product_integration_runs_product_external_run_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."product_integration_runs_product_external_run_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','product_integration_runs',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_3db066aa0bc482631605" ON public."product_integration_runs"("organization_id","team_id","product_slug","external_run_id") WHERE isolation_state='active' AND ((external_run_id IS NOT NULL));
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.product_webhook_secrets_organization_id_product_slug_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."product_webhook_secrets_organization_id_product_slug_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','product_webhook_secrets',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_c68e08c4c4ac97358ea2" ON public."product_webhook_secrets"("organization_id","team_id","product_slug") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.scoped_settings_org_scope_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."scoped_settings_org_scope_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','scoped_settings',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "scoped_settings_org_scope_key" ON public."scoped_settings"("organization_id","key") WHERE isolation_state='active' AND ((scope = 'organization'::"SettingScope")) AND data_kind IN ('ORG_ACCESS_SETTING');
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.scoped_settings_team_scope_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."scoped_settings_team_scope_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','scoped_settings',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_9bdd7e247a2be0434854" ON public."scoped_settings"("organization_id","team_id","key") WHERE isolation_state='active' AND ((scope = 'team'::"SettingScope")) AND data_kind IN ('TEAM_SETTING_OR_PERSON_TEAM_SETTING');
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.scoped_settings_user_scope_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."scoped_settings_user_scope_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','scoped_settings',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_1ac99aa3093ffccbdacb" ON public."scoped_settings"("organization_id","team_id","user_id","key") WHERE isolation_state='active' AND ((scope = 'user'::"SettingScope")) AND data_kind IN ('TEAM_SETTING_OR_PERSON_TEAM_SETTING');
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.secrets_organization_id_scope_type_scope_id_name_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."secrets_organization_id_scope_type_scope_id_name_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','secrets',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_ded8172751d12241d05a" ON public."secrets"("organization_id","team_id","scope_type","scope_id","name") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.token_ledger_events_inference_invocation_id_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."token_ledger_events_inference_invocation_id_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','token_ledger_events',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_a2e4e4943536a0863b31" ON public."token_ledger_events"("organization_id","team_id","inference_invocation_id") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.tool_bundles_organization_id_bundle_name_version_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."tool_bundles_organization_id_bundle_name_version_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','tool_bundles',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_8d2d12c84395833f8a2f" ON public."tool_bundles"("organization_id","team_id","bundle_name","version") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.tool_grants_role_principal_unique'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."tool_grants_role_principal_unique"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','tool_grants',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_2da4ee057b56a0a9abd3" ON public."tool_grants"("organization_id","team_id","tool_id","role_id") WHERE isolation_state='active' AND (((role_id IS NOT NULL) AND (agent_id IS NULL)));
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.tool_registry_entries_org_scope_tool_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."tool_registry_entries_org_scope_tool_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','tool_registry_entries',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_a6a4238f3a5492b816af" ON public."tool_registry_entries"("organization_id","team_id","scope_key","tool_id") WHERE isolation_state='active' AND (true) AND data_kind IN ('TEAM_TOOL');
CREATE UNIQUE INDEX "tool_registry_entries_org_scope_tool_key" ON public."tool_registry_entries"("organization_id","scope_key","tool_id") NULLS NOT DISTINCT WHERE isolation_state='active' AND (true) AND data_kind IN ('PLATFORM_DESCRIPTOR');
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.user_alerts_user_id_event_key_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."user_alerts_user_id_event_key_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_alerts',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_76210e10599054aaf62c" ON public."user_alerts"("organization_id","team_id","user_id","event_key") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.user_push_surface_presence_user_id_client_id_key'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."user_push_surface_presence_user_id_client_id_key"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_push_surface_presence',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_8416f761deb36ba0eabb" ON public."user_push_surface_presence"("organization_id","team_id","user_id","client_id") WHERE isolation_state='active' AND (true);
DO $key$ DECLARE bound text; BEGIN
 SELECT conname INTO bound FROM pg_constraint WHERE conindid='public.user_statuses_one_active_manual_idx'::regclass;
 IF bound IS NULL THEN EXECUTE 'DROP INDEX public."user_statuses_one_active_manual_idx"';
 ELSE EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I','user_statuses',bound); END IF;
END $key$;
CREATE UNIQUE INDEX "nessie_team_key_09c34c2a8781ea050e9d" ON public."user_statuses"("organization_id","team_id","user_id") WHERE isolation_state='active' AND (is_active);
SELECT security.record_table_contracts('public',ARRAY['agent_delegations','agent_triggers','board_source_connections','board_source_identity_links','budget_alerts','budgets','cloud_browser_connections','comms_connections','comms_contact_judgements','comms_contact_suggestions','comms_endpoints','comms_messages','comms_meta_comments','comms_meta_page_connections','dashboard_data_sources','email_domains','email_messages','favorites','inference_resource_admissions','inference_routing_profiles','local_inference_attempts','mailbox_connections','mcp_catalog_entries','mcp_oauth_clients','mcp_server_instances','model_pricing_profiles','model_subscriptions','policy_rules','product_account_links','product_integration_runs','product_webhook_secrets','scoped_settings','secrets','token_ledger_events','tool_bundles','tool_grants','tool_registry_entries','user_alerts','user_push_surface_presence','user_statuses']);
