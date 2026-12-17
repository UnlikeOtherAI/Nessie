import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import {
  runSlackConversationsListTool,
  runSlackMessagesSearchTool,
  runSlackThreadReadTool,
  slackLookupPointer,
} from './slack-tools.js'

/**
 * The Slack reads (docs/standards/disclosure-boundaries.md): each one records
 * the connection owner's scope in the run's sink before it returns anything,
 * because an unfed sink fails open. They read only the person's own
 * connections in the run's team, and each message at its latest version, a
 * deleted one never.
 */

const ORG = '11111111-1111-4111-8111-111111111111'
const TEAM = '33333333-3333-4333-8333-333333333333'
const OTHER_TEAM = '44444444-4444-4444-8444-444444444444'
const JANA = '22222222-2222-4222-8222-222222222222'
const PETR = '55555555-5555-4555-8555-555555555555'

type Row = Record<string, unknown>

const CONNECTIONS: Row[] = [
  { id: 'conn-jana', organizationId: ORG, teamId: TEAM, ownerUserId: JANA, provider: 'slack', status: 'active' },
  { id: 'conn-jana-other-team', organizationId: ORG, teamId: OTHER_TEAM, ownerUserId: JANA, provider: 'slack',
    status: 'active' },
  { id: 'conn-petr', organizationId: ORG, teamId: TEAM, ownerUserId: PETR, provider: 'slack', status: 'active' },
]

const event = (row: Row): Row => ({
  threadId: null, editedAt: null, senderDisplayName: null, senderExternalId: 'U01JANA', sourceUrl: null,
  isDeleted: false, version: 1, ...row,
})
const at = (minute: number) => new Date(Date.UTC(2026, 10, 17, 9, minute))

const EVENTS: Row[] = [
  event({ id: 'e1', connectionId: 'conn-jana', canonicalMessageId: 'c1', conversationId: 'C1', messageId: '1.0',
    occurredAt: at(1), contentText: 'Launch is on Friday' }),
  // c2 was edited: version 2 replaces the original text.
  event({ id: 'e2', connectionId: 'conn-jana', canonicalMessageId: 'c2', conversationId: 'C1', messageId: '2.0',
    occurredAt: at(2), contentText: 'Launch moved' }),
  event({ id: 'e2b', connectionId: 'conn-jana', canonicalMessageId: 'c2', conversationId: 'C1', messageId: '2.0',
    occurredAt: at(2), contentText: 'Launch moved to Monday', version: 2, editedAt: at(5) }),
  // c3 was deleted: its latest version is a deletion, so no version of it comes back.
  event({ id: 'e3', connectionId: 'conn-jana', canonicalMessageId: 'c3', conversationId: 'C1', messageId: '3.0',
    occurredAt: at(3), contentText: 'Launch budget is secret' }),
  event({ id: 'e3b', connectionId: 'conn-jana', canonicalMessageId: 'c3', conversationId: 'C1', messageId: '3.0',
    occurredAt: at(3), contentText: null, version: 2, isDeleted: true }),
  // A reply in c1's thread.
  event({ id: 'e4', connectionId: 'conn-jana', canonicalMessageId: 'c4', conversationId: 'C1', messageId: '4.0',
    threadId: '1.0', occurredAt: at(4), contentText: 'Friday works for me' }),
  // Jana's connection in another team, and Petr's connection: never read here.
  event({ id: 'e5', connectionId: 'conn-jana-other-team', canonicalMessageId: 'c5', conversationId: 'C9',
    messageId: '5.0', occurredAt: at(6), contentText: 'Launch elsewhere' }),
  event({ id: 'e6', connectionId: 'conn-petr', canonicalMessageId: 'c6', conversationId: 'C1', messageId: '6.0',
    occurredAt: at(7), contentText: 'Launch, says Petr' }),
]

const RESOURCES: Row[] = [
  { connectionId: 'conn-jana', externalId: 'C1', name: 'launch', resourceType: 'channel', visibility: 'private',
    syncEnabled: true },
  { connectionId: 'conn-petr', externalId: 'C7', name: 'petr-only', resourceType: 'channel', visibility: 'public',
    syncEnabled: true },
]

/** Just enough of Prisma's `where` for these reads: equality, `in`, `not`, `contains`, `gte` and `OR`. */
const matches = (row: Row, where: Row): boolean => Object.entries(where).every(([key, condition]) => {
  if (key === 'OR') return (condition as Row[]).some((branch) => matches(row, branch))
  const value = row[key]
  if (condition && typeof condition === 'object' && !(condition instanceof Date)) {
    const operator = condition as Row
    if ('in' in operator) return (operator.in as unknown[]).includes(value)
    if ('not' in operator) return value !== operator.not
    if ('contains' in operator) {
      return typeof value === 'string' && value.toLowerCase().includes(String(operator.contains).toLowerCase())
    }
    if ('gte' in operator) return (value as Date) >= (operator.gte as Date)
  }
  return value === condition
})

const ordered = (rows: Row[], orderBy: Row | Row[] | undefined): Row[] => {
  const keys = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []).flatMap((entry) => Object.entries(entry))
  return [...rows].sort((left, right) => {
    for (const [key, direction] of keys) {
      const a = left[key] as number | string | Date
      const b = right[key] as number | string | Date
      if (a < b) return direction === 'asc' ? -1 : 1
      if (a > b) return direction === 'asc' ? 1 : -1
    }
    return 0
  })
}

