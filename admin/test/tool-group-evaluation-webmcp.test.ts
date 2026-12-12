import assert from 'node:assert/strict'
import test from 'node:test'
import { registerToolGroupEvaluationWebMcp } from '../src/lib/tool-group-evaluation-webmcp'
import { createToolGroupEvaluationTransport } from '../src/facades/inference-models/tool-group-evaluation'

type Definition = { name: string;
  inputSchema: { additionalProperties?: boolean; properties?: unknown; required?: string[] }
  annotations: { readOnlyHint: boolean; consequentialHint: boolean; untrustedContentHint: boolean }
  execute: (input: unknown, options: { signal: AbortSignal }) => Promise<unknown> }
type Registration = { definition: Definition; signal: AbortSignal }
type EvaluationApi = Parameters<typeof createToolGroupEvaluationTransport>[0]
type Call = { method: string; path: string; body?: unknown }
const base = '/api/v1/inference/tool-group-evaluations'
const campaignId = '3237c06a-bb6f-48ef-b514-cd7c1a337494'
const selector = { bankHash: 'a'.repeat(64), caseId: 'fixture', variantId: 'cs-natural',
  modelPreset: 'qwen3.8-27b', repeat: 1, trialId: '72833e99-f747-5c7f-8d68-3c7a289a25d7' } as const
const metadata = { suiteId: 'core-v1', bankHash: selector.bankHash, caseBankHash: 'b'.repeat(64),
  catalogueHash: 'c'.repeat(64), rubricVersion: 'frozen-v1', rubricHash: 'd'.repeat(64), protocol: 'fixed-v1',
  settings: { maxTurns: 8, maxOutputTokens: 2048, maxTotalOutputTokens: 16384,
    reasoningEffort: 'medium', repeats: 2 },
  models: { 'qwen3.8-27b': { provider: 'openai-compatible', serviceId: 'alibaba', modelName: 'qwen3.8-27b' } },
} as const
const createdAt = '2026-10-28T19:00:00.000Z'
const suite = { ...metadata, trials: [selector] }
// Synthetic fixture intent only; this is not the user's campaign cap.
const creditBudgetIntent = { limitCredits: '12.340000' }
const createInput = { suiteId: 'core-v1', trialIds: [selector.trialId], lineage: { kind: 'initial' },
  creditBudgetIntent } as const
const funding = { state: 'ready', policyId: 'fixture-policy', policyVersion: 1, failureCode: null }
const campaign = { ...metadata, campaignId, lineage: createInput.lineage, sourceRevision: 'fixture-revision',
  plannedSelectors: [selector], createdAt, creditBudgetIntent, funding }
const summary = { campaignId, suiteId: metadata.suiteId, bankHash: selector.bankHash, lineage: createInput.lineage,
  sourceRevision: campaign.sourceRevision, plannedTrialCount: 1, createdAt, funding }
const page = { data: [summary], meta: { hasMore: true, nextCursor: 'server-next', prevCursor: null, total: 2 } }
const record = { selector, state: 'completed', sourceRevision: campaign.sourceRevision, startedAt: createdAt,
  finishedAt: createdAt, journal: [], result: null, failureCode: null,
  meteringStatus: 'not_recorded', invocationIds: [], usageEventIds: [] }
const attempt = { ...record, campaignId, attemptId: '4d266e28-cfc6-4ab6-8240-554999ceda08' }
const claimInput = { campaignId, trialId: selector.trialId }
const invocationId = 'fixture-invocation_42'
const reconciliation = { id: '1da6fe16-2d9b-4b46-a1a2-e15cb204f8c0', evidenceSha256: 'e'.repeat(64),
  resolution: 'unknown', observedAt: createdAt, appended: true }
