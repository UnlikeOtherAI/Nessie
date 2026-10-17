import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { WebsiteChatEventSchema, type WebsiteChatConversation, type WebsiteChatEvent } from '@nessie/schemas'
import { sendCommsWebReply } from '@nessie/team-admin'
import { z } from 'zod'

import { createHeldPolls } from '../src/services/comms/website-chat-public/held-polls.js'
import { websiteChatWorld, type WebsiteChatWorld } from './website-chat-fixture.js'

/**
 * The widget's long poll against real Postgres
 * (docs/plans/2026-10-16-website-chat/api.md → "Replies and events"): what a
 * visitor hears after a cursor — the replies actually sent, never a note or
 * an unsent row; a change of who answers or of the state — how long the
 * request waits for it, and what ends the wait early.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const AnswerSchema = z.object({ events: z.array(WebsiteChatEventSchema), cursor: z.string() }).strict()

const poll = async (
  f: WebsiteChatWorld,
  conversation: WebsiteChatConversation,
  query: { after?: string | null; wait?: number } = {},
) => {
  const search = new URLSearchParams({ wait: String(query.wait ?? 0) })
  const after = query.after === undefined ? conversation.cursor : query.after
  if (after) search.set('after', after)
  const response = await f.call('GET', `/conversations/${conversation.conversationId}/events?${search.toString()}`, {
    token: conversation.visitorToken,
  })
  assert.equal(response.statusCode, 200, response.body)
  return AnswerSchema.parse(response.json())
}

/** A person's reply through the Inbox's own send: they take the conversation, then answer it. */
const personReplies = async (f: WebsiteChatWorld, conversationId: string, body: string) => {
  await f.prisma.commsConversation.update({ where: { id: conversationId }, data: { assignedUserId: f.manager.id } })
  const [conversation, link, latest] = await Promise.all([
    f.prisma.commsConversation.findUniqueOrThrow({ where: { id: conversationId } }),
    f.prisma.commsConversationStream.findFirstOrThrow({ where: { conversationId } }),
    f.prisma.commsMessage.findFirstOrThrow({ where: { conversationId, kind: 'inbound' }, orderBy: { occurredAt: 'desc' } }),
  ])
  return sendCommsWebReply(f.prisma, {
    organizationId: f.organizationId, conversationId, streamId: link.streamId, inReplyToMessageId: latest.id,
    idempotencyKey: randomUUID(), body, expectedRevision: conversation.revision,
    expectedSendFenceRevision: conversation.sendFenceRevision,
    author: { kind: 'person', userId: f.manager.id }, authorize: async () => true,
  })
}

/** A row a broken writer could leave behind with an event: the poll must still never show it. */
const strayRow = async (f: WebsiteChatWorld, conversationId: string, row: { kind: 'note' | 'outbound'; body: string }) => {
  const message = await f.prisma.commsMessage.create({ data: {
    conversationId, kind: row.kind, body: row.body, occurredAt: new Date(), authorUserId: f.manager.id,
    ...(row.kind === 'outbound' ? { deliveryState: 'pending' as const } : {}),
  } })
  await f.prisma.commsWebsiteChatEvent.create({ data: { conversationId, messageId: message.id, kind: 'message' } })
}

const messagesOf = (events: WebsiteChatEvent[]) => events.flatMap((event) => (event.type === 'message' ? [event.message] : []))

