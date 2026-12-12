// Focused HTTP checks of the demo's chat and DeepWater routes, over a real loopback socket and with no
// workspace build: `node --test e2e/sidebar-menus/native-chat-demo.check.mjs` from `admin/`.
//
// The routes under test are `native-chat-demo.mjs`, which `serve-native.mjs` mounts ahead of its other
// routes. This file mounts the same module behind the same bearer rule (`sidebar-menus-fixture` is the
// Product team, `sidebar-menus-fixture/<teamId>` another team) so the checks do not need Vite or a build.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { after, before, describe, it } from 'node:test'
import { channels, conversationId, ids } from './fixtures.mjs'
import { createSidebarChat } from './native-chat-demo.mjs'

const watercooler = channels.find(room => room.id === ids.watercooler)
const thread = watercooler.defaultThreadId
const ctoRoom = channels.find(room => room.id === ids.ctoDm)
const conversation = conversationId(ids.cto, 0)
const approvalId = '00000001-0000-4000-8000-000000000302'
const updateId = '00000001-0000-4000-8000-000000000301'
const RUNS = '/api/v1/integrations/products/deep-water/research-runs'
const product = { authorization: 'Bearer sidebar-menus-fixture' }
const billing = { authorization: 'Bearer sidebar-menus-fixture/' + ids.billingTeam }
// The keys DeepWaterResearchRunViewSchema and DeepWaterBriefViewSchema are strict about
// (packages/schemas/src/deep-water-briefs.ts).
const RUN_KEYS = ['artifacts', 'cancelFailure', 'completedAt', 'createdAt', 'delivery', 'failure', 'id', 'origin',
  'outputTier', 'pillarCount', 'progress', 'publicUrl', 'report', 'reportKind', 'requestedByUserId', 'settings',
  'sourceCount', 'stages', 'startedAt', 'status', 'summary', 'title', 'topic', 'truncated', 'viewer']
const BRIEF_KEYS = [...RUN_KEYS, 'analysis', 'lockedSettings', 'messages', 'openQuestions', 'pendingAction',
  'planner', 'plannerTurn', 'pillars', 'ready', 'revision']
const keys = value => Object.keys(value).sort()
const uuid = () => crypto.randomUUID()

const approval = { id: approvalId, content: 'Publish the meeting notes?', createdAt: '2026-11-25T10:01:00Z' }
const update = { id: updateId, content: 'Project update', createdAt: '2026-11-25T10:00:00Z' }
const general = channels.find(room => room.id === ids.general)
const futureId = '00000001-0000-4000-8000-000000000401'
let server
let base

before(async () => {
  const seeds = new Map([[thread, [approval, update]]])
  const chat = createSidebarChat({ seeds })
  server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const url = new URL(req.url, 'http://127.0.0.1')
    const selected = req.headers.authorization === 'Bearer sidebar-menus-fixture'
      ? ids.team : /^Bearer sidebar-menus-fixture\/([\w-]+)$/.exec(req.headers.authorization ?? '')?.[1]
    const answer = chat.handle({ method: req.method, pathname: url.pathname, query: url.searchParams, body,
      headers: req.headers, product: selected === ids.team })
    res.writeHead(answer?.status ?? 599, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(answer?.json ?? { unhandled: url.pathname }))
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  base = 'http://127.0.0.1:' + server.address().port
})
after(() => new Promise(done => server.close(done)))