const table = (rows: Row[]) => ({
  findMany: async (args: { where: Row; orderBy?: Row | Row[]; take?: number }) =>
    ordered(rows.filter((row) => matches(row, args.where)), args.orderBy).slice(0, args.take ?? rows.length),
})

const buildContext = (userId: string | null = JANA) => {
  const consumedSources = createConsumedSourceSink()
  const context = {
    actorContext: {
      actionContext: { effectiveUserId: userId },
      actor: { actorId: userId ?? 'agent-1', actorType: userId ? 'user' : 'agent', roles: ['member'] },
      tenant: { organizationId: ORG, teamId: TEAM },
    },
    agentId: 'agent-1',
    agentKind: 'personal_assistant',
    channel: { id: 'home-dm', organizationId: ORG, owningTeamId: TEAM, systemChannelType: 'system_agent' },
    consumedSources,
    prisma: { commsConnection: table(CONNECTIONS), commsEvent: table(EVENTS), commsResource: table(RESOURCES) },
  } as unknown as BuiltinToolRuntimeContext
  return { consumedSources, context }
}

const messagesOf = (output: string) =>
  (JSON.parse(output) as { messages: Array<{ messageId: string; text: string; conversation: string | null }> }).messages

test('a search records the owner before it returns their Slack, and reads only their connection in this team', async () => {
  const { consumedSources, context } = buildContext()
  const result = await runSlackMessagesSearchTool(context, { query: 'launch' })

  assert.deepEqual(consumedSources.list(), [{ scopeType: 'user', scopeId: JANA }])
  const messages = messagesOf(result.outputPreview)
  assert.deepEqual(messages.map((message) => message.messageId), ['2.0', '1.0'])
  assert.equal(messages[0]?.text, 'Launch moved to Monday', 'the edited text, not the original')
  assert.equal(messages[0]?.conversation, 'launch')
  assert.doesNotMatch(result.outputPreview, /secret|elsewhere|Petr/)
})

test('a deleted message never comes back through an older version, nor through its thread', async () => {
  const { context } = buildContext()
  const search = await runSlackMessagesSearchTool(context, { query: 'budget' })
  assert.deepEqual(messagesOf(search.outputPreview), [])
  const thread = await runSlackThreadReadTool(context, { conversationId: 'C1', threadId: '1.0' })
  assert.deepEqual(messagesOf(thread.outputPreview).map((message) => message.messageId), ['1.0', '4.0'])
})

test('the thread read and the conversation list record the owner too', async () => {
  for (const run of [
    (context: BuiltinToolRuntimeContext) => runSlackThreadReadTool(context, { conversationId: 'C1', threadId: '1.0' }),
    (context: BuiltinToolRuntimeContext) => runSlackConversationsListTool(context, {}),
  ]) {
    const { consumedSources, context } = buildContext()
    const result = await run(context)
    assert.deepEqual(consumedSources.list(), [{ scopeType: 'user', scopeId: JANA }])
    assert.doesNotMatch(result.outputPreview, /petr-only/)
  }
})

test('without a Slack connection in this team, or without a person, nothing is read and nothing recorded', async () => {
  const stranger = buildContext('66666666-6666-4666-8666-666666666666')
  await assert.rejects(runSlackMessagesSearchTool(stranger.context, {}), /No Slack workspace is connected/)
  assert.deepEqual(stranger.consumedSources.list(), [])
  const nobody = buildContext(null)
  await assert.rejects(runSlackMessagesSearchTool(nobody.context, {}), /when you ask me directly/)
  assert.deepEqual(nobody.consumedSources.list(), [])
})

test('an empty Nessie channel or people lookup names the Slack tool only where it can be called', async () => {
  const holding = (userId: string | null, toolIds: string[]) => {
    const { consumedSources, context } = buildContext(userId)
    return { consumedSources, context: { ...context, resolvedBuiltinToolIds: new Set(toolIds) } }
  }
  const jana = holding(JANA, ['slack_conversations_list', 'slack_messages_search'])
  assert.match(await slackLookupPointer(jana.context, 'channels'), /^\nSlack channels .* slack_conversations_list/)
  assert.match(await slackLookupPointer(jana.context, 'people'), /^\nSlack members .* slack_messages_search .*fromId/)
  assert.deepEqual(jana.consumedSources.list(), [], 'it reads no Slack content, so it records nothing')
  // Without the tool in this run, without a Slack connection in this team, or without a person: nothing.
  assert.equal(await slackLookupPointer(holding(JANA, []).context, 'channels'), '')
  assert.equal(await slackLookupPointer(holding(JANA, ['slack_conversations_list']).context, 'people'), '')
  assert.equal(await slackLookupPointer(holding('66666666-6666-4666-8666-666666666666',
    ['slack_conversations_list']).context, 'channels'), '')
  assert.equal(await slackLookupPointer(holding(null, ['slack_conversations_list']).context, 'channels'), '')
})

test('arguments outside the declared shape are refused', async () => {
  const { context } = buildContext()
  await assert.rejects(runSlackMessagesSearchTool(context, { limit: 500 }))
  await assert.rejects(runSlackMessagesSearchTool(context, { channel: 'C1' }))
  await assert.rejects(runSlackThreadReadTool(context, { conversationId: 'C1' }))
})