dbTest('after its cursor the widget hears sent replies and who now answers, and never a note or an unsent row', async (t) => {
  const f = await websiteChatWorld(t)
  const conversation = await f.started()
  assert.deepEqual(await poll(f, conversation), { events: [], cursor: conversation.cursor })

  await strayRow(f, conversation.conversationId, { kind: 'note', body: 'Internal: VIP customer' })
  await personReplies(f, conversation.conversationId, 'Dobrý den, v sobotu máme otevřeno 9–12.')
  await strayRow(f, conversation.conversationId, { kind: 'outbound', body: 'Draft that never went' })

  const heard = await poll(f, conversation)
  const replies = messagesOf(heard.events)
  assert.equal(replies.length, 1)
  assert.deepEqual([replies[0]!.author, replies[0]!.authorName, replies[0]!.text],
    ['person', 'Marta', 'Dobrý den, v sobotu máme otevřeno 9–12.'])
  // The person took the conversation to answer it: the panel's status line follows.
  assert.deepEqual(heard.events.filter((event) => event.type !== 'message'), [{ type: 'handling', handling: 'person' }])
  const newest = await f.prisma.commsWebsiteChatEvent.findFirstOrThrow({
    where: { conversationId: conversation.conversationId }, orderBy: { id: 'desc' },
  })
  assert.equal(heard.cursor, `${newest.id}.person.open`)
  for (const secret of ['Internal', 'Draft', f.manager.email, f.manager.id]) {
    assert.equal(JSON.stringify(heard).includes(secret), false, secret)
  }
  // Nothing new after it.
  assert.deepEqual(await poll(f, conversation, { after: heard.cursor }), { events: [], cursor: heard.cursor })

  // A resumed conversation carries the same: the visitor's message and the sent reply.
  const resumed = await f.call('GET', `/conversations/${conversation.conversationId}`, { token: conversation.visitorToken })
  assert.deepEqual(resumed.json().messages.map((message: { author: string }) => message.author), ['visitor', 'person'])
  assert.equal(resumed.json().cursor, heard.cursor)

  // From no cursor at all the widget hears everything, and the handling and state as news.
  const fromStart = await poll(f, conversation, { after: null })
  assert.deepEqual(messagesOf(fromStart.events).map((message) => message.author), ['visitor', 'person'])
  assert.deepEqual(fromStart.events.filter((event) => event.type !== 'message'),
    [{ type: 'handling', handling: 'person' }, { type: 'state', state: 'open' }])
})

dbTest('the handling and the state are reported when they change, and the visitor’s other tab hears their message', async (t) => {
  const f = await websiteChatWorld(t)
  const conversation = await f.started()
  const agent = await f.prisma.agent.create({ data: {
    organizationId: f.organizationId, teamId: f.teamId, name: 'Podpora', visibility: 'team', agentKind: 'shared',
  } })
  await f.prisma.commsEndpointAgentAccess.create({ data: {
    organizationId: f.organizationId, endpointId: f.endpointId, agentId: agent.id, mode: 'auto',
    grantedByUserId: f.manager.id,
  } })
  const agentAnswers = await poll(f, conversation)
  assert.deepEqual(agentAnswers.events, [{ type: 'handling', handling: 'agent' }])

  // Paused automation is a conversation waiting for a person.
  await f.prisma.commsConversation.update({
    where: { id: conversation.conversationId },
    data: { automationPausedAt: new Date(), automationPausedReason: 'agent' },
  })
  const paused = await poll(f, conversation, { after: agentAnswers.cursor })
  assert.deepEqual(paused.events, [{ type: 'handling', handling: 'waiting' }])

  const clientId = randomUUID()
  await f.call('POST', `/conversations/${conversation.conversationId}/messages`, {
    token: conversation.visitorToken, payload: { text: 'Haló?', clientId },
  })
  const echoed = await poll(f, conversation, { after: paused.cursor })
  assert.deepEqual(messagesOf(echoed.events).map((message) => [message.author, message.text]), [['visitor', 'Haló?']])

  await f.prisma.commsConversation.update({ where: { id: conversation.conversationId }, data: { state: 'resolved' } })
  const resolved = await poll(f, conversation, { after: echoed.cursor })
  assert.deepEqual(resolved.events, [{ type: 'state', state: 'resolved' }])
  assert.match(resolved.cursor, /\.waiting\.resolved$/)
})

