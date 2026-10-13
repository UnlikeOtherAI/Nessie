import type { CompanyContentTable } from './company-content-inventory.js'

/** Product settings and retained presentation/context records are customer content too. */
export const SETTINGS_CONTENT_TABLES: readonly CompanyContentTable[] = [
  {
    model: 'ToolRegistryEntry', table: 'tool_registry_entries',
    path: [{ column: 'organization_id' }], binary: [],
  },
  {
    model: 'McpCatalogEntry', table: 'mcp_catalog_entries',
    path: [{ column: 'organization_id' }], binary: [],
  },
  {
    model: 'ProductIntegrationRun', table: 'product_integration_runs',
    path: [
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'UserStatusRule', table: 'user_status_rules',
    path: [
      { column: 'status_id', target: 'user_statuses' },
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'ScopedSetting', table: 'scoped_settings',
    path: [
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'CommsConversation', table: 'comms_conversations',
    path: [
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'CommsStream', table: 'comms_streams',
    path: [
      { column: 'endpoint_id', target: 'comms_endpoints' },
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'CommsEndpoint', table: 'comms_endpoints',
    path: [
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'KnowledgePageLink', table: 'knowledge_page_links',
    path: [
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'PageLabel', table: 'page_labels',
    path: [
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'ThoughtRecall', table: 'thought_recalls',
    path: [
      { column: 'thought_id', target: 'thoughts' },
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'ThreadStreamEvent', table: 'thread_stream_events',
    path: [
      { column: 'thread_id', target: 'threads' },
      { column: 'channel_id', target: 'channels' },
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'RealtimeEvent', table: 'realtime_events',
    path: [
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'UserAlert', table: 'user_alerts',
    path: [
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'InferenceModel', table: 'inference_models',
    path: [
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'InferenceRoutingProfile', table: 'inference_routing_profiles',
    path: [
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'InferenceRoutingProfileRevision', table: 'inference_routing_profile_revisions',
    path: [
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'ExecutionEnvironmentTemplate', table: 'execution_environment_templates',
    path: [
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'ExecutorStandingPolicy', table: 'executor_standing_policies',
    path: [
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'OutcomeJobAccessBlock', table: 'outcome_job_access_blocks',
    path: [
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'ModelSubscriptionModelRestriction', table: 'model_subscription_model_restrictions',
    path: [
      { column: 'subscription_id', target: 'model_subscriptions' },
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'AgentBrowserLogin', table: 'agent_browser_logins',
    path: [
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'SmsNumber', table: 'sms_numbers',
    path: [
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'Call', table: 'calls',
    path: [
      { column: 'channel_id', target: 'channels' },
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'McpServerInstance', table: 'mcp_server_instances',
    path: [
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'ToolBundle', table: 'tool_bundles',
    path: [
      { column: 'organization_id' },
    ], binary: [],
  },
  {
    model: 'ToolGrant', table: 'tool_grants',
    path: [
      { column: 'agent_id', target: 'agents' },
      { column: 'organization_id' },
    ], binary: [],
  },
]

