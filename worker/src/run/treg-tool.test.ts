import assert from 'node:assert/strict'
import test from 'node:test'
import { tregSessionKey } from '@nessie/runtime'
import { UiLanguageSchema } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { tregCard } from './treg-card.js'
import { runTregTool, tregConsentScope, tregGrantFilter } from './treg-tool.js'

const args = { operation: 'youtube.video.comments', query: 'video', reason: 'I can check what viewers asked about.' }
const identity = { userId: 'owner', teamId: 'team', organizationId: 'org' }
const key = tregConsentScope(identity, args.operation)

test('a Treg grant cannot cross a person, team, organisation, service or sign-in', () => {
  for (const field of Object.keys(identity)) {
    assert.notEqual(tregConsentScope({ ...identity, [field]: 'other' }, args.operation), key)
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
    const card = tregCard(language, args)
    assert.equal(card.message, args.reason)
    assert.ok(card.title.includes(args.operation))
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
  const services: NonNullable<Parameters<typeof runTregTool>[2]> = {
    postAgentCard: async (_ctx, _run, input) => {
      cards++
      assert.equal(input.tregConsentKey, key)
      assert.deepEqual(input.respondentUserIds, ['owner'])
      const prepared = { tool: 'treg_lookup', arguments: args }
      assert.deepEqual(input.preparedActions, { session: prepared, account: prepared })
      return { cardId: 'card', messageId: 'post', restricted: false }
    },
    runTregLookup: async () => { calls++; return { operation: args.operation, output: [] } },
  }
  await assert.rejects(runTregTool(context, { ...args, approved: true }, services))
  await assert.rejects(runTregTool({ ...context, run: { ...context.run, interactive: false } }, args, services))
  const run = () => runTregTool(context, args, services)
  assert.equal((await run()).deliveredToConversation, true)
  assert.equal((await run()).deliveredToConversation, true)
  assert.match((await run()).outputPreview, /declined/)
  assert.equal(calls, 0)
  assert.equal(cards, 1)
  await run()
  assert.equal(calls, 1)
  assert.equal(rows.length, 0)
})