const options = () => ({ signal: new AbortController().signal })
const fixture = (overrides: Partial<EvaluationApi> = {}) => {
  const calls: Call[] = []
  const api: EvaluationApi = {
    get: (async (path: string) => {
      calls.push({ method: 'GET', path })
      if (path === `${base}/suites`) return [suite]
      if (path === `${base}/campaigns/${campaignId}`) return campaign
      if (path === `${base}/campaigns/${campaignId}/trials/${selector.trialId}`) return attempt
      return record
    }) as EvaluationApi['get'],
    getPage: (async (path: string) => {
      calls.push({ method: 'GET_PAGE', path }); return page
    }) as EvaluationApi['getPage'],
    post: (async (path: string, body: unknown) => {
      calls.push({ method: 'POST', path, body })
      if (path.endsWith('/reconcile')) return reconciliation
      return path === `${base}/campaigns` || path.endsWith('/prepare') ? campaign : attempt
    }) as EvaluationApi['post'],
    ...overrides,
  }
  return { calls, transport: createToolGroupEvaluationTransport(api) }
}
const nativeDocument = (registered: Registration[], register?: () => Promise<void>) => ({ modelContext: {
  registerTool: async (definition: Definition, registration: { signal: AbortSignal }) => {
    registered.push({ definition, signal: registration.signal })
    await register?.()
  },
} }) as unknown as Document
const tool = (registered: Registration[], name: string) =>
  registered.find(row => row.definition.name === name)!.definition

test('native tools separate creation, one claim, and reads, with strict schemas and retirement', async () => {
  const registered: Registration[] = []
  const { transport, calls } = fixture()
  const dispose = await registerToolGroupEvaluationWebMcp(nativeDocument(registered), transport)
  assert.deepEqual(registered.map(row => row.definition.name), [
    'tool_group_evaluation_manifest', 'tool_group_evaluation_trial', 'tool_group_evaluation_result',
    'tool_group_evaluation_suites', 'tool_group_evaluation_campaign_create', 'tool_group_evaluation_campaigns',
    'tool_group_evaluation_campaign', 'tool_group_evaluation_campaign_prepare',
    'tool_group_evaluation_campaign_trial', 'tool_group_evaluation_campaign_result',
    'tool_group_evaluation_campaign_reconcile', 'tool_group_evaluation_reconcile',
  ])
  assert.ok(registered.every(row => row.definition.inputSchema.additionalProperties === false))
  const writes = registered.filter(row => row.definition.annotations.consequentialHint)
  assert.deepEqual(writes.map(row => row.definition.name), [
    'tool_group_evaluation_campaign_create', 'tool_group_evaluation_campaign_prepare',
    'tool_group_evaluation_campaign_trial', 'tool_group_evaluation_campaign_reconcile', 'tool_group_evaluation_reconcile',
  ])
  assert.ok(registered.every(({ definition: { annotations } }) =>
    annotations.readOnlyHint !== annotations.consequentialHint))
  assert.ok(registered.every(row => row.definition.annotations.untrustedContentHint))
  assert.deepEqual(await tool(registered, 'tool_group_evaluation_suites').execute({}, options()), [suite])
  for (const input of [null, [], { messages: [] }]) {
    await assert.rejects(tool(registered, 'tool_group_evaluation_manifest').execute(input, options()))
    await assert.rejects(tool(registered, 'tool_group_evaluation_suites').execute(input, options()))
  }
  assert.equal(calls.length, 1)
  dispose()
  assert.ok(registered.every(row => row.signal.aborted))
  await assert.rejects(tool(registered, 'tool_group_evaluation_campaign_trial')
    .execute(claimInput, options()), /expired/)
  assert.equal(calls.length, 1)
})

test('a browser without native WebMCP or with an expired scope gets no substitute API or registration', async () => {
  const document = {} as Document
  const { transport, calls } = fixture()
  const dispose = await registerToolGroupEvaluationWebMcp(document, transport)
  dispose()
  assert.equal('modelContext' in document, false)
  const registered: Registration[] = []
  const scope = new AbortController()
  scope.abort()
  await registerToolGroupEvaluationWebMcp(nativeDocument(registered), transport, scope.signal)
  assert.equal(registered.length, 0)
  assert.equal(calls.length, 0)
})

