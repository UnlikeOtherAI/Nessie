import { initializeLocalization } from '../../src/i18n/i18n'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import {
  GOOGLE_ANALYTICS_CATALOG_ID, ODOO_CATALOG_ID, ODOO_CONNECTION_FIELDS, SHOPIFY_ADMIN_CATALOG_ID,
  type AppConnectionSummaryRecord, type AppDetailRecord, type AppSetupCardPresenter,
  type AppSummaryRecord, type ConnectionField,
} from '@nessie/schemas'
import { ApiClientError, ApiClientProvider } from '@nessie/client-core'
import type { ApiClient } from '@nessie/client-core'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { requestUrl } from '../support/request-url'
import { nessieAppsPage } from './nessie-apps-fixture'
import { mandatoryFixture } from './mandatory-fixture'
import { MandatoryActionsDialog } from '../../src/components/features/apps/MandatoryActionsDialog'

import { AppAgentAccessList } from '../../src/components/features/apps/AppAgentAccessList'
import { IntegrationsShelf } from '../../src/components/features/apps/IntegrationsShelf'
import { AppDetailHero } from '../../src/components/features/apps/AppDetailHero'
import { AppConnectTab } from '../../src/components/features/apps/AppConnectTab'
import { useApp } from '../../src/facades/apps/hooks'
import type { AppConnectScopeChoice } from '../../src/components/features/apps/app-connect-scope'
import { ChannelMessageBody } from '../../src/components/features/channels/ChannelMessageBody'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { AppConnectDialog } from '../../src/components/features/apps/AppConnectDialog'
import { AppConnectionsList } from '../../src/components/features/apps/AppConnectionsList'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { IntegrationPage } from '../../src/pages/admin/integrations/IntegrationPage'
import '../../src/styles.css'

const app: AppSummaryRecord = {
  nessieApproved: false, madeByNessie: false, nessieApproval: null,
  aliases: [], appSource: 'nessie', authMethod: 'api_key', categories: [], connectionCount: 0,
  displayName: 'KiloTalk fixture', distribution: 'remote', featured: false, featuredOrder: null,
  iconUrl: null, id: '11111111-1111-1111-1111-111111111111', locked: false,
  managedByIntegration: false, name: 'kilotalk-fixture', primaryCategory: 'development',
  promptCount: null, resourceCount: null, shortDescription: 'Local fixture only', slug: 'kilotalk-fixture',
  state: 'available', tags: [], toolCount: null, trustLevel: 'verified', vendor: 'Nessie',
}

const pendingConnectionId = '44444444-4444-4444-8444-444444444444'
const OWN_CLIENT_REDIRECT_URI = 'https://api.nessie.works/api/mcp/oauth/callback'
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const mixedAccessApp: AppDetailRecord = {
  nessieApproved: false, madeByNessie: false, nessieApproval: null,
  agentsWithAccess: [], aliases: [], appSource: 'nessie', availableForNewConnections: true, canEditTransport: false,
  // `authMethod` is the app's, not a connection's — it was on the rows below
  // until this file was typechecked. `setupSurface` is required and nullable.
  authMethod: 'api_key', canLock: false, capabilities: { tools: [] }, locks: [], lockScopes: [],
  categories: ['development'], connectionCount: 2, connections: [
    // Exactly `AppConnectionSummaryRecord`: `agentCount`, `appName`,
    // `authMethod`, `capabilities` and `connectedAt` were all carried here long
    // after the record stopped having them, so this fixture was proving the
    // screen's behaviour against rows the API cannot send.
    {
      canDisconnect: true, canReconnect: true, canRefreshCapabilities: true,
      displayName: 'Reviewed channel account', errorMessage: null,
      id: '33333333-3333-3333-8333-333333333333', lastConnectedAt: '2026-09-09T00:00:00.000Z',
      scopeId: '55555555-5555-4555-8555-555555555555', scopeType: 'channel', status: 'connected',
    },
    {
      canDisconnect: true, canReconnect: true, canRefreshCapabilities: true,
      displayName: 'Waiting project account', errorMessage: null,
      id: pendingConnectionId, lastConnectedAt: '2026-09-09T00:00:00.000Z',
      scopeId: '66666666-6666-4666-8666-666666666666', scopeType: 'project', status: 'connected',
    },
  ],
  displayName: 'KiloTalk fixture', distribution: 'remote', documentationUrl: null, featured: false,
  featuredOrder: null, iconUrl: null, id: app.id, locked: false, longDescription: null,
  managedByIntegration: false, name: app.name, primaryCategory: 'development', promptCount: null,
  setupSurface: null,
  repositoryUrl: null, resourceCount: null, shortDescription: app.shortDescription, slug: app.slug,
  state: 'connected', tags: [], toolCount: 3, trustLevel: 'verified', vendor: 'Nessie', websiteUrl: null,
}

