import assert from 'node:assert/strict'
import test from 'node:test'
import { RESEARCH_SEARCH_TOOL, ResearchSearch } from '../src/builtin-treg.js'
import { BUILTIN_TOOL_DEFINITIONS, WORKFLOW_TOOL_IDS } from '../src/builtin-tools.js'
import { researchCredits, runTregLookup } from '../src/treg.js'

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
const lookup = { operation: 'treg.google.keywords.ideas', revision: 'd'.repeat(64),
  parameters: { keyword: 'zelený čaj', country: 'cz', limit: 3 } }
const args = { ...lookup, ceilingMicro: 50_000, reason: 'I can find related search terms.' }

test('only public tool search is a standing grant, with no paid selector or workflow entry', () => {
  const tool = RESEARCH_SEARCH_TOOL
  assert.equal(BUILTIN_TOOL_DEFINITIONS.filter(t => t.id === tool.id).length, 1)
  assert.equal(BUILTIN_TOOL_DEFINITIONS.some(t => ['treg_lookup', 'web_google_keywords_ideas'].includes(t.id)), false)
  assert.equal(WORKFLOW_TOOL_IDS.has(tool.id), false)
  assert.ok(tool.requiresLiveRequester && tool.requiresExplicitGrant && tool.requiresPersonalAssistantGrant)
  assert.equal(tool.category, 'web')
  assert.deepEqual(Object.keys(tool.parameters.properties), ['query', 'offset'])
  assert.equal(researchCredits(50_000), 65)
  assert.equal(researchCredits(220_000), 286)
})

test('search is a signed, unmetered metadata request and cannot submit parameters', async () => {
  const result = await runTregLookup({ action: 'search', query: 'porovnání cen', offset: 5 }, {
    ...options, transport: async (_url, init) => {
      assert.deepEqual(JSON.parse(String(init?.body)), { action: 'search', query: 'porovnání cen', offset: 5 })
      assert.equal(new Headers(init?.headers).get('x-nessie-context'), 'signed')
      return Response.json({ output: { tools: [], nextOffset: null } })
    },
  })
  assert.deepEqual(result, { tools: [], nextOffset: null })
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
      attribution: { ...options.attribution, teamId } }), ['茶'])
  }
  assert.equal(keys[0], keys[1])
  assert.notEqual(keys[1], keys[2])
  await runTregLookup({ ...args, operation: 'treg.google.keywords.trends' }, {
    ...options, transport: async (_url, init) => {
      assert.equal(JSON.parse(String(init?.body)).operation, 'treg.google.keywords.trends')
      assert.notEqual(new Headers(init?.headers).get('idempotency-key'), keys[0])
      return Response.json({ output: [] })
    },
  })
})

test('a personal account, invalid options and incomplete identity never reach the provider', async () => {
  for (const extra of [{ operation: 'google-search-console.sites' }, { operation: '../tools' },
    { operation: 'x.user.posts' }, { headers: {} }, { account: 'other' }, { approvedMicrocredits: '0' }, { approved: true }, { limit: 21 }]) {
    assert.throws(() => ResearchSearch.parse({ query: 'keyword ideas', ...extra }))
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