test('the selected-team client uses fixed routes and preserves server-owned campaign IDs and cursor metadata', async () => {
  const { transport, calls } = fixture()
  await transport.manifest()
  assert.deepEqual(await transport.suites(), [suite])
  assert.deepEqual(await transport.createCampaign(createInput), campaign)
  assert.deepEqual(await transport.campaigns({ cursor: 'opaque/+?=', limit: 10, direction: 'forward' }), page)
  assert.deepEqual(await transport.campaign({ campaignId }), campaign)
  assert.deepEqual(await transport.run(claimInput), attempt)
  assert.deepEqual(await transport.read(claimInput), attempt)
  assert.deepEqual(await transport.legacy(selector), record)
  assert.deepEqual(await transport.readLegacy({ trialId: selector.trialId }), record)
  assert.deepEqual(calls, [
    { method: 'GET', path: `${base}/manifest` },
    { method: 'GET', path: `${base}/suites` },
    { method: 'POST', path: `${base}/campaigns`, body: createInput },
    { method: 'GET_PAGE', path: `${base}/campaigns?cursor=opaque%2F%2B%3F%3D&limit=10&direction=forward` },
    { method: 'GET', path: `${base}/campaigns/${campaignId}` },
    { method: 'POST', path: `${base}/campaigns/${campaignId}/trials`, body: { trialId: selector.trialId } },
    { method: 'GET', path: `${base}/campaigns/${campaignId}/trials/${selector.trialId}` },
    { method: 'GET', path: `${base}/trials/${selector.trialId}` },
    { method: 'GET', path: `${base}/trials/${selector.trialId}` },
  ])
})

test('strict campaign, claim, legacy and history inputs reject authority, prompts, routes and caller namespaces', async () => {
  const { transport, calls } = fixture()
  for (const extra of [{ messages: [] }, { url: 'https://other.example' }, { model: 'substitute' },
    { actorId: 'another-person' }, { teamId: 'another-team' }, { funding: 'personal' },
    { campaignId }, { executionId: 'caller-owned' }]) {
    await assert.rejects(transport.createCampaign({ ...createInput, ...extra }))
    if (!Object.hasOwn(extra, 'campaignId')) await assert.rejects(transport.run({ ...claimInput, ...extra }))
    await assert.rejects(transport.readLegacy({ trialId: selector.trialId, ...extra }))
    await assert.rejects(transport.campaigns(extra))
  }
  for (const input of [{ ...createInput, suiteId: 'arbitrary' },
    { ...createInput, lineage: { kind: 'initial', teamId: 'another-team' } },
    { ...createInput, trialIds: [] }, { ...createInput, trialIds: [selector.trialId, selector.trialId] },
    { ...createInput, trialIds: Array.from({ length: 937 }, () => selector.trialId) }]) {
    await assert.rejects(transport.createCampaign(input))
  }
  await assert.rejects(transport.run({ ...claimInput, campaignId: 'https://other.example' }))
  await assert.rejects(transport.read({ ...claimInput, sourceRevision: 'caller-owned' }))
  await assert.rejects(transport.campaign({ campaignId, trialId: selector.trialId }))
  await assert.rejects(transport.legacy({ ...selector, messages: [] }))
  for (const input of [{ limit: 101 }, { limit: 0 }, { cursor: '' }, { direction: 'anywhere' }]) {
    await assert.rejects(transport.campaigns(input))
  }
  assert.deepEqual(calls, [])
})

test('legacy trial and result tools only read receipts and refuse a mismatched selector', async () => {
  const registered: Registration[] = []
  const { transport, calls } = fixture()
  const dispose = await registerToolGroupEvaluationWebMcp(nativeDocument(registered), transport)
  for (const name of ['tool_group_evaluation_trial', 'tool_group_evaluation_result']) {
    assert.equal(tool(registered, name).annotations.readOnlyHint, true)
  }
  await tool(registered, 'tool_group_evaluation_trial').execute(selector, options())
  await tool(registered, 'tool_group_evaluation_result').execute({ trialId: selector.trialId }, options())
  await assert.rejects(transport.legacy({ ...selector, repeat: 2 }), /does not match/)
  assert.deepEqual(calls.map(call => call.method), ['GET', 'GET', 'GET'])
  dispose()
})