const recoveryConnection: AppConnectionSummaryRecord = {
  canDisconnect: false,
  canReconnect: true,
  canRefreshCapabilities: true,
  displayName: 'Expired personal account',
  errorMessage: 'The sign-in for KiloTalk fixture is no longer valid. Reconnect to keep using it.',
  id: '77777777-7777-4777-8777-777777777777',
  lastConnectedAt: null,
  scopeId: '88888888-8888-4888-8888-888888888888',
  scopeType: 'user',
  status: 'expired',
}

const recoveryApp: AppDetailRecord = {
  ...mixedAccessApp,
  connections: [recoveryConnection],
}

const params = new URLSearchParams(window.location.search)
type FixtureConnector = 'asana' | 'stripe' | 'odoo' | 'google-analytics' | 'freshdesk' | 'zendesk' | 'woocommerce' | 'quickbooks-online'
  | 'shopify-admin' | 'servicenow' | 'n8n' | 'mongodb-atlas' | 'twilio' | 'whatsapp-business' | 'google-ads'
const connector: FixtureConnector = (['asana', 'stripe', 'google-analytics', 'freshdesk', 'zendesk', 'woocommerce', 'quickbooks-online',
  'shopify-admin', 'servicenow', 'n8n', 'mongodb-atlas', 'twilio', 'whatsapp-business', 'google-ads'] as const)
  .find((slug) => slug === params.get('connector')) ?? 'odoo'
