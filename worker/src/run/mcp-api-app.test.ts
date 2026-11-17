import assert from 'node:assert/strict'
import test from 'node:test'

import { FIRST_PARTY_TOOL_METADATA_KEY } from '@nessie/mcp-manage'
import type { PinnedFetch } from '@nessie/runtime'

import { createConsumedSourceSink } from './execute/disclosure-basis.js'
import { buildMcpToolset } from './mcp-toolset.js'
import { currentAllowedGrantFor, makeMcpPrisma, mcpActorContext, type RowSeed } from './mcp-toolset-fixtures.js'
import type { ToolDispatchResult } from './tool-dispatch.js'

/**
 * An API app's row through the run's toolset, unchanged from any first-party
 * connector's: exposed only with its grant, run in-process by the `api`
 * provider, recorded as connector usage, rechecked before the call, and its
 * output stamped with the connection's scope for disclosure.
 */

const apiAppRow = (definition: 'brave-search' | 'discord', toolName: string, effect: 'read' | 'write',
  auth: { headerName: string; valuePrefix: string }): RowSeed => ({
  id: `${definition}-${toolName}`, toolName, scopeType: 'team', scopeId: 'team-1',
  authMethod: 'api_key', authConfig: { method: 'api_key', ...auth },
  catalogName: definition, catalogVisibility: 'public',
  defaultTransportConfig: { transport: 'first_party', provider: 'api', definition },
  metadata: { [FIRST_PARTY_TOOL_METADATA_KEY]: { provider: 'api', definition, effect } },
  annotations: { readOnlyHint: effect === 'read' },
  requiresExplicitGrant: true,
})
const braveRow = apiAppRow('brave-search', 'web_search', 'read', { headerName: 'X-Subscription-Token', valuePrefix: '' })
const sendRow = apiAppRow('discord', 'message_send', 'write', { headerName: 'Authorization', valuePrefix: 'Bot ' })
const granted = (row: RowSeed): RowSeed => ({ ...row, grants: [currentAllowedGrantFor(row)] })

const scripted = () => {
  const seen: Array<{ url: string; headers: Record<string, string> }> = []
  const fetchImpl: PinnedFetch = async (url, init) => {
    seen.push({ url: url.toString(), headers: Object.fromEntries(new Headers(init.headers as [string, string][])) })
    return new Response(JSON.stringify({ web: { results: [{ title: 'Nessie' }] } }), { status: 200 })
  }
  return { seen, http: { fetchImpl, resolveHost: async () => ['93.184.216.34'] } }
}

const build = (rows: RowSeed[], vendor: ReturnType<typeof scripted>) => {
  const counters = { remote: 0, usage: [] as Array<Record<string, unknown>> }
  const consumedSources = createConsumedSourceSink()
  const toolset = buildMcpToolset(
    makeMcpPrisma(rows, { credentialOverrideRef: 'secret_key', onConnectorUsage: (data) => { counters.usage.push(data) } }),
    'org-1', null, mcpActorContext(),
    { agentId: 'agent-1', agentKind: 'shared', channelId: 'channel-1' },
    { organizationId: 'org-1', actorId: 'agent-1' },
    {
      consumedSources,
      secretResolver: { resolve: async (ref) => (ref === 'secret_key' ? 'vendor-key' : null) },
      firstParty: { http: vendor.http },
      dispatchMcpTool: async (): Promise<ToolDispatchResult> => {
        counters.remote += 1
        return { success: true, output: 'dialled', raw: null }
      },
    },
  )
  return { toolset, counters, consumedSources }
}

test('an API app call runs in-process, is recorded as usage and stamps its scope for disclosure', async () => {
  const vendor = scripted()
  const { toolset: pending, counters, consumedSources } = build([granted(braveRow)], vendor)
  const toolset = await pending
  assert.deepEqual(toolset.entries.map((entry) => entry.originalToolName), ['web_search'])
  assert.equal(toolset.entries[0]?.firstPartyWrite, undefined)
  const result = await toolset.dispatch('mcp_web_search', { q: 'nessie works', count: 3 }, 'call-1')
  assert.equal(result.success, true)
  assert.match(result.output, /"title":"Nessie"/)
  assert.equal(counters.remote, 0, 'nothing is dialled over MCP')
  assert.equal(counters.usage.length, 1)
  assert.equal(counters.usage[0]?.success, true)
  assert.deepEqual(vendor.seen.map((request) => request.url),
    ['https://api.search.brave.com/res/v1/web/search?q=nessie+works&count=3'])
  assert.equal(vendor.seen[0]?.headers['x-subscription-token'], 'vendor-key')
  assert.equal(vendor.seen[0]?.headers.authorization, undefined)
  // The fixture resolves the person's own credential, so the output is theirs as well as the team's.
  assert.deepEqual(consumedSources.list(), [{ scopeType: 'user', scopeId: 'user-1' }, { scopeType: 'team', scopeId: 'team-1' }])
})

test('a withdrawn grant stops an API app call before anything is sent or recorded', async () => {
  const row = granted(braveRow)
  const vendor = scripted()
  const { toolset: pending, counters, consumedSources } = build([row], vendor)
  const toolset = await pending
  row.grants = []
  const result = await toolset.dispatch('mcp_web_search', { q: 'nessie' }, 'call-1')
  assert.equal(result.success, false)
  assert.match(result.output, /no longer authorized/)
  assert.equal(vendor.seen.length, 0)
  assert.equal(counters.usage.length, 0)
  assert.equal(consumedSources.size(), 0)
})

test('a write operation\'s entry carries its stored effect; a row stored for another definition is never exposed', async () => {
  const vendor = scripted()
  const write = await build([granted(sendRow)], vendor).toolset
  assert.deepEqual(write.entries.map((entry) => [entry.originalToolName, entry.firstPartyWrite]),
    [['message_send', true]])
  const crossed = granted({ ...braveRow, metadata: { [FIRST_PARTY_TOOL_METADATA_KEY]:
    { provider: 'api', definition: 'discord', effect: 'read' } } })
  assert.deepEqual((await build([crossed], vendor).toolset).entries, [])
  const unknown = granted({ ...braveRow, defaultTransportConfig: { transport: 'first_party', provider: 'api',
    definition: 'not-shipped' } })
  assert.deepEqual((await build([unknown], vendor).toolset).entries, [])
})