test('a lost execution response is read back without a second POST or automatic redispatch', async () => {
  let posts = 0
  const lost = new Error('The response was lost after server acceptance.')
  const { transport, calls } = fixture({ post: (async () => { posts++; throw lost }) as EvaluationApi['post'] })
  await assert.rejects(transport.run(claimInput), error => error === lost)
  assert.equal(posts, 1)
  assert.deepEqual(await transport.read(claimInput), attempt)
  assert.equal(posts, 1)
  assert.deepEqual(calls, [{ method: 'GET', path: `${base}/campaigns/${campaignId}/trials/${selector.trialId}` }])
})

test('a lost campaign-create response recovers through paged history and the owning plan without retrying creation', async () => {
  let posts = 0
  const { transport, calls } = fixture({ post: (async () => {
    posts++
    throw new Error('The creation response was lost.')
  }) as EvaluationApi['post'] })
  await assert.rejects(transport.createCampaign(createInput), /response was lost/)
  const history = await transport.campaigns({ limit: 1 })
  assert.equal(history.meta?.nextCursor, 'server-next')
  assert.deepEqual(await transport.campaign({ campaignId: history.data[0]!.campaignId }), campaign)
  assert.equal(posts, 1)
  assert.deepEqual(calls.map(call => call.method), ['GET_PAGE', 'GET'])
})

test('native handles keep the latest same-scope transport and retire synchronously on a scope change', async () => {
  const registered: Registration[] = []
  const first = fixture()
  const renewed = fixture()
  let current = first.transport
  const scope = new AbortController()
  const dispose = await registerToolGroupEvaluationWebMcp(nativeDocument(registered), () => current, scope.signal)
  await tool(registered, 'tool_group_evaluation_campaign').execute({ campaignId }, options())
  current = renewed.transport
  await tool(registered, 'tool_group_evaluation_campaign').execute({ campaignId }, options())
  assert.equal(registered.length, 12)
  assert.equal(first.calls.length, 1)
  assert.equal(renewed.calls.length, 1)
  scope.abort()
  assert.ok(registered.every(row => row.signal.aborted))
  await assert.rejects(tool(registered, 'tool_group_evaluation_campaign_trial')
    .execute(claimInput, options()), /expired/)
  assert.equal(renewed.calls.length, 1)
  dispose()
})

test('scope retirement during asynchronous registration stops additional tools and expires the first callback', async () => {
  const registered: Registration[] = []
  const { transport, calls } = fixture()
  const scope = new AbortController()
  let release: () => void = () => undefined
  const blocked = new Promise<void>(resolve => { release = resolve })
  const registration = registerToolGroupEvaluationWebMcp(
    nativeDocument(registered, () => blocked), transport, scope.signal)
  assert.equal(registered.length, 1)
  scope.abort()
  release()
  await assert.rejects(registration, /expired/)
  assert.equal(registered.length, 1)
  assert.ok(registered[0]!.signal.aborted)
  await assert.rejects(registered[0]!.definition.execute({}, options()), /expired/)
  assert.equal(calls.length, 0)
})

test('partial native registration failure retires every previously registered tool', async () => {
  const registered: Registration[] = []
  const { transport } = fixture()
  await assert.rejects(registerToolGroupEvaluationWebMcp(nativeDocument(registered, async () => {
    if (registered.length === 2) throw new Error('Native registration failed.')
  }), transport), /registration failed/)
  assert.equal(registered.length, 2)
  assert.ok(registered.every(row => row.signal.aborted))
})

test('browser cancellation fences responses without cancelling or replaying an accepted claim', async () => {
  const registered: Registration[] = []
  const caller = new AbortController()
  let finish: (value: unknown) => void = () => undefined
  let posts = 0
  const accepted = new Promise(resolve => { finish = resolve })
  const { transport } = fixture({ post: (async () => { posts++; return accepted }) as EvaluationApi['post'] })
  const dispose = await registerToolGroupEvaluationWebMcp(nativeDocument(registered), transport)
  const pending = tool(registered, 'tool_group_evaluation_campaign_trial')
    .execute(claimInput, { signal: caller.signal })
  assert.equal(posts, 1)
  caller.abort()
  finish(attempt)
  await assert.rejects(pending, /expired/)
  assert.deepEqual(await tool(registered, 'tool_group_evaluation_campaign_result')
    .execute(claimInput, options()), attempt)
  await assert.rejects(tool(registered, 'tool_group_evaluation_campaign_trial').execute(claimInput,
    { signal: caller.signal }), /expired/)
  assert.equal(posts, 1)
  dispose()
})

