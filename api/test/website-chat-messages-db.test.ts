import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { COMMS_AGENT_WAKE_TOPIC, WebsiteChatConversationSchema, WebsiteChatMessageSchema } from '@nessie/schemas'

import { websiteChatWorld, type WebsiteChatWorld } from './website-chat-fixture.js'

/**
 * A visitor's later messages and the fixed limits, against real Postgres
 * (docs/plans/2026-10-16-website-chat/api.md → "Public routes", "Intake"):
 * a message is stored once per client id, never into a finished
 * conversation, and the limits answer 429 with a Retry-After or 409 by count
 * alone — none of them reads what anyone wrote.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const send = (f: WebsiteChatWorld, conversation: { conversationId: string; visitorToken: string },
  text: string, clientId = randomUUID()) =>
  f.call('POST', `/conversations/${conversation.conversationId}/messages`, {
    token: conversation.visitorToken, payload: { text, clientId },
  })

const inbound = (f: WebsiteChatWorld, conversationId: string) =>
  f.prisma.commsMessage.count({ where: { conversationId, kind: 'inbound' } })

/**
 * The limiter counts in fixed windows of the database's clock (`rate_limit_buckets`):
 * start where the whole test fits inside one, or a window turning over mid-test resets the count.
 */
const insideOneWindow = async (f: WebsiteChatWorld, windowMs: number, needMs: number): Promise<void> => {
  const [row] = await f.prisma.$queryRaw<Array<{ now: number }>>`
    SELECT (EXTRACT(EPOCH FROM NOW()) * 1000)::float8 AS now
  `
  const left = windowMs - ((row?.now ?? 0) % windowMs)
  if (left < needMs) await new Promise((resolve) => setTimeout(resolve, left + 250))
}

dbTest('a message is stored once per client id, and only in its own conversation', async (t) => {
  const f = await websiteChatWorld(t)
  const visitorId = `browser-${randomUUID()}`
  const first = await f.started({ visitorId })
  const clientId = randomUUID()
  const stored = await send(f, first, 'A ještě: máte parkování?', clientId)
  assert.equal(stored.statusCode, 201)
  const message = WebsiteChatMessageSchema.parse(stored.json())
  assert.deepEqual([message.author, message.authorName, message.text], ['visitor', null, 'A ještě: máte parkování?'])
  const conversation = await f.prisma.commsConversation.findUniqueOrThrow({ where: { id: first.conversationId } })
  assert.equal(conversation.state, 'needs_reply')
  const wakes = (await f.jobs(COMMS_AGENT_WAKE_TOPIC)).map((job) => job.idempotencyKey)
  assert.ok(wakes.includes(`comms-agent-wake:${first.conversationId}:${conversation.revision}`))
  assert.equal(f.published.length, 2)

  // The widget retries after a lost answer: the stored message, and nothing written twice.
  const again = await send(f, first, 'A ještě: máte parkování?', clientId)
  assert.equal(again.statusCode, 200)
  assert.deepEqual(again.json(), stored.json())
  assert.equal(await inbound(f, first.conversationId), 2)
  assert.equal(await f.prisma.commsWebsiteChatEvent.count({ where: { conversationId: first.conversationId } }), 2)
  assert.equal((await f.prisma.commsConversation.findUniqueOrThrow({ where: { id: first.conversationId } })).revision,
    conversation.revision)
  assert.equal(f.published.length, 2)

  // A proved returning visitor keeps its bearer across conversations.
  const second = await f.started({ visitorId, visitorToken: first.visitorToken })
  assert.equal((await send(f, first, 'still me?')).statusCode, 201)
  const mine = { conversationId: first.conversationId, visitorToken: second.visitorToken }
  assert.equal((await send(f, mine, 'Back to the first one')).statusCode, 201)
  const reused = await send(f, second, 'Same id elsewhere', clientId)
  assert.equal(reused.statusCode, 409)
  assert.equal(reused.json().error.code, 'CLIENT_ID_REUSED')
  assert.equal(await inbound(f, second.conversationId), 1)

  // Only the visitor's own conversations take their messages.
  const stranger = await f.started()
  const theirs = { conversationId: stranger.conversationId, visitorToken: second.visitorToken }
  assert.equal((await send(f, theirs, 'Hello?')).statusCode, 404)
  assert.equal(await inbound(f, stranger.conversationId), 1)
  const malformed = await f.call('POST', `/conversations/${second.conversationId}/messages`, {
    token: second.visitorToken, payload: { text: 'hi', clientId: 'short' },
  })
  assert.equal(malformed.statusCode, 400)
})

dbTest('a finished conversation takes no more messages; the widget offers a new one', async (t) => {
  const f = await websiteChatWorld(t)
  for (const state of ['resolved', 'closed_inactivity'] as const) {
    const conversation = await f.started()
    await f.prisma.commsConversation.update({ where: { id: conversation.conversationId }, data: { state } })
    const refused = await send(f, conversation, 'Ještě jedna otázka')
    assert.equal(refused.statusCode, 409)
    assert.equal(refused.json().error.code, 'CONVERSATION_RESOLVED')
    assert.equal(await inbound(f, conversation.conversationId), 1)
    const read = await f.call('GET', `/conversations/${conversation.conversationId}`, { token: conversation.visitorToken })
    assert.equal(WebsiteChatConversationSchema.parse(read.json()).state, 'resolved')
  }
})

