import type { IntegrationPluginManifest } from '@nessie/schemas'

/**
 * DeepCRM declares no tools (D1 of docs/plans/2026-09-28-deepcrm-agent-tools):
 * the tool set is DeepCRM's own `tools/list`, projected per team with its
 * `_meta` group and access class, so a tool DeepCRM adds, changes or retires
 * reaches agents on the next sync with no Nessie change. A copied list here
 * would be the hand-copy that drifts.
 */
export const deepCrmIntegrationPluginManifest = {
  apiVersion: 'integrations.nessie.io/v1',
  kind: 'NessieIntegrationPlugin',
  manifestRef: 'first-party/deep-crm',
  productSlug: 'deep-crm',
  name: 'DeepCRM',
  version: '1.0.0',
  vendor: 'UnlikeOtherAI',
  install: [
    {
      mode: 'hosted_preinstall',
      availability: 'hosted',
      label: 'Team CRM',
      requiredForAgentUse: true,
      setup: 'Choose DeepCRM as the team\'s CRM in Clients › CRM settings; agents then use it as the person they act for.',
    },
  ],
  mcp: {
    catalogTemplate: {
      name: 'deep-crm',
      label: 'DeepCRM',
      protocol: 'http',
      authMethod: 'bearer',
      // A stateless MCP 2026-07-28 server: its connections carry the request metadata.
      transport: { transport: 'http', urlEnv: 'NESSIE_DEEPCRM_MCP_URL', statelessMcp: true },
      auth: { method: 'bearer' },
    },
    toolBundleRef: null,
    tools: [],
  },
  ui: {
    pages: [],
    cards: [{ kind: 'integration', label: 'Setup status', status: 'available' }],
    controls: [],
  },
  surfaces: [],
  artifacts: [],
  privacy: {
    dataBoundary: 'Customer records DeepCRM returns enter the run that asked, redacted by DeepCRM for the person it acted for.',
    defaultImportPolicy: 'Nothing is imported; every read is live.',
    prohibitedByDefault: ['raw credential values', 'webhook secrets'],
  },
  // DeepCRM calls are operational and unmetered: Nessie's row records the
  // call, never a cost.
  usage: { ledger: 'connector_usage_events', connectorType: 'mcp', costFields: [] },
} satisfies IntegrationPluginManifest
