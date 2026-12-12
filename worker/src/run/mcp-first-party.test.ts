import assert from 'node:assert/strict'
import test from 'node:test'

import { CONNECTOR_ACCOUNT_IDS } from '@nessie/schemas'
import { FIRST_PARTY_TOOL_METADATA_KEY } from '@nessie/mcp-manage'
import type { PinnedFetch } from '@nessie/runtime'

import { buildMcpToolset } from './mcp-toolset.js'
import {
  currentAllowedGrantFor,
  makeMcpPrisma,
  mcpActorContext,
  type RowSeed,
} from './mcp-toolset-fixtures.js'
import type { ToolDispatchResult } from './tool-dispatch.js'

/**
 * A first-party connector's row through the run's toolset: exposed like any
 * protected connector's, dispatched in-process by its provider's handler with
 * the connection's own credential and organisation, and counted, rechecked
 * and recovered exactly as a remote connector's call is.
 */

const TENANT = '6a7b8c9d-0e1f-4a2b-8c3d-4e5f60718293'
const XERO_AUTH = {
  method: 'oauth2',
  authorizationUrl: 'https://login.xero.com/identity/connect/authorize',
  tokenUrl: 'https://identity.xero.com/connect/token',
  scopes: ['offline_access', 'accounting.invoices'],
  resourceIndicator: false,
  clientSource: 'operator_or_instance',
}

const xeroRow = (overrides: Partial<RowSeed> = {}): RowSeed => ({
  id: 'xero-organisation-get',
  toolName: 'organisation_get',
  scopeType: 'organization',
  scopeId: 'org-1',
  authMethod: 'oauth2',
  authConfig: XERO_AUTH,
  catalogName: 'xero',
  catalogVisibility: 'public',
  defaultTransportConfig: { transport: 'first_party', provider: 'xero' },
  instanceTransportConfig: { tenant: { id: TENANT, name: 'Demo Company (UK)' } },
  metadata: { [FIRST_PARTY_TOOL_METADATA_KEY]: { provider: 'xero', effect: 'read' } },
  annotations: { readOnlyHint: true },
  requiresExplicitGrant: true,
  ...overrides,
})

const granted = (row: RowSeed): RowSeed => ({ ...row, grants: [currentAllowedGrantFor(row)] })

/** Xero, scripted beneath the provider's one sender. */
const scriptedXero = (answers: Array<{ status: number; json: unknown }>) => {
  const seen: Array<{ url: string; headers: Record<string, string> }> = []
  const fetchImpl: PinnedFetch = async (url, init) => {
    seen.push({ url: url.toString(), headers: Object.fromEntries(new Headers(init.headers as [string, string][])) })
    const answer = answers[Math.min(seen.length - 1, answers.length - 1)] ?? { status: 500, json: {} }
    return new Response(JSON.stringify(answer.json), { status: answer.status,
      headers: { 'content-type': 'application/json' } })
  }
  return { seen, http: { fetchImpl, resolveHost: async () => ['93.184.216.34'], sleep: async () => undefined } }
}
const ORGANISATION = { status: 200, json: { Organisations: [{ Name: 'Demo Company (UK)', BaseCurrency: 'GBP' }] } }

const build = (rows: RowSeed[], xero: ReturnType<typeof scriptedXero>, counters = { remote: 0, usage: 0 }) =>
  buildMcpToolset(
    makeMcpPrisma(rows, { credentialOverrideRef: 'secret_xero', onConnectorUsage: () => { counters.usage += 1 } }),
    'org-1',
    null,
    mcpActorContext(),
    { agentId: 'agent-1', agentKind: 'shared', channelId: 'channel-1' },
    { organizationId: 'org-1', actorId: 'agent-1' },
    {
      secretResolver: { resolve: async (ref) => (ref === 'secret_xero' ? 'xero-access-token' : null) },
      firstParty: { http: xero.http },
      dispatchMcpTool: async (): Promise<ToolDispatchResult> => {
        counters.remote += 1
        return { success: true, output: 'dialled', raw: null }
      },
    },
  )