// Remote MCP servers at the person's own address, as the owned catalogue declares them.
const remoteAddress = connector === 'servicenow' || connector === 'n8n' || connector === 'mongodb-atlas'
// The API app definitions' own declarations (`packages/nessie-apps/apps/`).
const subdomainField: ConnectionField = {
  key: 'subdomain', kind: 'subdomain', pattern: '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$', example: 'yourcompany',
  required: true,
}
const fixtureConnectors: Record<FixtureConnector, Pick<AppDetailRecord, 'authMethod' | 'displayName' | 'id'
  | 'primaryCategory' | 'fieldsBeforeConnect'> & { connectionFields: readonly ConnectionField[] }> = {
  asana: { authMethod: 'oauth2', displayName: 'Asana', id: '13869605-daf2-4d35-8271-fa4459cb90c7',
    primaryCategory: 'project_management', connectionFields: [] },
  'stripe': { authMethod: 'api_key', displayName: 'Stripe', id: '85f03a95-58ce-48db-848d-c8728e24ec85',
    primaryCategory: 'finance', connectionFields: [] },
  odoo: { authMethod: 'api_key', displayName: 'Odoo', id: ODOO_CATALOG_ID, primaryCategory: 'commerce',
    connectionFields: ODOO_CONNECTION_FIELDS },
  'google-analytics': { authMethod: 'oauth2', displayName: 'Google Analytics', id: GOOGLE_ANALYTICS_CATALOG_ID,
    primaryCategory: 'analytics', connectionFields: [] },
  freshdesk: { authMethod: 'basic', displayName: 'Freshdesk', id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000009',
    primaryCategory: 'customer_support', connectionFields: [subdomainField] },
  zendesk: { authMethod: 'oauth2', displayName: 'Zendesk', id: 'b0c7e6d2-7e2a-4f1a-9c3e-00000000000a',
    primaryCategory: 'customer_support', connectionFields: [subdomainField] },
  woocommerce: { authMethod: 'basic', displayName: 'WooCommerce', id: 'b0c7e6d2-7e2a-4f1a-9c3e-00000000000d',
    primaryCategory: 'commerce', connectionFields: [
      { key: 'storeDomain', kind: 'store_domain', pattern: '^(?=.{4,253}$)[a-z0-9.-]+$', example: 'shop.example.com',
        required: true },
      { key: 'userName', kind: 'username', pattern: '^[^\\x00-\\x1f\\x7f:]{1,60}$', example: 'shop-admin',
        required: true },
    ] },
  'quickbooks-online': { authMethod: 'oauth2', displayName: 'QuickBooks Online',
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000010', primaryCategory: 'finance', connectionFields: [
      { key: 'companyId', kind: 'company_id', pattern: '^[0-9]{1,20}$', example: '9130355377388236', required: true },
    ] },
  servicenow: { authMethod: 'oauth2', displayName: 'ServiceNow', id: 'b0c7e6d2-7e2a-4f1a-9c3e-0000000000a1',
    primaryCategory: 'customer_support', fieldsBeforeConnect: true, connectionFields: [
      { key: 'instance', kind: 'subdomain', pattern: '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$', example: 'acme',
        required: true },
      { key: 'serverName', kind: 'server_name', pattern: '^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$',
        example: 'now-assist-mcp', required: true },
    ] },
  'shopify-admin': { authMethod: 'oauth2', displayName: 'Shopify Admin', id: SHOPIFY_ADMIN_CATALOG_ID,
    primaryCategory: 'commerce', connectionFields: [{ ...subdomainField, key: 'store', example: 'your-store' }] },
  'mongodb-atlas': { authMethod: 'oauth2', displayName: 'MongoDB Atlas', id: 'b0c7e6d2-7e2a-4f1a-9c3e-0000000000a3',
    primaryCategory: 'development', connectionFields: [] },
  n8n: { authMethod: 'api_key', displayName: 'n8n', id: 'b0c7e6d2-7e2a-4f1a-9c3e-0000000000a2',
    primaryCategory: 'productivity', fieldsBeforeConnect: true, connectionFields: [
      { key: 'instanceHost', kind: 'host', pattern: '^.+$', example: 'automation.example.com', required: true },
    ] },
  twilio: { authMethod: 'basic', displayName: 'Twilio', id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000201',
    primaryCategory: 'communication', connectionFields: [
      { key: 'accountSid', kind: 'account_id', pattern: '^AC[0-9a-fA-F]{32}$',
        example: 'AC0123456789abcdef0123456789abcdef', required: true },
    ] },
  'whatsapp-business': { authMethod: 'bearer', displayName: 'WhatsApp Business',
    id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000202', primaryCategory: 'communication', connectionFields: [
      { key: 'phoneNumberId', kind: 'phone_number_id', pattern: '^[0-9]{5,20}$', example: '106540352242922',
        required: true },
      { key: 'businessAccountId', kind: 'account_id', pattern: '^[0-9]{5,20}$', example: '102290129340398',
        required: true },
    ] },
  'google-ads': { authMethod: 'oauth2', displayName: 'Google Ads', id: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000203',
    primaryCategory: 'marketing', connectionFields: [
      { key: 'loginCustomerId', kind: 'manager_account_id', pattern: '^[0-9]{10}$', example: '1234567890',
        required: false },
    ] },
}
const connectorView = params.get('view')
// Representative tools from each provider's manifest.
const newAppTools: Partial<Record<FixtureConnector, Array<{ name: string; description: string }>>> = {
  asana: [],
  'shopify-admin': [{ name: 'admin_query', description: 'Read store data.' },
    { name: 'admin_mutation', description: 'Change store data.' }],
  'stripe': [
    { name: 'customers_list', description: 'List Stripe customers.' },
    { name: 'refunds_create', description: 'Issue a sandbox refund.' },
  ],
  twilio: [
    { name: 'messages_list', description: 'List the SMS and MMS messages on the account.' },
    { name: 'message_send', description: 'Send an SMS from one of the account\'s numbers.' },
  ],
  'whatsapp-business': [
    { name: 'templates_list', description: 'List the WhatsApp Business account\'s message templates.' },
    { name: 'template_send', description: 'Send an approved message template to a WhatsApp number.' },
  ],
  'google-ads': [
    { name: 'customers_list', description: 'List the Google Ads accounts the signed-in user can reach.' },
    { name: 'search', description: 'Run a Google Ads Query Language query against one account.' },
  ],
}
const connectorTools = remoteAddress ? [] : newAppTools[connector]
  ?? (connector === 'freshdesk' || connector === 'zendesk' ? [
  { name: 'tickets_list', description: 'List tickets.' },
  { name: 'ticket_get', description: 'Read a ticket.' },
] : connector === 'odoo' ? [
  { name: 'connection_info', description: 'Read the current Odoo user context.' },
  { name: 'models_list', description: 'Find installed Odoo models visible to this account.' },
  { name: 'fields_get', description: 'Read Odoo field labels, types, relations and selection values.' },
  { name: 'records_search', description: 'Search one Odoo model with a structured domain and explicit fields.' },
  { name: 'records_read', description: 'Read known Odoo records with explicit fields.' },
  { name: 'records_create', description: 'Create Odoo records.' },
  { name: 'records_count', description: 'Count records matching a structured domain in one Odoo model.' },
] : [
  { name: 'accounts_list', description: 'List GA4 accounts and properties available to this Google account.' },
  { name: 'metadata_get', description: 'Read supported GA4 dimensions and metrics.' },
  { name: 'property_update', description: 'Update GA4 property settings.' },
  { name: 'report_run', description: 'Read a GA4 report with metrics, dimensions, dates and a filter.' },
  { name: 'realtime_report_run', description: 'Read activity in the last 30 minutes.' },
])
const connectorApp: AppDetailRecord = {
  ...mixedAccessApp,
  agentsWithAccess: [], connections: [], connectionCount: 0,
  capabilities: { tools: connectorTools }, toolCount: connectorTools.length,
  ...fixtureConnectors[connector], connectionFields: [...fixtureConnectors[connector].connectionFields],
  longDescription: null, name: connector, slug: connector, state: 'available',
  // A customer-address remote is the vendor's server, listed by Nessie's manifest as a connector it reviewed.
  ...(remoteAddress || connector === 'asana'
    ? { trustLevel: 'verified' as const, madeByNessie: false, nessieApp: 'connector' as const,
      vendor: fixtureConnectors[connector].displayName }
    : { trustLevel: 'nessie' as const, madeByNessie: true }),
}

