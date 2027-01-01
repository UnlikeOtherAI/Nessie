import assert from 'node:assert/strict'
import test from 'node:test'
import { TREG_LOOKUP_TOOL, TregLookupInput } from '../src/builtin-treg.js'
import { BUILTIN_TOOL_DEFINITIONS, WORKFLOW_TOOL_IDS } from '../src/builtin-tools.js'
import { runTregLookup } from '../src/treg.js'

const options: Parameters<typeof runTregLookup>[1] = {
  attribution: { actorId: 'actor', agentId: 'agent', organizationId: 'org', runId: 'run',
    teamId: 'team', userId: 'user' },
  env: { LEDGER_PROXY_TOKEN: 'fixture', LEDGER_PUBLIC_URL: 'https://ledger.example/base' },
  ledgerIdentity: {
    async requestHeaders(attribution, identity) {
      assert.equal(identity?.requireUoaIdentity, true)
      assert.equal(identity?.toolCallId, attribution.toolCallId)
      return { 'X-Nessie-Context': 'signed', 'X-UOA-Delegation': 'delegated', 'X-Treg-Token': 'ignored' }
    },
  },
  toolCallId: 'tool',
  transport: async () => assert.fail('unexpected egress'),
}
const lookup = { operation: 'google.keywords.ideas', query: 'zelený čaj', country: 'cz', limit: 3 }

const args = { ...lookup, reason: 'I can find related search terms.' }

test('Treg public data requires an explicit agent grant, a live requester and approval', () => {
  assert.equal(BUILTIN_TOOL_DEFINITIONS.find(t => t.id === 'treg_lookup'), TREG_LOOKUP_TOOL)
  assert.equal(WORKFLOW_TOOL_IDS.has('treg_lookup'), false)
  assert.equal(TREG_LOOKUP_TOOL.requiresApproval, undefined)
  assert.equal(TREG_LOOKUP_TOOL.requiresLiveRequester, true)
  assert.equal(TREG_LOOKUP_TOOL.requiresExplicitGrant, true)
  assert.equal(TREG_LOOKUP_TOOL.requiresPersonalAssistantGrant, true)
})

test('Treg keeps the signed request on Ledger and binds replay protection to the run and team', async () => {
  const keys: string[] = []
  const transport: NonNullable<typeof options.transport> = async (url, init) => {
    assert.equal(String(url), 'https://ledger.example/v1/treg/lookup')
    assert.equal(init?.redirect, 'error')
    assert.deepEqual(JSON.parse(String(init?.body)), { ...lookup, approvedMicrocredits: '65000000' })
    const headers = new Headers(init?.headers)
    assert.equal(headers.get('authorization'), 'Bearer fixture')
    assert.equal(headers.get('x-nessie-context'), 'signed')
    assert.equal(headers.get('x-uoa-delegation'), 'delegated')
    assert.equal(headers.has('x-treg-token'), false)
    const key = headers.get('idempotency-key')
    assert.ok(key)
    keys.push(key)
    return Response.json({ output: ['茶'], raw: 'discard' })
  }
  for (const teamId of ['team', 'team', 'another']) {
    assert.deepEqual(await runTregLookup(args, { ...options, transport,
      attribution: { ...options.attribution, teamId } }), { operation: args.operation, output: ['茶'] })
  }
  assert.equal(keys[0], keys[1])
  assert.notEqual(keys[1], keys[2])
})

test('a personal account, invalid options and incomplete identity never reach the provider', async () => {
  for (const extra of [{ operation: 'google-search-console.sites' }, { operation: '../tools' },
    { operation: 'x.user.posts' }, { headers: {} }, { account: 'other' }, { approvedMicrocredits: '0' }, { approved: true }, { limit: 21 }]) {
    assert.equal(TregLookupInput.safeParse({ ...args, ...extra }).success, false)
  }
  await assert.rejects(runTregLookup(args, { ...options, toolCallId: null }), /signed tool call/)
  await assert.rejects(runTregLookup(args, { ...options, ledgerIdentity: null }), /signed tool call/)
  await assert.rejects(runTregLookup(args, { ...options, attribution: { ...options.attribution, teamId: null } }), /team_id/)
  await assert.rejects(runTregLookup(args, { ...options, ledgerIdentity: {
    requestHeaders: async () => ({ 'X-Nessie-Context': 'signed' }),
  } }), /UOA identities/)
})

test('a funding refusal, duplicate or outage stops without switching accounts or repeating a call', async () => {
  for (const status of [402, 409, 502]) {
    let calls = 0
    await assert.rejects(runTregLookup(args, { ...options, transport: async () => {
      calls++
      return Response.json({}, { status })
    } }), status === 402 ? /402/ : status === 409 ? /already submitted/ : /502/)
    assert.equal(calls, 1)
  }
})
