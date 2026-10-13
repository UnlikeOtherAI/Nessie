import type { CompanyContentTable } from './company-content-inventory.js'

export const CONFIGURATION_CONTENT_TABLES: readonly CompanyContentTable[] = [
  {
    model: 'Organization', table: 'organizations',
    path: [],
    binary: [],
  },
  {
    model: 'Project', table: 'projects',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'Agent', table: 'agents',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'AgentSpecialist', table: 'agent_specialists',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'AgentSpecialistGraphRevision', table: 'agent_specialist_graph_revisions',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'AgentDelegation', table: 'agent_delegations',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'AgentCard', table: 'agent_cards',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'AgentListing', table: 'agent_listings',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'AgentListingVersion', table: 'agent_listing_versions',
    path: [
      { column: 'listing_id', target: 'agent_listings' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'AgentListingItem', table: 'agent_listing_items',
    path: [
      { column: 'version_id', target: 'agent_listing_versions' },
      { column: 'listing_id', target: 'agent_listings' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'PolicyRule', table: 'policy_rules',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'ApprovalRequest', table: 'approval_requests',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'AgentBrowserTab', table: 'agent_browser_tabs',
    path: [
      { column: 'organization_id' },
    ],
    binary: ['screenshot'],
  },
  {
    model: 'SmsBusiness', table: 'sms_businesses',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'SmsAddress', table: 'sms_addresses',
    path: [
      { column: 'business_id', target: 'sms_businesses' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'SmsApplication', table: 'sms_applications',
    path: [
      { column: 'business_id', target: 'sms_businesses' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'SmsDocument', table: 'sms_documents',
    path: [
      { column: 'business_id', target: 'sms_businesses' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'HubspotSyncConnection', table: 'hubspot_sync_connections',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'HubspotSyncLink', table: 'hubspot_sync_links',
    path: [
      { column: 'connection_id', target: 'hubspot_sync_connections' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'HubspotSyncRun', table: 'hubspot_sync_runs',
    path: [
      { column: 'connection_id', target: 'hubspot_sync_connections' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'HubspotSyncItem', table: 'hubspot_sync_items',
    path: [
      { column: 'run_id', target: 'hubspot_sync_runs' },
      { column: 'connection_id', target: 'hubspot_sync_connections' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
]