const connectorCard: AppSetupCardPresenter = {
  action: 'none', agent: { id: app.id, name: 'Fixture researcher' },
  candidates: [{
    authMethod: connectorApp.authMethod, capabilityCount: connectorTools.length,
    catalogEntryId: connectorApp.id, displayName: connectorApp.displayName, iconUrl: null,
    shortDescription: remoteAddress ? 'Resolve IT incidents and automate service workflows.'
      : 'Read permitted business records.',
    connectionFields: connectorApp.connectionFields,
    ...(remoteAddress ? { fieldsBeforeConnect: true as const, trustLevel: 'verified' as const, trust: 'reviewed' as const }
      : { trustLevel: 'nessie' as const, trust: 'made' as const }),
  }],
  detail: null, expiresAt: '2026-11-17T00:00:00.000Z', failureCode: null,
  requestId: app.id, scope: { label: 'Just you', scopeType: 'user' },
  selectedCatalogEntryId: connectorApp.id, status: 'needs_secret',
}

// `?view=offer`: a link the agent could not open answered 404, so it offers a
// reviewed app and one kept from the unreviewed catalogue, with its own reason.
const privateSourceReason = 'I could not open that file: it is in a private GitHub repository, so the link '
  + 'answers 404 without your sign-in. Connect GitHub and I will read it from there.'
const privateSourceCard: AppSetupCardPresenter = {
  action: 'begin', agent: { id: app.id, name: 'Fixture researcher' },
  candidates: [{
    authMethod: 'oauth2', capabilityCount: 26, catalogEntryId: '12121212-1212-4121-8121-121212121212',
    displayName: 'GitHub', iconUrl: null, shortDescription: 'Repositories, files, issues and pull requests.',
    trust: 'reviewed', trustLevel: 'verified',
  }, {
    authMethod: 'api_key', capabilityCount: 9, catalogEntryId: '13131313-1313-4131-8131-131313131313',
    displayName: 'RepoReader fixture', iconUrl: null, shortDescription: 'Reads files from Git hosting accounts.',
    trust: 'notReviewed', trustLevel: 'community',
  }],
  detail: null, expiresAt: '2030-01-01T00:00:00.000Z', failureCode: null,
  requestId: app.id, scope: { label: 'Just you', scopeType: 'user' },
  selectedCatalogEntryId: null, status: 'offered',
}