test('a first-party tool reaches only an agent granted it', async () => {
  const xero = scriptedXero([ORGANISATION])
  assert.deepEqual((await build([xeroRow()], xero)).entries, [])
  const toolset = await build([granted(xeroRow())], xero)
  assert.deepEqual(toolset.entries.map((entry) => [entry.originalToolName, entry.connectorLabel]),
    [['organisation_get', 'xero']])
  assert.equal(xero.seen.length, 0, 'building a toolset calls nothing')
})

test('a first-party call runs in-process with the connection\'s credential and organisation, and is counted', async () => {
  const xero = scriptedXero([ORGANISATION])
  const counters = { remote: 0, usage: 0 }
  const toolset = await build([granted(xeroRow())], xero, counters)
  const result = await toolset.dispatch('mcp_organisation_get', {}, 'call-1')
  assert.equal(result.success, true)
  assert.match(result.output, /"name":"Demo Company \(UK\)"/)
  assert.equal(counters.remote, 0, 'nothing is dialled over MCP')
  assert.equal(counters.usage, 1, 'the call is recorded like any connector call')
  assert.deepEqual(xero.seen.map((request) => request.url), ['https://api.xero.com/api.xro/2.0/Organisation'])
  assert.equal(xero.seen[0]?.headers.authorization, 'Bearer xero-access-token')
  assert.equal(xero.seen[0]?.headers['xero-tenant-id'], TENANT)
})

test('two Stripe accounts in one team expose distinct labels and dispatch with their own keys', async () => {
  const rows = ['Shop', 'Events'].map((accountLabel): RowSeed => ({
    id: accountLabel, accountLabel, toolName: 'account_get', catalogEntryId: CONNECTOR_ACCOUNT_IDS.stripe,
    catalogName: 'Stripe', scopeType: 'team', scopeId: 'team-1', authMethod: 'api_key',
    authConfig: { method: 'api_key', headerName: 'Authorization', valuePrefix: 'Bearer ' },
    credentialRef: 'secret_' + accountLabel, defaultTransportConfig: { transport: 'first_party', provider: 'stripe' },
    metadata: { [FIRST_PARTY_TOOL_METADATA_KEY]: { provider: 'stripe', effect: 'read' } },
  }))
  const provider = scriptedXero(rows.map(row => ({ status: 200, json: { id: 'acct_' + row.id } })))
  const toolset = await buildMcpToolset(makeMcpPrisma(rows), 'org-1', null, mcpActorContext(),
    { agentId: 'agent-1', agentKind: 'shared', channelId: 'channel-1' }, { organizationId: 'org-1', actorId: 'agent-1' },
    { firstParty: { http: provider.http }, secretResolver: { resolve: async ref =>
      rows.some(row => row.credentialRef === ref) ? 'rk_test_fixture' + ref.slice('secret_'.length) : null } })
  assert.equal(new Set(toolset.entries.map(entry => entry.exposedName)).size, 2)
  for (const row of rows) {
    const entry = toolset.entries.find(item => item.description.startsWith('[' + row.id + ']'))
    assert.ok(entry)
    const response = await toolset.dispatch(entry.exposedName, {})
    assert.equal(response.success, true, response.output)
    assert.equal(JSON.parse(response.output).id, 'acct_' + row.id)
    assert.equal(provider.seen.at(-1)?.headers.authorization, 'Bearer rk_test_fixture' + row.id)
  }
})

