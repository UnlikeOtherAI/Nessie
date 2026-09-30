"""Explicit private-key and purpose-identity decisions for the public catalogue."""

SCOPED = set('''
agent_delegations_correlation_key_key
agent_triggers_internal_event_one_live
board_source_connections_organization_id_owner_user_id_prov_key
board_source_identity_links_organization_id_provider_extern_key
budget_alerts_scope_type_scope_id_period_start_kind_key
budgets_scope_type_scope_id_key
cloud_browser_connections_org_scope_key
cloud_browser_connections_team_scope_key
cloud_browser_connections_user_scope_key
comms_connections_organization_id_owner_user_id_provider_ext_ke
comms_contact_judgements_pair_key_input_hash_key
comms_contact_suggestions_pair_key_key
comms_endpoints_meta_single_owner
comms_endpoints_organization_id_provider_external_account_i_key
comms_messages_client_request_id_key
comms_meta_comments_send_key_key
comms_meta_page_connections_organization_id_page_id_key
dashboard_data_sources_organization_id_name_key
email_domains_domain_key
email_messages_receipt_id_key
email_messages_send_key_key
favorites_user_id_organization_id_target_type_target_id_key
inference_resource_admissions_reservation_key_key
inference_routing_profiles_organization_id_label_key
local_inference_attempts_invocation_id_key
local_inference_attempts_poll_request_id_key
mailbox_connections_team_address_key
mailbox_connections_user_address_key
mcp_catalog_entries_organization_owner_name_key
mcp_catalog_entries_organization_public_name_key
mcp_catalog_entries_public_name_key
mcp_catalog_entries_registry_name_key
mcp_catalog_entries_slug_key
mcp_oauth_clients_organization_id_issuer_key
mcp_server_instances_catalog_entry_id_scope_type_scope_id_key
model_pricing_profiles_active_unique
model_subscriptions_organization_id_user_id_provider_provid_key
policy_rules_organization_id_seed_key_key
product_account_links_organization_id_user_id_product_slug_key
product_integration_runs_person_origin_key
product_integration_runs_product_external_run_key
product_webhook_secrets_organization_id_product_slug_key
scoped_settings_org_scope_key
scoped_settings_team_scope_key
scoped_settings_user_scope_key
secrets_organization_id_scope_type_scope_id_name_key
token_ledger_events_inference_invocation_id_key
tool_bundles_organization_id_bundle_name_version_key
tool_grants_role_principal_unique
tool_registry_entries_org_scope_tool_key
user_alerts_user_id_event_key_key
user_push_surface_presence_user_id_client_id_key
user_statuses_one_active_manual_idx
'''.split())

# Each global value is issued in a separate fixed purpose/physical namespace.
# Keeping these anti-alias indexes never grants content or changes Team ownership.
GLOBAL = {
 'agent_access_credentials_token_hash_key': 'fixed paired-agent credential issuer; opaque bearer anti-replay',
 'agent_authorization_requests_device_code_hash_key': 'fixed purpose-bound machine handshake challenge',
 'agent_authorization_requests_user_code_key': 'fixed one-use human approval challenge; no content authority',
 'agent_mailboxes_address_key': 'globally routed opaque mailbox address minted for one exact Agent',
 'calls_room_id_key': 'media room minted for one exact Call; no cross-Team room adoption',
 'comms_meta_connect_sessions_state_token_key': 'one-use provider OAuth state, original principal and Team',
 'execution_leases_lease_token_key': 'server-issued executor lease proof; exact resource/fence',
 'executor_availability_candidates_handle_digest_key': 'opaque admission challenge digest; original owner',
 'executor_continuations_confirmation_token_hash_key': 'one-use continuation proof; original execution',
 'executor_daemon_challenges_challenge_hash_key': 'one-use physical machine challenge',
 'executor_enrollments_challenge_verifier_key': 'one-use physical machine enrollment proof',
 'executor_pairing_codes_code_verifier_key': 'one-use exact-purpose pairing proof',
 'executors_machine_key_fingerprint_key': 'physical machine signing identity, not a Team access grant',
 'inference_resource_admissions_fence_key': 'server-minted exact admission fence; no caller reservation namespace',
 'local_inference_challenges_digest_key': 'one-use host challenge with original resource purpose',
 'local_inference_hosts_public_key_fingerprint_key': 'physical host signing identity; exact scoped host binding',
 'local_inference_resources_public_key_fingerprint_key': 'physical resource signing identity; exact scoped binding',
 'model_subscription_credentials_vault_reference_key': 'opaque vault handle bound to exact subscription/purpose',
 'outcome_job_configured_agents_planned_agent_id_key': 'server-minted future Agent reservation; fixed allocation contract',
 'secrets_reference_key': 'opaque stable vault namespace bound to this exact Secret',
 'secrets_vault_reference_key': 'opaque backend vault handle bound to this exact Secret/purpose',
 'voice_device_credentials_token_hash_key': 'fixed voice credential issuer; original user and exact Team',
}

POLYMORPHIC_ANCHORS = {
 'dashboard_grants_resource_type_resource_id_subject_type_sub_key': 'DashboardGrant.resourceId closed resource union; every resource is exact-Team content',
}

# Predicates are structural code contracts, never inferred from row values.
PRIVATE_PREDICATES = {
 'mailbox_connections_team_address_key': 'owner_user_id IS NULL',
 'mcp_catalog_entries_organization_owner_name_key': "visibility='private'",
 'mcp_catalog_entries_organization_public_name_key': "visibility='public'",
 'mcp_catalog_entries_public_name_key': None,  # Only the verified global descriptor has this key.
 'scoped_settings_org_scope_key': None,  # Only the allowlisted inherited policy has this key.
}

# NULL org denotes a specific attested global descriptor branch, never permission.
CONTROL_NULLS_NOT_DISTINCT = {'tool_registry_entries_org_scope_tool_key'}

# These predicates cannot belong to the closed public control kind. Its keys
# are represented by the other exact descriptor/organization policy branches.
PRIVATE_ONLY = {
 'mcp_catalog_entries_organization_owner_name_key',
 'scoped_settings_team_scope_key',
 'scoped_settings_user_scope_key',
}
