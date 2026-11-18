import assert from 'node:assert/strict'
import test from 'node:test'

import { FIRST_PARTY_TOOL_METADATA_KEY } from '@nessie/mcp-manage'
import { loadNessieAppManifest } from '@nessie/nessie-apps/load'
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

const MANIFEST = loadNessieAppManifest()
/** A catalogue row's default transport as the deploy-time sync writes it for an API app. */
const apiAppTransport = (slug: string) => {
  const entry = MANIFEST.entries.find((candidate) => candidate.slug === slug)
  assert.ok(entry?.kind === 'api', slug)
  return { transport: 'first_party', provider: 'api', definition: slug, app: entry.definition }
}

const apiAppRow = (definition: string, toolName: string, effect: 'read' | 'draft' | 'write',
  auth: { headerName: string; valuePrefix: string } | { method: 'basic' | 'bearer' | 'oauth2' }): RowSeed => ({
  id: `${definition}-${toolName}`, toolName, scopeType: 'team', scopeId: 'team-1',
  authMethod: 'method' in auth ? auth.method : 'api_key',
  authConfig: 'method' in auth ? { method: auth.method } : { method: 'api_key', ...auth },
  catalogName: definition, catalogVisibility: 'public',
  defaultTransportConfig: apiAppTransport(definition),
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

const build = (rows: RowSeed[], vendor: ReturnType<typeof scripted>, secret = 'vendor-key') => {
  const counters = { remote: 0, usage: [] as Array<Record<string, unknown>> }
  const consumedSources = createConsumedSourceSink()
  const toolset = buildMcpToolset(
    makeMcpPrisma(rows, { credentialOverrideRef: 'secret_key', onConnectorUsage: (data) => { counters.usage.push(data) } }),
    'org-1', null, mcpActorContext(),
    { agentId: 'agent-1', agentKind: 'shared', channelId: 'channel-1' },
    { organizationId: 'org-1', actorId: 'agent-1' },
    {
      consumedSources,
      secretResolver: { resolve: async (ref) => (ref === 'secret_key' ? secret : null) },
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

test('each new app\'s writes carry the write marker the approval rule reads, and its reads do not', async () => {
  const vendor = scripted()
  const rows = [
    apiAppRow('freshdesk', 'ticket_reply', 'write', { method: 'basic' }),
    apiAppRow('freshdesk', 'ticket_note_add', 'write', { method: 'basic' }),
    apiAppRow('freshdesk', 'tickets_list', 'read', { method: 'basic' }),
    apiAppRow('zendesk', 'ticket_comment_add', 'write', { method: 'oauth2' }),
    apiAppRow('zendesk', 'search', 'read', { method: 'oauth2' }),
    apiAppRow('telegram', 'message_send', 'write', { method: 'bearer' }),
    apiAppRow('telegram', 'updates_list', 'read', { method: 'bearer' }),
    apiAppRow('wordpress', 'post_publish', 'write', { method: 'oauth2' }),
    apiAppRow('wordpress', 'post_draft_create', 'draft', { method: 'oauth2' }),
    apiAppRow('woocommerce', 'order_note_add', 'write', { method: 'basic' }),
    apiAppRow('shopify', 'order_note_update', 'write', { method: 'oauth2' }),
    apiAppRow('square', 'order_create', 'write', { method: 'bearer' }),
    apiAppRow('square', 'invoice_draft_create', 'draft', { method: 'bearer' }),
    apiAppRow('quickbooks-online', 'invoice_create', 'write', { method: 'oauth2' }),
    apiAppRow('mailchimp', 'member_add', 'write', { method: 'bearer' }),
    apiAppRow('vercel', 'deployment_redeploy', 'write', { method: 'bearer' }),
    apiAppRow('bamboohr', 'whos_out_list', 'read', { method: 'basic' }),
    apiAppRow('linkedin', 'post_create', 'write', { method: 'oauth2' }),
    apiAppRow('twilio', 'message_send', 'write', { method: 'basic' }),
    apiAppRow('twilio', 'call_create', 'write', { method: 'basic' }),
    apiAppRow('twilio', 'messages_list', 'read', { method: 'basic' }),
    apiAppRow('whatsapp-business', 'template_send', 'write', { method: 'bearer' }),
    apiAppRow('whatsapp-business', 'text_send', 'write', { method: 'bearer' }),
    apiAppRow('whatsapp-business', 'templates_list', 'read', { method: 'bearer' }),
    apiAppRow('google-ads', 'search', 'read', { method: 'oauth2' }),
  ].map(granted)
  const toolset = await build(rows, vendor).toolset
  const marked = toolset.entries.map((entry) => [entry.registryEntryId, entry.firstPartyWrite ?? false])
  assert.deepEqual(Object.fromEntries(marked), {
    'freshdesk-ticket_reply': true, 'freshdesk-ticket_note_add': true, 'freshdesk-tickets_list': false,
    'zendesk-ticket_comment_add': true, 'zendesk-search': false,
    'telegram-message_send': true, 'telegram-updates_list': false,
    'wordpress-post_publish': true, 'wordpress-post_draft_create': false, 'woocommerce-order_note_add': true,
    'shopify-order_note_update': true, 'square-order_create': true, 'square-invoice_draft_create': false,
    'quickbooks-online-invoice_create': true, 'mailchimp-member_add': true, 'vercel-deployment_redeploy': true,
    'bamboohr-whos_out_list': false, 'linkedin-post_create': true,
    'twilio-message_send': true, 'twilio-call_create': true, 'twilio-messages_list': false,
    'whatsapp-business-template_send': true, 'whatsapp-business-text_send': true,
    'whatsapp-business-templates_list': false, 'google-ads-search': false,
  })
})

test('a Telegram token in the request address reaches no result, usage row or log line', async () => {
  const TOKEN = '555000111:AAE-worker_Leak-check'
  const lines: string[] = []
  const methods = ['log', 'info', 'warn', 'error', 'debug'] as const
  const originals = methods.map((name) => console[name])
  for (const name of methods) console[name] = (...args: unknown[]) => { lines.push(args.map(String).join(' ')) }
  try {
    for (const [status, body] of [[200, { ok: true, result: { id: 1 } }], [500, { description: `bot${TOKEN}` }],
      [429, { ok: false }], [403, { ok: false }]] as const) {
      const seen: string[] = []
      const vendor = { seen: [], http: {
        resolveHost: async () => ['93.184.216.34'],
        fetchImpl: (async (url: URL) => {
          seen.push(url.toString())
          return new Response(JSON.stringify(body), { status })
        }) as unknown as PinnedFetch,
      } }
      const { toolset: pending, counters, consumedSources } = build(
        [granted(apiAppRow('telegram', 'bot_get', 'read', { method: 'bearer' }))], vendor, TOKEN)
      const toolset = await pending
      const result = await toolset.dispatch('mcp_bot_get', {}, 'call-1')
      assert.deepEqual(seen, [`https://api.telegram.org/bot${TOKEN}/getMe`], 'the vendor did receive the token')
      const recorded = JSON.stringify({ result, usage: counters.usage, sources: consumedSources.list() })
      assert.equal(recorded.includes(TOKEN), false, `HTTP ${status} recorded the token`)
      assert.equal(recorded.includes('api.telegram.org/bot'), false, `HTTP ${status} recorded the address`)
      assert.equal(counters.usage.length, 1)
    }
  } finally {
    methods.forEach((name, index) => { console[name] = originals[index]! })
  }
  assert.equal(lines.some((line) => line.includes('555000111')), false)
})