test('GA4 discovery honors account mode and consent, with a fresh check before dispatch', async () => {
  const row: RowSeed = {
    id: 'ga4', toolName: 'admin_beta_properties_patch', catalogEntryId: CONNECTOR_ACCOUNT_IDS['google-analytics'],
    catalogName: 'google-analytics', scopeType: 'user', scopeId: 'user-1', authMethod: 'oauth2',
    authConfig: { method: 'oauth2' }, defaultTransportConfig: { transport: 'first_party', provider: 'google-analytics' },
    metadata: { [FIRST_PARTY_TOOL_METADATA_KEY]: { provider: 'google-analytics', effect: 'write' } },
  }
  const vendor = scriptedXero([{ status: 200, json: { name: 'properties/1' } }])
  let scope = 'analytics.edit'
  const discover = () => buildMcpToolset(makeMcpPrisma([row], { credentialOverrideRef: 'secret_user' }),
    'org-1', null, mcpActorContext(), { agentId: 'agent-1', agentKind: 'shared', channelId: 'channel-1' },
    { organizationId: 'org-1', actorId: 'agent-1' }, { firstParty: { http: vendor.http },
      secretResolver: { resolve: async () => JSON.stringify({
        token: 'fixture', analyticsScopes: ['https://www.googleapis.com/auth/' + scope],
      }) },
    })
  assert.deepEqual((await discover()).entries, [])
  row.fullToolset = true
  const toolset = await discover()
  const [entry] = toolset.entries
  assert.ok(entry?.firstPartyWrite)
  const args = { name: 'properties/1', updateMask: 'displayName', body: { displayName: 'Updated' } }
  assert.equal((await toolset.dispatch(entry.exposedName, args)).success, true)
  scope = 'analytics.readonly'
  assert.deepEqual((await discover()).entries, [])
  assert.equal((await toolset.dispatch(entry.exposedName, args)).success, false)
  scope = 'analytics.edit'
  row.fullToolset = false
  assert.equal((await toolset.dispatch(entry.exposedName, args)).success, false)
  assert.equal(vendor.seen.length, 1)
})

test('a grant withdrawn after the run started stops the call before anything is sent', async () => {
  const row = granted(xeroRow())
  const xero = scriptedXero([ORGANISATION])
  const counters = { remote: 0, usage: 0 }
  const toolset = await build([row], xero, counters)
  row.grants = []
  const result = await toolset.dispatch('mcp_organisation_get', {}, 'call-1')
  assert.equal(result.success, false)
  assert.match(result.output, /no longer authorized/)
  assert.equal(xero.seen.length, 0)
  assert.equal(counters.usage, 0)
})

test('a first-party entry\'s row without its stored class is never exposed', async () => {
  const xero = scriptedXero([ORGANISATION])
  const unclassed = granted(xeroRow({ metadata: {} }))
  assert.deepEqual((await build([unclassed], xero)).entries, [])
  const mislabelled = granted(xeroRow({ metadata: { [FIRST_PARTY_TOOL_METADATA_KEY]: { provider: 'xero', effect: 'pay' } } }))
  assert.deepEqual((await build([mislabelled], xero)).entries, [])
})

test('a connection with no organisation chosen answers so, and sends nothing', async () => {
  const xero = scriptedXero([ORGANISATION])
  const toolset = await build([granted(xeroRow({ instanceTransportConfig: {} }))], xero)
  const result = await toolset.dispatch('mcp_organisation_get', {}, 'call-1')
  assert.equal(result.success, false)
  assert.match(result.output, /no Xero organisation is chosen/)
  assert.equal(xero.seen.length, 0)
})

test('a rejected token surfaces as the connector failure the recovery reads, never as a tool answer', async () => {
  const xero = scriptedXero([{ status: 401, json: { Title: 'Unauthorized' } }])
  const counters = { remote: 0, usage: 0 }
  const toolset = await build([granted(xeroRow())], xero, counters)
  const result = await toolset.dispatch('mcp_organisation_get', {}, 'call-1')
  // Without a run to recover (no `recovery` option) the toolset reports the
  // McpAuthError it caught; `worker/test/xero-first-party-recovery.test.ts`
  // drives the same failure through a run and its paused routine.
  assert.equal(result.success, false)
  assert.equal(result.output, 'MCP dispatch error: Xero rejected this connection\'s sign-in (HTTP 401).')
  assert.equal(counters.usage, 1)
})