dbTest('a visitor keeps at most three conversations open', async (t) => {
  const f = await websiteChatWorld(t)
  const visitorId = `browser-${randomUUID()}`
  const first = await f.started({ visitorId })
  const proof = { visitorId, visitorToken: first.visitorToken }
  const open = [first, await f.started(proof), await f.started(proof)]
  const { response } = await f.start(proof)
  assert.equal(response.statusCode, 409)
  assert.equal(response.json().error.code, 'TOO_MANY_OPEN_CONVERSATIONS')
  // The refused start wrote nothing: not a fourth conversation, and not a new token.
  assert.equal(await f.prisma.commsConversation.count({ where: { organizationId: f.organizationId } }), 3)
  assert.equal((await send(f, open[2]!, 'Still here')).statusCode, 201)

  await f.prisma.commsConversation.update({ where: { id: open[0]!.conversationId }, data: { state: 'resolved' } })
  assert.equal((await f.start(proof)).response.statusCode, 201)
})

dbTest('ten messages a minute in one conversation, then 429 with a Retry-After', async (t) => {
  const f = await websiteChatWorld(t)
  const conversation = await f.started()
  await insideOneWindow(f, 60_000, 20_000)
  for (let index = 0; index < 10; index += 1) {
    assert.equal((await send(f, conversation, `Zpráva ${index}`)).statusCode, 201, `message ${index}`)
  }
  const limited = await send(f, conversation, 'Zpráva 11')
  assert.equal(limited.statusCode, 429)
  assert.equal(limited.json().error.code, 'RATE_LIMITED')
  assert.ok(Number(limited.headers['retry-after']) >= 1)
  assert.equal(limited.headers['access-control-allow-origin'], 'https://www.acme.test')
  assert.equal(await inbound(f, conversation.conversationId), 11)
  // Another conversation counts on its own.
  assert.equal((await send(f, await f.started(), 'Jiný rozhovor')).statusCode, 201)
})

dbTest('thirty messages a minute from one address on one widget, however many conversations carry them', async (t) => {
  const f = await websiteChatWorld(t)
  const address = `203.0.113.${Math.floor(Math.random() * 200) + 20}`
  const from = (conversation: { conversationId: string; visitorToken: string }, text: string, ip = address) =>
    f.call('POST', `/conversations/${conversation.conversationId}/messages`, {
      ip, token: conversation.visitorToken, payload: { text, clientId: randomUUID() },
    })
  await insideOneWindow(f, 60_000, 30_000)
  // Three first messages and nine more in each conversation: thirty, none over its conversation's ten.
  const conversations = []
  for (let index = 0; index < 3; index += 1) {
    const { response, conversation } = await f.start({}, address)
    assert.equal(response.statusCode, 201, `start ${index}`)
    conversations.push(conversation!)
  }
  for (const conversation of conversations) {
    for (let index = 0; index < 9; index += 1) {
      assert.equal((await from(conversation, `Zpráva ${index}`)).statusCode, 201)
    }
  }
  const limited = await from(conversations[0]!, 'Ještě jedna')
  assert.equal(limited.statusCode, 429)
  assert.ok(Number(limited.headers['retry-after']) >= 1)
  assert.equal((await f.start({}, address)).response.statusCode, 429, 'a first message counts too')
  // Another address is counted apart (in a conversation the refused attempt did not count against).
  assert.equal((await from(conversations[1]!, 'Z mobilu', '192.0.2.45')).statusCode, 201)
})

dbTest('twenty new conversations an hour from one address on one widget, then 429', async (t) => {
  const f = await websiteChatWorld(t)
  const address = `203.0.113.${Math.floor(Math.random() * 200) + 20}`
  await insideOneWindow(f, 3_600_000, 60_000)
  for (let index = 0; index < 20; index += 1) {
    assert.equal((await f.start({}, address)).response.statusCode, 201, `start ${index}`)
  }
  const { response } = await f.start({}, address)
  assert.equal(response.statusCode, 429)
  assert.ok(Number(response.headers['retry-after']) >= 1)
  // Another address, and the same address on another widget, are counted apart.
  assert.equal((await f.start({}, '192.0.2.44')).response.statusCode, 201)
  const other = await websiteChatWorld(t)
  assert.equal((await other.start({}, address)).response.statusCode, 201)
})

dbTest('known visitor IDs do not replace credentials; identical first starts recover after capacity is reached', async (t) => {
  const f = await websiteChatWorld(t)
  const visitorId = randomUUID(), visitorToken = (randomUUID() + randomUUID()).replaceAll('-', ''), clientStartId = randomUUID()
  const input = { visitorId, visitorToken, clientStartId }
  const first = await f.started(input)
  const stolen = await f.started({ visitorId })
  assert.notEqual(stolen.visitorId, visitorId)
  assert.equal((await f.call('GET', '/conversations/' + first.conversationId,
    { token: stolen.visitorToken })).statusCode, 404)
  assert.equal((await f.call('GET', '/conversations/' + first.conversationId, { token: visitorToken })).statusCode, 200)
  await f.started({ visitorId, visitorToken })
  await f.started({ visitorId, visitorToken })
  const retries = await Promise.all([f.start(input), f.start(input)])
  for (const retry of retries) {
    assert.equal(retry.response.statusCode, 200)
    assert.equal(retry.response.json().conversationId, first.conversationId)
  }
  assert.equal(await inbound(f, first.conversationId), 1)
  const changed = await f.start({ ...input, message: 'Different first message' })
  assert.equal(changed.response.statusCode, 409)
  assert.equal(changed.response.json().error.code, 'CLIENT_ID_REUSED')
})