const call = async (method, path, who, body) => {
  const response = await fetch(base + path, { method, headers: { ...who, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { status: response.status, json: await response.json() }
}
const list = async (path, who = product) => (await call('GET', path, who)).json.data
const messages = (target = thread) => '/api/v1/messaging/threads/' + target + '/messages'
const cardTextPath = (target, messageId) => messages(target) + '/' + messageId + '/card-text'

describe('messages', () => {
  it('starts as the demo has always been: the approval and the project update, nothing else', async () => {
    const answer = await call('GET', messages(), product)
    assert.deepEqual(answer.json.data.map(item => item.id), [approvalId, updateId])
    assert.deepEqual(answer.json.meta, { hasMore: false, nextCursor: null, prevCursor: null })
    assert.deepEqual((await call('GET', messages() + '/' + approvalId, product)).json.data.message.id, approvalId)
  })

  it('sends, reads back, and gives the same message on a retry with the same key', async () => {
    const key = uuid()
    const first = await call('POST', messages(), product, { content: 'Hello from the phone', clientMessageId: key })
    assert.equal(first.status, 201)
    assert.deepEqual(first.json.data.pendingAgentInvites, [])
    const sent = first.json.data.message
    assert.equal(sent.content, 'Hello from the phone')
    assert.equal(sent.role, 'user')
    assert.equal(sent.userId, ids.user)
    assert.equal(sent.threadId, thread)
    const retry = await call('POST', messages(), product, { content: 'Hello from the phone', clientMessageId: key })
    assert.equal(retry.status, 200)
    assert.equal(retry.json.data.message.id, sent.id)
    const read = await list(messages())
    assert.deepEqual(read.map(item => item.id), [approvalId, updateId, sent.id])
    assert.deepEqual(read.map(item => item.clientMessageId), [undefined, undefined, key])
    const secondKey = uuid()
    const second = await call('POST', messages(), product, { content: sent.content, clientMessageId: secondKey })
    assert.equal(second.status, 201)
    const repeated = (await list(messages())).filter(item => item.content === sent.content)
    assert.deepEqual(repeated.map(item => item.clientMessageId), [key, secondKey])
    // The Idempotency-Key header is the same key when the body has none.
    const header = { ...product, 'Idempotency-Key': uuid() }
    const byHeader = await call('POST', messages(), header, { content: 'Header key' })
    const sameHeader = await call('POST', messages(), header, { content: 'Header key' })
    assert.deepEqual([byHeader.status, sameHeader.status], [201, 200])
    assert.equal(sameHeader.json.data.message.id, byHeader.json.data.message.id)
  })

  it('refuses what the API refuses', async () => {
    assert.equal((await call('POST', messages(), product, { content: '   ' })).status, 400)
    assert.equal((await call('POST', messages(), product, { content: 'x'.repeat(4001) })).status, 413)
    assert.equal((await call('POST', messages(uuid()), product, { content: 'Nowhere' })).json.error.code, 'THREAD_NOT_FOUND')
    const mention = await call('POST', messages(), product,
      { content: '@CTO hi', agentMentions: [{ type: 'agent', agentId: ids.cto }] })
    assert.equal(mention.json.error.code, 'INVALID_AGENT_MENTION')
  })

  it('posts a reply under its root, counts it there, and keeps it out of the channel feed', async () => {
    const reply = await call('POST', messages(), product, { content: 'A reply', rootMessageId: updateId,
      alsoSendToChannel: false, clientMessageId: uuid() })
    assert.equal(reply.status, 201)
    assert.equal(reply.json.data.message.rootMessageId, updateId)
    const replies = await list(messages() + '?rootMessageId=' + updateId)
    assert.deepEqual(replies.map(item => item.content), ['A reply'])
    const root = (await call('GET', messages() + '/' + updateId, product)).json.data.message
    assert.equal(root.replyCount, 1)
    assert.deepEqual(root.replyParticipantIds, [ids.user])
    assert.ok(!(await list(messages())).some(item => item.id === reply.json.data.message.id))
    const refused = await call('POST', messages(), product, { content: 'Orphan', rootMessageId: uuid() })
    assert.equal(refused.json.error.code, 'INVALID_ROOT_MESSAGE')
    const alsoSent = await call('POST', messages(), product, { content: 'Heard in the channel too',
      rootMessageId: updateId, alsoSendToChannel: true })
    assert.equal(alsoSent.status, 201)
    const copies = (await list(messages())).filter(item => item.metadata?.replyBroadcast?.rootMessageId === updateId)
    assert.deepEqual(copies.map(item => item.content), ['Heard in the channel too'])
  })

  it('sets a goal only in an agent conversation, once per key', async () => {
    const key = uuid()
    const body = { content: 'Set a goal and continue until it is finished: ship it', explicitGoalIntent: true,
      clientMessageId: key }
    const refused = await call('POST', messages(), product, body)
    assert.equal(refused.status, 400)
    assert.equal(refused.json.error.code, 'GOAL_INTENT_UNAVAILABLE')
    const set = await call('POST', messages(conversation), product, body)
    assert.equal(set.status, 201)
    assert.equal(set.json.data.message.metadata.explicitGoalIntent, true)
    const retry = await call('POST', messages(conversation), product, body)
    assert.equal(retry.status, 200)
    assert.equal(retry.json.data.message.id, set.json.data.message.id)
    const changed = await call('POST', messages(conversation), product, { ...body, explicitGoalIntent: undefined })
    assert.equal(changed.status, 409)
    assert.equal(changed.json.error.code, 'MESSAGE_INTENT_CONFLICT')
    const reply = await call('POST', messages(conversation), product, { ...body, clientMessageId: uuid(),
      rootMessageId: set.json.data.message.id })
    assert.equal(reply.json.error.code, 'GOAL_INTENT_UNAVAILABLE')
    assert.equal((await list(messages(conversation))).length, 1)
    const named = await call('POST', messages(conversation), product, { content: '@CTO look at this',
      agentMentions: [{ type: 'agent', agentId: ids.cto }] })
    assert.equal(named.status, 201)
    assert.deepEqual(named.json.data.message.metadata.mentions.agentIds, [ids.cto])
    const inRoom = await call('POST', messages(ctoRoom.defaultThreadId), product, { content: 'In the room' })
    assert.equal(inRoom.json.data.message.threadId, ctoRoom.defaultThreadId)
  })
})

describe('General', () => {
  it('holds its one seeded message, readable by id, and Watercooler does not', async () => {
    const read = await list(messages(general.defaultThreadId))
    assert.deepEqual(read.map(item => item.id), [futureId])
    const one = (await call('GET', messages(general.defaultThreadId) + '/' + futureId, product)).json.data.message
    assert.equal(one.id, futureId)
    assert.equal(one.content, '')
    const surface = one.chatSurface.createSurface
    const deliveryCard = surface.components.find(component => component.component === 'FutureWidget')
    assert.equal(deliveryCard.id, 'FutureWidget')
    assert.deepEqual(deliveryCard.source, { '@path': '/source' })
    assert.deepEqual(deliveryCard.delivery, { '@path': '/delivery' })
    assert.deepEqual(surface.dataModel.source, { threadId: general.defaultThreadId, messageId: futureId })
    assert.deepEqual(surface.dataModel.delivery,
      { topic: 'Demo delivery', previousDay: 'Thursday', newDay: 'Friday', actionRequired: false })
    assert.deepEqual(one.metadata.cardTextPresentation, { version: 1, cards: [{ title: 'Demo delivery', fields: [
      { label: 'Previous day', value: 'Thursday' }, { label: 'New day', value: 'Friday' },
      { label: 'Action required', value: false },
    ] }] })
    assert.ok(!(await list(messages())).some(item => item.id === futureId))
    assert.deepEqual(await list(messages(general.defaultThreadId), billing), [])
  })

  it('returns scripted text in the requested locale without changing the original message', async () => {
    const target = cardTextPath(general.defaultThreadId, futureId)
    const english = await call('POST', target, product, { locale: 'en-GB' })
    assert.deepEqual(english, { status: 200,
      json: { data: { text: 'The demo delivery moved from Thursday to Friday. No action is needed.' } } })
    const czech = await call('POST', target, product, { locale: 'cs-CZ' })
    assert.deepEqual(czech, { status: 200,
      json: { data: { text: 'Ukázková dodávka byla přesunuta ze čtvrtka na pátek. Není třeba nic dělat.' } } })
    assert.deepEqual(await call('POST', target, product, { locale: 'EN-US' }), english)
    assert.deepEqual(await call('POST', target, product, { locale: 'ja' }), english)
    assert.deepEqual((await list(messages(general.defaultThreadId))).map(item => [item.id, item.content]), [[futureId, '']])
  })

  it('returns null when the fixture has no summary and rejects invalid or out-of-scope requests', async () => {
    const locale = { locale: 'en-GB' }
    const target = cardTextPath(general.defaultThreadId, futureId)
    assert.deepEqual(await call('POST', target, product, { locale: 'de' }),
      { status: 200, json: { data: { text: null } } })
    assert.deepEqual(await call('POST', cardTextPath(thread, updateId), product, locale),
      { status: 200, json: { data: { text: null } } })
    assert.equal((await call('POST', target, billing, locale)).status, 404)
    assert.equal((await call('POST', cardTextPath(thread, futureId), product, locale)).status, 404)
    assert.equal((await call('POST', cardTextPath(general.defaultThreadId, uuid()), product, locale)).status, 404)
    assert.equal((await call('POST', cardTextPath(general.defaultThreadId, 'invalid'), product, locale)).status, 400)
    assert.equal((await call('POST', target, product, { locale: 'x'.repeat(256) })).status, 413)
    for (const body of [{}, { locale: 'en_GB' }, { locale: 42 }, { locale: 'en-GB', text: 'Injected' }]) {
      assert.equal((await call('POST', target, product, body)).status, 400)
    }
  })
})

describe('availability', () => {
  it('reports the CTO online, the Designer offline and the assistant unconfigured, for the Product team only', async () => {
    const read = async (agent, who = product) => (await call('GET', '/api/v1/agents/' + agent + '/availability', who)).json.data
    const cto = await read(ids.cto)
    assert.deepEqual([cto.availability, cto.reason, cto.revision], ['online', 'ready', 1])
    assert.ok(Date.parse(cto.validUntil) > Date.parse(cto.serverTime))
    const designer = await read(ids.designer)
    assert.deepEqual([designer.availability, designer.reason], ['offline', 'offline'])
    const assistant = await read(ids.pa)
    assert.deepEqual([assistant.availability, assistant.reason], ['offline', 'unconfigured'])
    // Another team's answer is left to the fixture's other routes: this module has none.
    assert.deepEqual((await call('GET', '/api/v1/agents/' + ids.cto + '/availability', billing)).json,
      { unhandled: '/api/v1/agents/' + ids.cto + '/availability' })
  })
})

describe('DeepWater plan handoff', () => {
  const origin = { kind: 'thread', channelId: watercooler.id, threadId: thread }

  it('says the Product team can research and another team cannot', async () => {
    const ready = (await list('/api/v1/integrations/products')).find(row => row.slug === 'deep-water')
    assert.deepEqual(ready.research, { state: 'ready', viewerCanChangeTeam: true })
    assert.deepEqual(ready.surfaces, [])
    const other = (await list('/api/v1/integrations/products', billing)).find(row => row.slug === 'deep-water')
    assert.equal(other.research.state, 'team_off')
    assert.equal(other.teamEnablement.enabled, false)
  })

  it('opens one brief per action key, plans it, starts it, and shows the same run', async () => {
    const actionId = uuid()
    const topic = 'How well do heat pumps work in Victorian terraced houses?'
    const opened = await call('POST', RUNS, product, { actionId, origin, topic })
    assert.equal(opened.status, 202)
    const brief = opened.json.data
    assert.deepEqual(keys(brief), [...BRIEF_KEYS].sort())
    assert.deepEqual([brief.status, brief.topic, brief.ready, brief.revision], ['drafting', topic, true, 2])
    assert.deepEqual(brief.origin, { kind: 'person', agentId: null, channelId: watercooler.id, threadId: thread,
      rootMessageId: null, cardMessageId: null })
    assert.deepEqual(brief.viewer, { canCancel: true, canEdit: true, canRetryDelivery: false, canStart: true })
    assert.deepEqual(brief.messages.map(item => item.author.kind), ['person', 'planner'])
    const again = await call('POST', RUNS, product, { actionId, origin, topic })
    assert.equal(again.status, 200)
    assert.equal(again.json.data.id, brief.id)
    assert.equal((await list(RUNS)).items.filter(item => item.topic === topic).length, 1)

    const view = await list(RUNS + '/' + brief.id)
    assert.deepEqual(keys(view), [...RUN_KEYS].sort())
    assert.deepEqual((await list(RUNS + '/' + brief.id + '/brief')).id, brief.id)

    const stale = await call('POST', RUNS + '/' + brief.id + '/messages',
      product, { actionId: uuid(), message: 'Focus on the UK', baseRevision: 0 })
    assert.equal(stale.json.error.code, 'DEEP_WATER_BRIEF_REVISION_CONFLICT')
    assert.deepEqual(stale.json.error.details, { currentRevision: 2 })
    const replied = await call('POST', RUNS + '/' + brief.id + '/messages',
      product, { actionId: uuid(), message: 'Focus on the UK', baseRevision: 2 })
    assert.equal(replied.status, 202)
    assert.equal(replied.json.data.revision, 4)
    assert.deepEqual(replied.json.data.messages.map(item => item.author.kind), ['person', 'planner', 'person', 'planner'])

    const early = await call('POST', RUNS + '/' + brief.id + '/start', product, { actionId: uuid(), revision: 2 })
    assert.equal(early.json.error.code, 'DEEP_WATER_BRIEF_REVISION_CONFLICT')
    const started = await call('POST', RUNS + '/' + brief.id + '/start', product, { actionId: uuid(), revision: 4 })
    assert.equal(started.status, 202)
    assert.equal(started.json.data.id, brief.id)
    assert.deepEqual(keys(started.json.data), [...RUN_KEYS].sort())
    assert.equal(started.json.data.status, 'running')
    const review = await list(RUNS + '/' + brief.id + '/brief')
    assert.deepEqual([review.id, review.status, review.topic], [brief.id, 'running', topic])
    assert.deepEqual(review.viewer, { canCancel: true, canEdit: false, canRetryDelivery: false, canStart: false })
    assert.ok(Date.parse(review.startedAt) >= Date.parse(review.createdAt))
    const edited = await call('POST', RUNS + '/' + brief.id + '/messages', product, { actionId: uuid(), message: 'Too late' })
    assert.equal(edited.json.error.code, 'DEEP_WATER_BRIEF_NOT_EDITABLE')
  })

  it('refuses a brief the API refuses', async () => {
    const topic = 'A question long enough'
    assert.equal((await call('POST', RUNS, product, { actionId: uuid(), origin, topic: 'no' })).status, 400)
    assert.equal((await call('POST', RUNS, product, { actionId: 'nope', origin, topic })).status, 400)
    assert.equal((await call('POST', RUNS, product, { actionId: uuid(), origin, topic, extra: 1 })).status, 400)
    const elsewhere = await call('POST', RUNS, product, { actionId: uuid(), topic,
      origin: { ...origin, channelId: ids.general } })
    assert.equal(elsewhere.json.error.code, 'DEEP_WATER_BRIEF_THREAD_FORBIDDEN')
    const replyOrigin = await call('POST', RUNS, product, { actionId: uuid(), topic,
      origin: { ...origin, rootMessageId: updateId } })
    assert.equal(replyOrigin.json.data.origin.rootMessageId, updateId)
    assert.equal((await call('GET', RUNS + '/' + uuid(), product)).json.error.code, 'DEEP_WATER_RESEARCH_NOT_FOUND')
  })

  it('keeps the other team out', async () => {
    const mine = (await list(RUNS)).items[0]
    assert.ok(mine)
    const refused = await call('POST', RUNS, billing, { actionId: uuid(), origin, topic: 'Not for Billing' })
    assert.equal(refused.status, 409)
    assert.equal(refused.json.error.code, 'DEEP_WATER_NOT_READY')
    assert.deepEqual(refused.json.error.details, { reason: 'team_off' })
    assert.equal((await call('GET', RUNS + '/' + mine.id, billing)).status, 404)
    assert.equal((await call('GET', RUNS + '/' + mine.id + '/brief', billing)).status, 404)
    assert.deepEqual((await list(RUNS, billing)).items, [])
    const sent = await call('POST', messages(), billing, { content: 'Billing cannot write here' })
    assert.equal(sent.status, 404)
    assert.deepEqual(await list(messages(), billing), [])
  })
})