dbTest('a poll waits for a reply and answers as soon as one is sent', async (t) => {
  const f = await websiteChatWorld(t)
  const conversation = await f.started()
  const startedAt = Date.now()
  const waiting = poll(f, conversation, { wait: 15_000 })
  await new Promise((resolve) => setTimeout(resolve, 2_000))
  await f.prisma.commsConversation.update({
    where: { id: conversation.conversationId }, data: { assignedUserId: f.manager.id },
  })
  // The assignment alone is news to the panel; take it, and wait again for the reply.
  const assigned = await waiting
  assert.deepEqual(assigned.events, [{ type: 'handling', handling: 'person' }])
  const next = poll(f, conversation, { after: assigned.cursor, wait: 15_000 })
  await new Promise((resolve) => setTimeout(resolve, 2_000))
  await personReplies(f, conversation.conversationId, 'Hned to zjistím.')
  const answered = await next
  const elapsed = Date.now() - startedAt
  assert.deepEqual(messagesOf(answered.events).map((message) => message.text), ['Hned to zjistím.'])
  assert.ok(elapsed >= 4_000, `answered after ${elapsed} ms`)
  assert.ok(elapsed < 15_000, `answered after ${elapsed} ms`)
})

dbTest('a poll with nothing to say answers empty when its wait runs out, or at once when the server drains', async (t) => {
  const f = await websiteChatWorld(t)
  const conversation = await f.started()
  let startedAt = Date.now()
  const quiet = await poll(f, conversation, { wait: 2_000 })
  assert.deepEqual(quiet, { events: [], cursor: conversation.cursor })
  assert.ok(Date.now() - startedAt >= 2_000)

  startedAt = Date.now()
  const draining = poll(f, conversation, { wait: 20_000 })
  await new Promise((resolve) => setTimeout(resolve, 500))
  f.lifecycle.draining = true
  assert.deepEqual(await draining, { events: [], cursor: conversation.cursor })
  assert.ok(Date.now() - startedAt < 5_000)
})

dbTest('a replica holds a bounded number of waits per conversation and per address', async (t) => {
  const f = await websiteChatWorld(t, { heldPolls: createHeldPolls({ perConversation: 1, perAddress: 2 }) })
  const [first, second, third] = [await f.started(), await f.started(), await f.started()]
  // From where each conversation's copy ends, so nothing answers a wait early.
  const wait = (conversation: WebsiteChatConversation, ms: number, ip = '198.51.100.7') =>
    f.call('GET', `/conversations/${conversation.conversationId}/events?${new URLSearchParams({
      after: conversation.cursor ?? '', wait: String(ms) }).toString()}`, { token: conversation.visitorToken, ip })
  const holding = [wait(first, 2_500), wait(second, 2_500)]
  await new Promise((resolve) => setTimeout(resolve, 300))
  const again = await wait(first, 2_500)
  assert.equal(again.statusCode, 429, 'a second wait on one conversation')
  assert.equal(again.json().error.code, 'RATE_LIMITED')
  assert.equal(again.headers['retry-after'], '5')
  assert.equal((await wait(third, 2_500)).statusCode, 429, 'a third wait from one address')
  assert.equal((await wait(first, 0)).statusCode, 200, 'an answer without a wait holds nothing')
  assert.equal((await wait(third, 200, '192.0.2.46')).statusCode, 200, 'another address waits apart')
  for (const response of await Promise.all(holding)) assert.equal(response.statusCode, 200)
  // A finished wait is released.
  assert.equal((await wait(first, 200)).statusCode, 200)
})

dbTest('a poll names its position and its wait the way the server gave them', async (t) => {
  const f = await websiteChatWorld(t)
  const conversation = await f.started()
  const path = `/conversations/${conversation.conversationId}/events`
  for (const query of ['after=12', 'after=1.agent.later', `after=${'9'.repeat(30)}.agent.open`]) {
    const response = await f.call('GET', `${path}?${query}`, { token: conversation.visitorToken })
    assert.equal(response.statusCode, 400, query)
  }
  assert.equal((await f.call('GET', `${path}?after=1.agent.open`, { token: conversation.visitorToken })).statusCode, 200)
  for (const query of ['wait=25001', 'wait=-1', 'wait=soon', 'since=1']) {
    assert.equal((await f.call('GET', `${path}?${query}`, { token: conversation.visitorToken })).statusCode, 400, query)
  }
  assert.equal((await f.call('GET', `${path}?wait=0`)).statusCode, 401)
})