test('late old-scope results are refused and a replacement scope receives independent handles', async () => {
  const registered: Registration[] = []
  const firstScope = new AbortController()
  let finish: (value: unknown) => void = () => undefined
  const pendingResponse = new Promise(resolve => { finish = resolve })
  const first = fixture({ get: (async () => pendingResponse) as EvaluationApi['get'] })
  const disposeFirst = await registerToolGroupEvaluationWebMcp(
    nativeDocument(registered), first.transport, firstScope.signal)
  const pending = tool(registered, 'tool_group_evaluation_campaign').execute({ campaignId }, options())
  firstScope.abort()
  const secondScope = new AbortController()
  const replacement: Registration[] = []
  const second = fixture()
  const disposeSecond = await registerToolGroupEvaluationWebMcp(
    nativeDocument(replacement), second.transport, secondScope.signal)
  finish(campaign)
  await assert.rejects(pending, /expired/)
  disposeFirst()
  assert.ok(replacement.every(row => !row.signal.aborted))
  assert.deepEqual(await tool(replacement, 'tool_group_evaluation_campaign')
    .execute({ campaignId }, options()), campaign)
  assert.equal(second.calls.length, 1)
  disposeSecond()
})

test('campaign creation requires an explicit exact CREDIT intent without defaults, guesses or conversion', async () => {
  const { transport, calls } = fixture()
  const { creditBudgetIntent: omittedIntent, ...withoutIntent } = createInput
  assert.equal(omittedIntent.limitCredits, '12.340000')
  await assert.rejects(transport.createCampaign(withoutIntent))
  for (const limitCredits of [undefined, 1, -1, '1e3', '-1', '00', '1.0000001', '1 USD', '100000000000000']) {
    await assert.rejects(transport.createCampaign({ ...createInput, creditBudgetIntent: { limitCredits } }))
  }
  await assert.rejects(transport.createCampaign({ ...createInput,
    creditBudgetIntent: { ...creditBudgetIntent, fundingOwner: 'caller-owned' } }))
  assert.equal(calls.length, 0)
  assert.deepEqual(await transport.createCampaign(createInput), campaign)
  assert.deepEqual(calls[0]?.body, createInput)
  assert.equal((calls[0]?.body as typeof createInput).creditBudgetIntent.limitCredits, '12.340000')
  const registered: Registration[] = []
  const dispose = await registerToolGroupEvaluationWebMcp(nativeDocument(registered), transport)
  assert.ok(tool(registered, 'tool_group_evaluation_campaign_create')
    .inputSchema.required?.includes('creditBudgetIntent'))
  dispose()
})

test('explicit preparation and reconciliation use only fixed owned-ID routes and minimal bodies', async () => {
  const registered: Registration[] = []
  const { transport, calls } = fixture()
  const dispose = await registerToolGroupEvaluationWebMcp(nativeDocument(registered), transport)
  assert.deepEqual(await tool(registered, 'tool_group_evaluation_campaign_prepare')
    .execute({ campaignId }, options()), campaign)
  assert.deepEqual(await tool(registered, 'tool_group_evaluation_campaign_reconcile')
    .execute({ ...claimInput, invocationId }, options()), reconciliation)
  assert.deepEqual(await tool(registered, 'tool_group_evaluation_reconcile')
    .execute({ trialId: selector.trialId, invocationId }, options()), reconciliation)
  assert.deepEqual(calls, [
    { method: 'POST', path: `${base}/campaigns/${campaignId}/prepare`, body: {} },
    { method: 'POST', path: `${base}/campaigns/${campaignId}/trials/${selector.trialId}/reconcile`, body: { invocationId } },
    { method: 'POST', path: `${base}/trials/${selector.trialId}/reconcile`, body: { invocationId } },
  ])
  dispose()
})