// `?view=builtin`: the agent offers Gmail, one of Nessie's own connectors, which
// connects on its Integrations page rather than through a sign-in the card starts.
// `&builtin=slack` offers Slack instead, which connects on the Slack page.
const builtinSlack = params.get('builtin') === 'slack'
const builtinReason = builtinSlack
  ? 'I can only search Slack messages Nessie imports for you. Connect Slack and tell me when it is done.'
  : 'I need to read your inbox for that. Connect Gmail and tell me when it is done.'
const builtinCard: AppSetupCardPresenter = {
  ...privateSourceCard,
  candidates: [builtinSlack ? {
    authMethod: 'oauth2', capabilityCount: null, catalogEntryId: 'b0c7e6d2-7e2a-4f1a-9c3e-000000000120',
    displayName: 'Slack', iconUrl: null, trust: 'made', trustLevel: 'nessie',
    shortDescription: 'Your agents search the Slack messages Nessie imports for you, and post as you once posting is switched on and you approve.',
    integrationPath: '/admin/apps/integrations/slack',
  } : {
    authMethod: 'oauth2', capabilityCount: null, catalogEntryId: '14141414-1414-4141-8141-141414141414',
    displayName: 'Gmail', iconUrl: null, trust: 'made', trustLevel: 'nessie',
    shortDescription: 'Your agents search, read and draft your Gmail. Nessie asks before anything is sent.',
    integrationPath: '/admin/apps/integrations/google-workspace',
  }],
}

let editableAccount: AppConnectionSummaryRecord = {
  ...recoveryConnection, canDisconnect: true, status: 'connected', errorMessage: null,
}
const stripeAccounts = ['Shop', 'Events'].map((name, index): AppConnectionSummaryRecord => ({
  ...editableAccount, id: `44444444-4444-4444-8444-44444444444${index}`,
  scopeType: 'team', displayName: name, fullToolset: false, canRefreshCapabilities: true,
}))
function EditableAccounts() {
  const detail = useApp(connector)
  return detail.data
    ? <AppConnectionsList app={detail.data} onConnectAnother={() => {}} onReconnect={() => {}} /> : null
}

