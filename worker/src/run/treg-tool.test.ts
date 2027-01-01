import assert from 'node:assert/strict'
import test from 'node:test'
import { BUILTIN_TOOL_DEFINITIONS, RESEARCH_SEARCH, ToolCatalog, tregSessionKey } from '@nessie/runtime'
import { UiLanguageSchema } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { authorizeToolCall } from './tool-policy.js'
import { researchCanonical, researchMatch } from './treg-catalog.js'
import { tregCard } from './treg-card.js'
import { runTregTool, tregConsentScope, tregGrantFilter } from './treg-tool.js'

const match = { id: 'treg.youtube.video.comments', summary: 'YouTube comments', revision: 'a'.repeat(64),
  ceilingMicro: 50_000, inputSchema: { type: 'object', required: ['video_id'], additionalProperties: false,
    properties: { video_id: { type: 'string' } } } }
const selection = { operation: match.id, revision: match.revision, ceilingMicro: match.ceilingMicro }
const args = { parameters: { video_id: 'video' }, reason: 'I can check what viewers asked about.' }
const identity = { userId: 'owner', teamId: 'team', organizationId: 'org' }
const key = tregConsentScope(identity, selection)

test('a Treg grant cannot cross a person, team, organisation, service or sign-in', () => {
  for (const field of Object.keys(identity)) {
    assert.notEqual(tregConsentScope({ ...identity, [field]: 'other' }, selection), key)
  }
  assert.notEqual(tregConsentScope(identity, { ...selection, operation: 'treg.youtube.video.detail' }), key)
  assert.notEqual(tregConsentScope(identity, { ...selection, ceilingMicro: 60_000 }), key)
  assert.notEqual(tregConsentScope(identity, { ...selection, revision: 'b'.repeat(64) }), key)
  const scope = { ...identity, tregConsentKey: key }
  const filter = tregGrantFilter(scope, 'login', 'message')
  assert.deepEqual(filter, {
    organizationId: 'org', resolvedByUserId: 'owner', status: 'resolved', tregConsentKey: key,
    OR: [
      { resolvedActionKey: 'account' },
      { resolvedActionKey: 'session', responseMessageId: 'message' },
      { resolvedActionKey: 'session', tregSessionKey: tregSessionKey('login') },
    ],
  })
  assert.notEqual(tregSessionKey('login'), tregSessionKey('other'))
  assert.equal(tregGrantFilter(scope, undefined, 'message').OR?.length, 2)
})

test('each language shows the marked-up limit and three explicit choices', () => {
  for (const language of UiLanguageSchema.options) {
    const card = tregCard(language, { ...args, label: 'YouTube comments', query: 'video', maxCredits: 65 })
    assert.equal(card.message, args.reason)
    assert.equal(card.title, 'YouTube comments')
    assert.match(JSON.stringify(card.blocks), /65.*30/)
    assert.deepEqual(card.actions.map(a => [a.key, a.submits]), [['session', true], ['no', false], ['account', true]])
  }
})

test('only a matching stored grant can dispatch. No, pending and forged arguments never do', async () => {
  let calls = 0
  let cards = 0
  const rows: unknown[] = [null, null, null, { status: 'open' }, null, { status: 'resolved' },
    { id: 'granted' }, { id: 'granted' }]
  const catalog = new ToolCatalog([])
  const context = {
    researchCatalog: catalog,
    actorContext: { actor: { actorType: 'user', actorId: 'owner' }, tenant: identity,
      actionContext: { sessionId: 'session', effectiveUserId: 'owner' } },
    agentId: 'agent', agentKind: 'personal_assistant', channel: identity,
    runContext: {}, run: { id: 'run', interactive: true, threadId: 'thread', messageId: 'message' },
    prisma: { agentCard: { findFirst: async () => rows.shift() }, user: { findUnique: async () => null } },
    toolCallId: 'tool', ledgerIdentity: {},
  } as unknown as BuiltinToolRuntimeContext
  const services: NonNullable<Parameters<typeof runTregTool>[3]> = {
    postAgentCard: async (_ctx, _run, input) => {
      cards++
      assert.equal(input.tregConsentKey, key)
      assert.deepEqual(input.respondentUserIds, ['owner'])
      const prepared = { tool: RESEARCH_SEARCH, arguments: { ...selection, ...args } }
      assert.deepEqual(input.preparedActions, { session: prepared, account: prepared })
      return { cardId: 'card', messageId: 'post', restricted: false }
    },
    runTregLookup: async request => {
      if ('action' in request) {
        assert.deepEqual(request, { action: 'search', query: 'video comments' })
        return { tools: [match], nextOffset: null }
      }
      calls++
      assert.deepEqual(request, { ...selection, ...args })
      return []
    },
  }
  assert.equal(catalog.snapshot().activeIds.length, 0)
  const found = await runTregTool(RESEARCH_SEARCH, context, { query: 'video comments' }, services)
  assert.equal(cards, 0)
  assert.equal(calls, 0)
  const toolName = catalog.snapshot().activeIds[0]!
  assert.match(toolName, /^web_data_youtube_video_comments_/)
  assert.ok(found.outputPreview.includes(toolName))
  assert.deepEqual(researchMatch(catalog, toolName), match)
  assert.equal(researchCanonical(catalog, toolName, args)?.name, RESEARCH_SEARCH)
  assert.equal(researchCanonical(new ToolCatalog([]), toolName, args), undefined)
  await assert.rejects(runTregTool(RESEARCH_SEARCH, context, { ...selection, ...args }, services))
  await assert.rejects(runTregTool(toolName, context, { ...args, parameters: { account: 'me' } }, services))
  await assert.rejects(runTregTool(toolName, context, { ...args, approved: true }, services))
  await assert.rejects(runTregTool(toolName, context, { ...args, operation: 'youtube.video.detail' }, services))
  await assert.rejects(runTregTool('treg_lookup', context, args, services))
  const background = { ...context, run: { ...context.run, interactive: false } }
  await assert.rejects(runTregTool(toolName, background, args, services))
  const run = () => runTregTool(toolName, context, args, services)
  assert.equal((await run()).deliveredToConversation, true)
  assert.equal((await run()).deliveredToConversation, true)
  assert.match((await run()).outputPreview, /declined/)
  assert.equal(calls, 0)
  assert.equal(cards, 1)
  await runTregTool(RESEARCH_SEARCH, {
    ...context, researchCatalog: new ToolCatalog([]), researchPrepared: true,
  }, { ...selection, ...args }, services)
  assert.equal(calls, 1)
  await run()
  assert.equal(calls, 2)
  assert.equal(cards, 1)
  assert.equal(rows.length, 0)
})

test('search and all loaded tools require explicit live access for both shared and personal agents', () => {
  for (const kind of ['shared', 'personal_assistant'] as const) {
    const canUse = (granted: boolean, liveRequester = true) => authorizeToolCall(
      RESEARCH_SEARCH, new Set([RESEARCH_SEARCH]), BUILTIN_TOOL_DEFINITIONS,
      { [RESEARCH_SEARCH]: granted }, null, kind, { liveRequester },
    ).allowed
    assert.equal(canUse(true), true)
    assert.equal(canUse(true, false), false)
    assert.equal(canUse(false), false)
  }
})