test('preparation cannot change intent or ownership and reconciliation cannot accept private proof or settlement claims', async () => {
  const { transport, calls } = fixture()
  for (const extra of [{ creditBudgetIntent: { limitCredits: '999' } }, { limitCredits: '999' }, { ownerId: 'other' },
    { fundingParent: 'other' }, { url: 'https://other.example' }, { teamId: 'other' }]) {
    await assert.rejects(transport.prepareCampaign({ campaignId, ...extra }))
  }
  for (const extra of [{ resolution: 'settled' }, { proof: {} }, { cost: '0' }, { source: 'caller-owned' },
    { actorId: 'other' }, { funding: 'personal' }, { evidenceSha256: 'e'.repeat(64) }]) {
    await assert.rejects(transport.reconcile({ ...claimInput, invocationId, ...extra }))
    await assert.rejects(transport.reconcileLegacy({ trialId: selector.trialId, invocationId, ...extra }))
  }
  for (const invalid of ['', 'https://other.example', 'a'.repeat(201)]) {
    await assert.rejects(transport.reconcile({ ...claimInput, invocationId: invalid }))
  }
  await assert.rejects(transport.prepareCampaign({ campaignId: '../another' }))
  await assert.rejects(transport.reconcileLegacy({ ...claimInput, invocationId }))
  assert.deepEqual(calls, [])
})

test('a lost preparation response reads the same identity before an explicit same-ID preparation', async () => {
  const unknown = { ...campaign, funding: { ...funding, state: 'unknown', failureCode: 'ACKNOWLEDGEMENT_LOST' } }
  const posts: Call[] = []
  const reads: string[] = []
  const { transport } = fixture({
    get: (async (path: string) => { reads.push(path); return unknown }) as EvaluationApi['get'],
    post: (async (path: string, body: unknown) => {
      posts.push({ method: 'POST', path, body })
      if (posts.length === 1) throw new Error('The preparation response was lost.')
      return campaign
    }) as EvaluationApi['post'],
  })
  await assert.rejects(transport.prepareCampaign({ campaignId }), /response was lost/)
  assert.equal(posts.length, 1)
  assert.deepEqual(await transport.campaign({ campaignId }), unknown)
  assert.equal(posts.length, 1)
  assert.deepEqual(await transport.prepareCampaign({ campaignId }), campaign)
  assert.deepEqual(posts, Array.from({ length: 2 }, () => ({
    method: 'POST', path: `${base}/campaigns/${campaignId}/prepare`, body: {},
  })))
  assert.deepEqual(reads, [`${base}/campaigns/${campaignId}`])
})

test('safe funding and evidence responses reject private extras, and lost reconciliation is never retried automatically', async () => {
  const held = { ...campaign, creditBudgetIntent: null,
    funding: { state: 'held', policyId: null, policyVersion: null, failureCode: 'INTENT_MISSING' } }
  const old = fixture({ get: (async () => held) as EvaluationApi['get'] })
  assert.deepEqual(await old.transport.campaign({ campaignId }), held)
  const privateResponse = fixture({ post: (async () => ({
    ...reconciliation, privateProof: {},
  })) as EvaluationApi['post'] })
  await assert.rejects(privateResponse.transport.reconcile({ ...claimInput, invocationId }))
  const privateFunding = fixture({ get: (async () => ({ ...campaign,
    funding: { ...funding, privateOrigin: {} } })) as EvaluationApi['get'] })
  await assert.rejects(privateFunding.transport.campaign({ campaignId }))
  let posts = 0
  const lost = fixture({ post: (async () => {
    posts++; throw new Error('Lost evidence receipt.')
  }) as EvaluationApi['post'] })
  await assert.rejects(lost.transport.reconcile({ ...claimInput, invocationId }), /Lost evidence receipt/)
  assert.equal(posts, 1)
  assert.deepEqual(await lost.transport.read(claimInput), attempt)
  assert.equal(posts, 1)
})