const calls: Array<{ body: unknown; path: string }> = []
const mandatory = mandatoryFixture(connectorApp, params.get('role'))
let secretSaved = false
const policyCalls: string[] = []
declare global {
  interface Window {
    __appConnectScopeFixture: {
      calls: Array<{ body: unknown; path: string }>
      failConnectCode: string | null
      failPolicyPatchAt: number | null
      policyCalls: string[]
      refreshFailure: 'probe' | 'request' | null
    }
  }
}
const apiClient = {
  delete: async () => undefined,
  get: async (path: string) => {
    if (path.endsWith('/mandatory-actions') || connectorView === 'mandatory') {
      const response = mandatory.get(path)
      if (response !== undefined) return response
    }
    // `&slackPosting=1` is an installation whose operator has enabled Slack posting.
    if (path === '/api/comms/providers') {
      return { providers: [{ provider: 'slack', available: true }], slackPosting: params.get('slackPosting') === '1' }
    }
    const nessieApps = nessieAppsPage(path)
    if (nessieApps) {
      calls.push({ body: null, path })
      return nessieApps
    }
    if (path === `/api/agent-app-connection-requests/${app.id}`) {
      calls.push({ body: null, path })
      return connectorView === 'offer' ? privateSourceCard
        : connectorView === 'builtin' ? builtinCard
          : connectorView === 'sign-in' ? { ...connectorCard, action: 'begin', status: 'offered', selectedCatalogEntryId: null }
            // A vendor that registers no client: the card asks for the person's own app.
            : params.get('ownClient') === '1'
              ? { ...connectorCard, status: 'needs_client', redirectUri: OWN_CLIENT_REDIRECT_URI }
              : connectorCard
    }
    if (connectorView === 'edit-audience' && path === `/api/apps/${connector}`) {
      return { ...connectorApp, connections: [editableAccount] }
    }
    if (connectorView === 'account-modes' && path === '/api/apps/stripe') {
      return { ...connectorApp, connections: stripeAccounts.map(account => ({ ...account })) }
    }
    if (path === `/api/apps/${connector}`) return { ...connectorApp, connections: secretSaved ? [
      { ...recoveryConnection, id: '33333333-3333-3333-3333-333333333333', status: 'connected' },
    ] : [] }
    if (path === '/api/users') return [{ id: '99999999-9999-4999-8999-999999999999', displayName: 'Morgan Rivers' }]
    if (path === '/api/projects') return [{ id: '22222222-2222-2222-2222-222222222222', name: 'Fixture project' }]
    if (path === '/api/mcp/tools') return [
      { enabled: true, id: 'tool-active-a', mcpInstanceId: '33333333-3333-3333-8333-333333333333', policyKey: 'tool-active-a', requiresExplicitGrant: true, status: 'active' },
      { enabled: true, id: 'tool-active-b', mcpInstanceId: '33333333-3333-3333-8333-333333333333', policyKey: 'tool-active-b', requiresExplicitGrant: true, status: 'active' },
      { enabled: true, id: 'tool-active-c', mcpInstanceId: '33333333-3333-3333-8333-333333333333', policyKey: 'tool-active-c', requiresExplicitGrant: true, status: 'active' },
      { enabled: true, id: 'tool-waiting-a', mcpInstanceId: pendingConnectionId, policyKey: 'tool-waiting-a', requiresExplicitGrant: true, status: 'pending_review' },
      { enabled: true, id: 'tool-waiting-b', mcpInstanceId: pendingConnectionId, policyKey: 'tool-waiting-b', requiresExplicitGrant: true, status: 'pending_review' },
    ]
    if (path === '/api/mcp/tools/policy-targets') { policyCalls.push(path); return [{ agentKind: 'shared', id: '99999999-9999-4999-8999-999999999999', name: 'Fixture researcher', role: 'Researcher', toolPolicy: {} }] }
    return []
  },
  patch: async (path: string) => {
    policyCalls.push(path)
    const patchCount = policyCalls.filter((call) => call.includes('/policy-targets/')).length
    if (window.__appConnectScopeFixture.failPolicyPatchAt === patchCount) {
      throw new Error('rate limited')
    }
    return {}
  },
  post: async (path: string, body: unknown) => {
    calls.push({ body, path })
    if (connectorView === 'account-modes' && path.endsWith('/toolset')) {
      const account = stripeAccounts.find(row => path === '/api/app-connections/' + row.id + '/toolset')
      if (!account || typeof (body as { full?: unknown })?.full !== 'boolean') throw new Error('Invalid toolset')
      account.fullToolset = (body as { full: boolean }).full
      return { connectionId: account.id, fullToolset: account.fullToolset }
    }
    if (connectorView === 'mandatory' && path.endsWith('/connect')) return mandatory.connect(path)
    if (path.endsWith('/secret')) {
      if (params.get('failSecret') === '1') throw new Error('The key could not be saved. Check the details and try again.')
      // The server's refusal of an address that resolves to a private network, by field and never by value.
      if (params.get('failSecret') === 'unreachable') {
        throw new ApiClientError('This address cannot be reached from Nessie.', 'CONNECTION_FIELDS_INVALID', 400,
          { connectionFields: [{ key: 'subdomain', code: 'unreachable' }] })
      }
      secretSaved = true
      return { placement: 'personal' }
    }
    if (path.endsWith('/reconnect') && secretSaved) {
      return { connectionId: recoveryConnection.id, status: 'connected', toolCount: 3 }
    }
    // The server's refusal of an address other than the one an existing connection holds.
    if (params.get('failConnect') === 'different' && (path.endsWith('/connect') || path.endsWith('/begin'))) {
      throw new ApiClientError('This app is already connected here at a different address.',
        'CONNECTION_FIELDS_INVALID', 400, { connectionFields: fixtureConnectors[connector].connectionFields
          .map((field) => ({ key: field.key, code: 'different' })) })
    }
    if (path.startsWith('/api/apps/') && path.endsWith('/connect')
      && window.__appConnectScopeFixture.failConnectCode) {
      throw Object.assign(new Error('private upstream response'), {
        code: window.__appConnectScopeFixture.failConnectCode,
      })
    }
    if (path.endsWith('/refresh-capabilities')) {
      if (window.__appConnectScopeFixture.refreshFailure === 'request') {
        throw new Error('permission revoked')
      }
      if (window.__appConnectScopeFixture.refreshFailure === 'probe') {
        return { connectionId: recoveryConnection.id, status: 'error', toolCount: 0 }
      }
      return { connectionId: recoveryConnection.id, status: 'connected', toolCount: 3 }
    }
    if (connectorView && secretSaved) return { connectionId: '33333333-3333-3333-3333-333333333333', status: 'connected' }
    if (connectorView && connector === 'asana') return {
      connectionId: '33333333-3333-3333-3333-333333333333',
      status: 'authorize', authorizationUrl: 'https://app.asana.com/-/oauth_authorize?fixture=1',
    }
    if (connectorView && connector === 'google-analytics') return {
      connectionId: '33333333-3333-3333-3333-333333333333',
      status: 'authorize', authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?fixture=1',
    }
    if (connectorView && connector === 'zendesk') return {
      connectionId: '33333333-3333-3333-3333-333333333333',
      status: 'authorize', authorizationUrl: 'https://acme.zendesk.com/oauth/authorizations/new?fixture=1',
    }
    // A service account: connect asks for its id and secret, then Nessie signs in by itself.
    if (connectorView && (connector === 'mongodb-atlas' || connector === 'shopify-admin')) return path.endsWith('/client')
      ? { connectionId: '33333333-3333-3333-3333-333333333333', status: 'connected' }
      : { connectionId: '33333333-3333-3333-3333-333333333333', status: 'needs_client', serviceAccount: true }
    // A vendor that registers no client: connect asks for the person's own, which then signs in.
    if (connectorView && connector === 'servicenow' && params.get('ownClient') === '1'
      && !path.endsWith('/client')) return {
      connectionId: '33333333-3333-3333-3333-333333333333', status: 'needs_client', redirectUri: OWN_CLIENT_REDIRECT_URI,
    }
    if (connectorView && connector === 'servicenow') return {
      connectionId: '33333333-3333-3333-3333-333333333333',
      status: 'authorize', authorizationUrl: 'https://acme.service-now.com/oauth_auth.do?fixture=1',
    }
    if (connectorView && connector === 'quickbooks-online') return {
      connectionId: '33333333-3333-3333-3333-333333333333',
      status: 'authorize', authorizationUrl: 'https://appcenter.intuit.com/connect/oauth2?fixture=1',
    }
    if (connectorView && connector === 'google-ads') return {
      connectionId: '33333333-3333-3333-3333-333333333333',
      status: 'authorize',
      authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?access_type=offline&prompt=consent&fixture=1',
    }
    return { connectionId: '33333333-3333-3333-3333-333333333333', status: 'needs_secret' }
  },
  put: async (path: string, body: Pick<AppConnectionSummaryRecord, 'scopeType' | 'customAudience'> & { scopeId?: string }) => {
    calls.push({ path, body })
    if (path.endsWith('/mandatory-actions')) return mandatory.put(body as unknown as Parameters<typeof mandatory.put>[0])
    if (path === `/api/app-connections/${editableAccount.id}/audience`) {
      editableAccount = { ...editableAccount, scopeType: body.scopeType, scopeId: body.scopeId ?? editableAccount.id,
        customAudience: body.customAudience }
    }
    return {}
  },
} as unknown as ApiClient

