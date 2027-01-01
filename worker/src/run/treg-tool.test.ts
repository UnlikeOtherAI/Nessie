import assert from 'node:assert/strict'
import test from 'node:test'
import { BUILTIN_TOOL_DEFINITIONS, TREG_PUBLIC_TOOL_IDS, tregSessionKey } from '@nessie/runtime'
import { UiLanguageSchema } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { authorizeToolCall } from './tool-policy.js'
import { tregCard } from './treg-card.js'
import { runTregTool, tregConsentScope, tregGrantFilter } from './treg-tool.js'

const toolName = 'web_youtube_video_comments'
const operation = 'youtube.video.comments'
const args = { query: 'video', reason: 'I can check what viewers asked about.' }
const identity = { userId: 'owner', teamId: 'team', organizationId: 'org' }
const key = tregConsentScope(identity, operation)

test('a Treg grant cannot cross a person, team, organisation, service or sign-in', () => {
  for (const field of Object.keys(identity)) {
    assert.notEqual(tregConsentScope({ ...identity, [field]: 'other' }, operation), key)
  }
  assert.notEqual(tregConsentScope(identity, 'youtube.video.detail'), key)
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
    const card = tregCard(language, { ...args, label: 'YouTube comments' })
    assert.equal(card.message, args.reason)
    assert.equal(card.title, 'YouTube comments')
    assert.match(JSON.stringify(card.blocks), /65.*30/)
    assert.deepEqual(card.actions.map(a => [a.key, a.submits]), [['session', true], ['no', false], ['account', true]])
  }
})

test('only a matching stored grant can dispatch. No, pending and forged arguments never do', async () => {
  let calls = 0
  let cards = 0
  const rows: unknown[] = [null, null, null, { status: 'open' }, null, { status: 'resolved' }, { id: 'granted' }]
  const context = {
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
      const prepared = { tool: toolName, arguments: args }
      assert.deepEqual(input.preparedActions, { session: prepared, account: prepared })
      return { cardId: 'card', messageId: 'post', restricted: false }
    },
    runTregLookup: async (name, input) => {
      calls++
      assert.equal(name, toolName)
      assert.deepEqual(input, args)
      return { toolName: name, output: [] }
    },
  }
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
  await run()
  assert.equal(calls, 1)
  assert.equal(rows.length, 0)
})

test('granting one public tool leaves other tools unavailable, even on the same platform', () => {
  for (const kind of ['shared', 'personal_assistant'] as const) {
    const canUse = (id: string, liveRequester = true) => authorizeToolCall(
      id, new Set(TREG_PUBLIC_TOOL_IDS), BUILTIN_TOOL_DEFINITIONS, { [toolName]: true }, null, kind, { liveRequester },
    ).allowed
    assert.equal(canUse(toolName), true)
    assert.equal(canUse(toolName, false), false)
    assert.equal(canUse('web_youtube_video_detail'), false)
    assert.equal(canUse('web_google_keywords_ideas'), false)
  }
})
