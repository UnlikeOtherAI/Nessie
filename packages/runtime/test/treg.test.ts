import assert from 'node:assert/strict'
import test from 'node:test'
import { readTregLookup, TREG_PUBLIC_TOOLS, TREG_PUBLIC_TOOL_IDS } from '../src/builtin-treg.js'
import { BUILTIN_TOOL_DEFINITIONS, WORKFLOW_TOOL_IDS } from '../src/builtin-tools.js'
import { runTregLookup } from '../src/treg.js'

const options: Parameters<typeof runTregLookup>[2] = {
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
const name = 'web_google_keywords_ideas'
const lookup = { query: 'zelený čaj', country: 'cz', limit: 3 }

const args = { ...lookup, reason: 'I can find related search terms.' }

test('public lookups are independently granted builtins with only the filters each one supports', () => {
  assert.equal(TREG_PUBLIC_TOOL_IDS.size, 49)
  assert.equal(new Set(TREG_PUBLIC_TOOLS.map(tool => tool.label)).size, 49)
  assert.equal(BUILTIN_TOOL_DEFINITIONS.some(tool => tool.id === 'treg_lookup'), false)
  for (const tool of TREG_PUBLIC_TOOLS) {
    assert.equal(BUILTIN_TOOL_DEFINITIONS.filter(t => t.id === tool.id).length, 1)
    assert.equal(WORKFLOW_TOOL_IDS.has(tool.id), false)
    assert.ok(tool.requiresLiveRequester && tool.requiresExplicitGrant && tool.requiresPersonalAssistantGrant)
    assert.equal(tool.category, 'web')
    assert.equal('operation' in tool.parameters.properties, false)
    assert.equal(tool.inputSchema?.safeParse({ query: 'tea', reason: args.reason }).success, true)
    assert.throws(() => readTregLookup(tool.id, { ...args, operation: 'google.keywords.ideas' }))
  }
  assert.throws(() => readTregLookup('treg_lookup', args))
  assert.throws(() => readTregLookup('web_youtube_video_comments', args))
  assert.equal(readTregLookup('web_youtube_video_comments', { query: 'id', reason: args.reason }).operation,
    'youtube.video.comments')
})

test('Treg keeps the signed request on Ledger and binds replay protection to the run and team', async () => {
  const keys: string[] = []
  const transport: NonNullable<typeof options.transport> = async (url, init) => {
    assert.equal(String(url), 'https://ledger.example/v1/treg/lookup')
    assert.equal(init?.redirect, 'error')
    assert.deepEqual(JSON.parse(String(init?.body)), { ...lookup, operation: 'google.keywords.ideas', approvedMicrocredits: '65000000' })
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
    assert.deepEqual(await runTregLookup(name, args, { ...options, transport,
      attribution: { ...options.attribution, teamId } }), { toolName: name, output: ['茶'] })
  }
  assert.equal(keys[0], keys[1])
  assert.notEqual(keys[1], keys[2])
  await runTregLookup('web_google_keywords_trends', { query: lookup.query, reason: args.reason }, {
    ...options, transport: async (_url, init) => {
      assert.equal(JSON.parse(String(init?.body)).operation, 'google.keywords.trends')
      assert.notEqual(new Headers(init?.headers).get('idempotency-key'), keys[0])
      return Response.json({ output: [] })
    },
  })
})

test('a personal account, invalid options and incomplete identity never reach the provider', async () => {
  for (const extra of [{ operation: 'google-search-console.sites' }, { operation: '../tools' },
    { operation: 'x.user.posts' }, { headers: {} }, { account: 'other' }, { approvedMicrocredits: '0' }, { approved: true }, { limit: 21 }]) {
    assert.throws(() => readTregLookup(name, { ...args, ...extra }))
  }
  await assert.rejects(runTregLookup(name, args, { ...options, toolCallId: null }), /signed tool call/)
  await assert.rejects(runTregLookup(name, args, { ...options, ledgerIdentity: null }), /signed tool call/)
  await assert.rejects(runTregLookup(name, args, { ...options, attribution: { ...options.attribution, teamId: null } }), /team_id/)
  await assert.rejects(runTregLookup(name, args, { ...options, ledgerIdentity: {
    requestHeaders: async () => ({ 'X-Nessie-Context': 'signed' }),
  } }), /UOA identities/)
})

test('a funding refusal, duplicate or outage stops without switching accounts or repeating a call', async () => {
  for (const status of [402, 409, 502]) {
    let calls = 0
    await assert.rejects(runTregLookup(name, args, { ...options, transport: async () => {
      calls++
      return Response.json({}, { status })
    } }), status === 402 ? /402/ : status === 409 ? /already submitted/ : /502/)
    assert.equal(calls, 1)
  }
})