Object.assign(window, {
  __appConnectScopeFixture: {
    calls, failConnectCode: null, failPolicyPatchAt: null, policyCalls, refreshFailure: null,
  },
})
window.localStorage.setItem('nessie.admin.token', 'app-connect-scope-e2e')
window.fetch = async (input) => {
  const url = new URL(requestUrl(input), window.location.origin)
  if (url.pathname === '/api/auth/me') return Response.json({ data: {
    auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
    context: { bootstrapMode: false, organizationId: '77777777-7777-4777-8777-777777777777', projectId: null, teamId: null },
    session: { issuedAt: '2026-09-09T00:00:00.000Z', sessionId: 'app-connect-scope-e2e' },
    user: { displayName: 'Fixture owner', email: 'fixture@example.test', id: '88888888-8888-4888-8888-888888888888', roleIds: ['owner'], superAdmin: false },
  } })
  return Response.json({ data: [] })
}

const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('App connection fixture root is missing.')
const Fixture = () => {
  const [dialogOpen, setDialogOpen] = useState(!connectorView || connectorView === 'connect')
  const [connectorScope, setConnectorScope] = useState<AppConnectScopeChoice>('user')
  const [reconnecting, setReconnecting] = useState<AppConnectionSummaryRecord | null>(null)
  return (
  <QueryClientProvider client={queryClient}>
    <AuthSessionProvider><ApiClientProvider client={apiClient}><BrowserRouter><ToastProvider>
      <main className="min-h-screen bg-[color:var(--bg)] p-4 text-[color:var(--tx)] sm:p-8">
        {['request', 'ordinary', 'offer', 'sign-in', 'builtin'].includes(connectorView ?? '') ? <ChannelMessageBody readOnly
          message={{ id: app.id, threadId: app.id, role: 'assistant',
            content: connectorView === 'offer' ? privateSourceReason : connectorView === 'builtin' ? builtinReason
              : 'A read-only connection for your work.',
            attachmentCount: 0, createdAt: '2026-11-16T00:00:00.000Z',
            metadata: connectorView !== 'ordinary' ? { appSetupCard: { card: {
              kind: 'app_connect_request', requestId: app.id, schemaVersion: 1,
            } } } : {},
          }}
          canDelete={false} canEdit={false} meUserId={app.id} token={null} isExternalAgentConversation={false}
          renderContent={(text) => text} isEditingMessage={false} editingContent="" updatePending={false}
          onStartEdit={() => undefined} onChangeEditingContent={() => undefined} onSubmitEdit={() => undefined}
          onCancelEdit={() => undefined} onAddReaction={() => undefined} onConfirmDelete={() => undefined}
          resolveReactorName={() => 'Fixture owner'}
        /> : connectorView === 'shelf' ? <IntegrationsShelf onBrowseAll={() => undefined} />
          : connectorView === 'mandatory' ? <MandatoryActionsDialog />
          : connectorView === 'edit-audience' || connectorView === 'account-modes' ? <EditableAccounts />
          : connectorView === 'slack-page' ? <Routes>
            <Route path="/admin/apps/integrations/:slug" element={<IntegrationPage />} />
          </Routes> : connectorView ? (
          <div className="grid gap-6">
            <AppDetailHero app={connectorApp} onConnect={() => setDialogOpen(true)} />
            <AppConnectTab app={connectorApp}
              onConnect={(scope) => { setConnectorScope(scope); setDialogOpen(true) }} />
          </div>
        ) : null}
        <AppConnectDialog
          app={connectorView ? connectorApp : app}
          initialScope={connectorScope}
          onClose={() => {
            setDialogOpen(false)
            setReconnecting(null)
          }}
          open={dialogOpen || reconnecting !== null}
          reconnectConnection={reconnecting}
        />
        {!connectorView ? <>
        <section className="mx-auto mt-8 max-w-3xl" aria-label="Mixed review access fixture">
          <AppAgentAccessList app={mixedAccessApp} />
        </section>
        <section className="mx-auto mt-8 max-w-3xl" aria-label="Account recovery fixture">
          <AppConnectionsList
            app={recoveryApp}
            onConnectAnother={() => undefined}
            onReconnect={setReconnecting}
          />
        </section>
        </> : null}
      </main>
    </ToastProvider></BrowserRouter></ApiClientProvider></AuthSessionProvider>
  </QueryClientProvider>
  )
}
await initializeLocalization()
// `?view=slack-page`: the Slack page itself, at its own address.
if (connectorView === 'slack-page') history.replaceState(null, '', `/admin/apps/integrations/slack${location.search}`)
createRoot(root).render(<Fixture />)
