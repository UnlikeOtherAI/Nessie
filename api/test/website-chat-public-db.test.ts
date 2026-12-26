import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'

import {
  COMMS_AGENT_WAKE_TOPIC,
  COMMS_CRM_SUGGESTION_REVIEW_TOPIC,
  WEBSITE_CHAT_CRM_CAPTURE_TOPIC,
  WebsiteChatConversationSchema,
  WebsiteChatPublicConfigSchema,
} from '@nessie/schemas'

import { ADMIN_ORIGIN, PAGE, websiteChatWorld, type WebsiteChatWorld } from './website-chat-fixture.js'

/**
 * The website chat's public routes against real Postgres
 * (docs/plans/2026-10-16-website-chat/api.md → "Public routes", "Intake"):
 * which pages a widget answers and how, what its config tells a stranger,
 * and what a first message writes into the Clients store.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const widgetRow = (f: WebsiteChatWorld) => f.prisma.commsWebsiteChatWidget.findUniqueOrThrow({
  where: { endpointId: f.endpointId },
})

dbTest('a page is answered with CORS only when its origin is one of the widget’s websites', async (t) => {
  const f = await websiteChatWorld(t)
  for (const origin of [PAGE, 'https://eu.shop.acme.test', 'http://localhost:5173']) {
    const allowed = await f.call('GET', '/config', { origin })
    assert.equal(allowed.statusCode, 200, origin)
    assert.equal(allowed.headers['access-control-allow-origin'], origin)
    assert.match(String(allowed.headers.vary), /Origin/)
    // A visitor's browser sends no cookie, and nothing here invites one.
    assert.equal(allowed.headers['access-control-allow-credentials'], undefined)
    assert.equal(allowed.headers['cache-control'], 'no-store')
  }

  const refusedAt = async () => (await widgetRow(f)).refusedAt
  assert.equal(await refusedAt(), null)
  for (const origin of ['https://evil-acme.test', 'https://www.acme.test.evil.com', 'https://shop.acme.test', ADMIN_ORIGIN]) {
    const refused = await f.call('GET', '/config', { origin })
    assert.equal(refused.statusCode, 403, origin)
    assert.equal(refused.json().error.code, 'ORIGIN_NOT_ALLOWED')
    assert.equal(refused.headers['access-control-allow-origin'], undefined, origin)
    // The admin's own origin is the API-wide plugin's to admit elsewhere; it leaves this family alone.
    assert.equal(refused.headers['access-control-allow-credentials'], undefined, origin)
  }
  // The first refusal is the one remembered for the hour: a page that keeps refreshing cannot keep the row hot.
  const widget = await widgetRow(f)
  assert.equal(widget.refusedOrigin, 'https://evil-acme.test')
  assert.ok(widget.refusedAt)
  await f.prisma.commsWebsiteChatWidget.update({
    where: { endpointId: f.endpointId }, data: { refusedAt: new Date(Date.now() - 61 * 60_000) },
  })
  await f.call('GET', '/config', { origin: 'https://wwww.acme.test' })
  assert.equal((await widgetRow(f)).refusedOrigin, 'https://wwww.acme.test')

  // No origin, or one no website sends, is refused and remembers nothing.
  for (const origin of [null, 'null']) {
    const response = await f.call('GET', '/config', { origin })
    assert.equal(response.statusCode, 403)
  }
  assert.equal((await widgetRow(f)).refusedOrigin, 'https://wwww.acme.test')

  // An unknown key, and a removed channel's, are not there at all.
  const unknown = await f.app.inject({ method: 'GET', url: '/api/widget/v1/wc_nothing/config', headers: { origin: PAGE } })
  assert.equal(unknown.statusCode, 404)
  assert.equal(unknown.headers['access-control-allow-origin'], undefined)
  await f.prisma.commsEndpoint.update({ where: { id: f.endpointId }, data: { status: 'disconnected' } })
  assert.equal((await f.call('GET', '/config')).statusCode, 404)
})

dbTest('a preflight is answered by the widget for its own websites, with the two methods and headers it uses', async (t) => {
  const f = await websiteChatWorld(t)
  const preflight = (origin: string) => f.call('OPTIONS', '/conversations', {
    origin, headers: { 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' },
  })
  const allowed = await preflight(PAGE)
  assert.equal(allowed.statusCode, 204)
  assert.equal(allowed.headers['access-control-allow-origin'], PAGE)
  assert.equal(allowed.headers['access-control-allow-methods'], 'GET, POST')
  assert.equal(allowed.headers['access-control-allow-headers'], 'Authorization, Content-Type')
  assert.equal(allowed.headers['access-control-max-age'], '600')
  assert.equal(allowed.headers['access-control-allow-credentials'], undefined)

  const refused = await preflight('https://evil-acme.test')
  assert.equal(refused.statusCode, 403)
  assert.equal(refused.headers['access-control-allow-origin'], undefined)
  assert.equal(refused.headers['access-control-allow-methods'], undefined)
  const admin = await preflight(ADMIN_ORIGIN)
  assert.equal(admin.headers['access-control-allow-origin'], undefined)
})

dbTest('the loader beside the family is never taken for a widget key', async (t) => {
  // The admin's tranche serves the built loader here; the keyed routes and their admission must not shadow it.
  const f = await websiteChatWorld(t, {
    beside: (app) => app.get('/api/widget/v1/chat.js', async (_request, reply) =>
      reply.header('cache-control', 'public, max-age=3600').type('text/javascript').send('/* loader */')),
  })
  const loader = await f.app.inject({ method: 'GET', url: '/api/widget/v1/chat.js', headers: { origin: 'https://anywhere.test' } })
  assert.equal(loader.statusCode, 200)
  assert.equal(loader.body, '/* loader */')
  assert.equal(loader.headers['cache-control'], 'public, max-age=3600')
  const preflight = await f.app.inject({
    method: 'OPTIONS', url: '/api/widget/v1/chat.js',
    headers: { origin: PAGE, 'access-control-request-method': 'GET' },
  })
  assert.equal(preflight.headers['access-control-allow-methods'], undefined)
  assert.equal((await f.call('GET', '/config')).statusCode, 200)
})

dbTest('config tells a stranger the look, the questions and who answers, and nothing private', async (t) => {
  const f = await websiteChatWorld(t, { present: false })
  const read = async () => {
    const response = await f.call('GET', '/config')
    assert.equal(response.statusCode, 200)
    return { body: response.body, config: WebsiteChatPublicConfigSchema.parse(response.json()) }
  }
  let { body, config } = await read()
  assert.equal(config.key, f.key)
  assert.equal(config.responder.displayName, 'Website')
  assert.equal(config.responder.agent, null)
  // Nobody with a grant has been seen: the panel takes a message for later.
  assert.equal(config.availability, 'leave_message')
  for (const secret of [
    f.organizationId, f.teamId, f.endpointId, f.manager.id, f.manager.email, f.responder.email, 'Marta', 'allowedDomains',
  ]) assert.equal(body.includes(secret), false, secret)

  await f.prisma.userPresence.create({ data: {
    userId: f.responder.id, organizationId: f.organizationId, lastSeenAt: new Date(Date.now() - 9 * 60_000),
  } })
  assert.equal((await read()).config.availability, 'live')
  await f.prisma.userPresence.update({
    where: { userId: f.responder.id }, data: { lastSeenAt: new Date(Date.now() - 11 * 60_000) },
  })
  assert.equal((await read()).config.availability, 'leave_message')

  const agent = await f.prisma.agent.create({ data: {
    organizationId: f.organizationId, teamId: f.teamId, name: 'Podpora', visibility: 'team', agentKind: 'shared',
  } })
  await f.prisma.commsEndpointAgentAccess.create({ data: {
    organizationId: f.organizationId, endpointId: f.endpointId, agentId: agent.id, mode: 'auto',
    grantedByUserId: f.manager.id,
  } })
  ;({ body, config } = await read())
  assert.deepEqual(config.responder.agent, { name: 'Podpora', avatarUrl: null })
  assert.equal(config.availability, 'live')
  assert.equal(body.includes(agent.id), false)

  // Paused automatic replies take the agent off the header, and nobody is left to answer now.
  const widget = await widgetRow(f)
  await f.prisma.commsWebsiteChatWidget.update({
    where: { endpointId: f.endpointId },
    data: { limits: { ...(widget.limits as Record<string, unknown>), autoRepliesPaused: true } },
  })
  config = (await read()).config
  assert.equal(config.responder.agent, null)
  assert.equal(config.availability, 'leave_message')
})

dbTest('a widget turned off in the admin is refused on every website, readably, and recorded nowhere', async (t) => {
  const f = await websiteChatWorld(t)
  const widget = await widgetRow(f)
  await f.prisma.commsWebsiteChatWidget.update({
    where: { endpointId: f.endpointId },
    data: { limits: { ...(widget.limits as Record<string, unknown>), hiddenOnWebsites: true } },
  })
  const refused = await f.call('GET', '/config')
  assert.equal(refused.statusCode, 404)
  assert.equal(refused.json().error.code, 'WIDGET_TURNED_OFF')
  // Readable by the page, so the widget there can take itself down.
  assert.equal(refused.headers['access-control-allow-origin'], PAGE)
  assert.equal((await widgetRow(f)).firstSeenAt, null)

  await f.prisma.commsWebsiteChatWidget.update({
    where: { endpointId: f.endpointId },
    data: { limits: { ...(widget.limits as Record<string, unknown>), hiddenOnWebsites: false } },
  })
  assert.equal((await f.call('GET', '/config')).statusCode, 200)
})

dbTest('the first load from a website makes the widget a Clients channel, once', async (t) => {
  const f = await websiteChatWorld(t)
  const installed = () => f.prisma.commsActivity.findMany({
    where: { endpointId: f.endpointId, kind: 'website_chat_installed' },
  })
  // A refused page is not an installation.
  await f.call('GET', '/config', { origin: 'https://evil-acme.test' })
  assert.equal((await widgetRow(f)).firstSeenAt, null)
  assert.equal((await installed()).length, 0)

  await f.call('GET', '/config')
  const first = await widgetRow(f)
  assert.ok(first.firstSeenAt)
  assert.equal(first.lastSeenOrigin, PAGE)
  const endpoint = await f.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: f.endpointId } })
  assert.equal(endpoint.senderActivatedAt?.getTime(), first.firstSeenAt.getTime())
  const [activity, ...more] = await installed()
  assert.ok(activity)
  assert.equal(more.length, 0)
  assert.deepEqual(activity.detail, { origin: PAGE })
  // Nobody pressed anything: the platform saw the code load.
  assert.equal(activity.actorUserId, null)

  await f.call('GET', '/config', { origin: 'https://eu.shop.acme.test' })
  const second = await widgetRow(f)
  assert.equal(second.firstSeenAt?.getTime(), first.firstSeenAt.getTime())
  // Within the minute the latest sighting is not rewritten.
  assert.equal(second.lastSeenOrigin, PAGE)
  assert.equal((await installed()).length, 1)
  await f.prisma.commsWebsiteChatWidget.update({
    where: { endpointId: f.endpointId }, data: { lastSeenAt: new Date(Date.now() - 2 * 60_000) },
  })
  await f.call('GET', '/config', { origin: 'https://eu.shop.acme.test' })
  assert.equal((await widgetRow(f)).lastSeenOrigin, 'https://eu.shop.acme.test')
  assert.equal((await installed()).length, 1)
})

dbTest('a first message becomes a visitor, a contact, a stream, a conversation, a message and its wake', async (t) => {
  const f = await websiteChatWorld(t)
  const visitorId = `browser-${randomUUID()}`
  const { response, conversation } = await f.start({
    visitorId, name: 'Jana Nová', email: ' Jana.Nova@Example.TEST',
  })
  assert.equal(response.statusCode, 201)
  assert.ok(conversation)
  assert.equal(response.headers['access-control-allow-origin'], PAGE)
  assert.equal(conversation.state, 'open')
  assert.equal(conversation.handling, 'waiting')
  assert.equal(conversation.messages.length, 1)
  assert.deepEqual(
    { author: conversation.messages[0]!.author, name: conversation.messages[0]!.authorName },
    { author: 'visitor', name: null },
  )
  assert.equal(conversation.messages[0]!.text, 'Dobrý den, máte otevřeno v sobotu?')
  assert.match(conversation.visitorToken, /^[A-Za-z0-9_-]{43}$/)

  const visitor = await f.prisma.commsWebsiteChatVisitor.findUniqueOrThrow({
    where: { endpointId_visitorId: { endpointId: f.endpointId, visitorId } },
  })
  assert.equal(visitor.tokenHash, createHash('sha256').update(conversation.visitorToken).digest('hex'))
  assert.deepEqual([visitor.name, visitor.email, visitor.firstPageUrl], ['Jana Nová', 'jana.nova@example.test', `${PAGE}/pricing`])
  const stream = await f.prisma.commsStream.findUniqueOrThrow({
    where: { endpointId_externalStreamId: { endpointId: f.endpointId, externalStreamId: visitorId } },
    include: { identity: true, conversations: true },
  })
  assert.deepEqual([stream.customerAddress, stream.customerDisplayName], ['jana.nova@example.test', 'Jana Nová'])
  assert.deepEqual(
    [stream.identity?.provider, stream.identity?.providerScope, stream.identity?.senderKey,
      stream.identity?.senderLabel],
    ['web', f.endpointId, visitorId, 'Jana Nová'],
  )
  assert.deepEqual(stream.conversations.map((link) => link.conversationId), [conversation.conversationId])
  const stored = await f.prisma.commsConversation.findUniqueOrThrow({
    where: { id: conversation.conversationId }, include: { messages: true, websiteChatEvents: true },
  })
  assert.equal(stored.state, 'needs_reply')
  assert.equal(stored.topic, 'Website chat')
  assert.ok(stored.oldestNeedsReplyAt)
  assert.equal(stored.messages.length, 1)
  assert.deepEqual([stored.messages[0]!.kind, stored.messages[0]!.authorLabel, stored.messages[0]!.streamId],
    ['inbound', 'Jana Nová', stream.id])
  assert.equal(stored.websiteChatEvents.length, 1)
  assert.equal(conversation.cursor, `${stored.websiteChatEvents[0]!.id}.waiting.open`)

  const wakes = await f.jobs(COMMS_AGENT_WAKE_TOPIC)
  assert.deepEqual(wakes.map((job) => job.idempotencyKey),
    [`comms-agent-wake:${conversation.conversationId}:${stored.revision}`])
  const captures = await f.jobs(WEBSITE_CHAT_CRM_CAPTURE_TOPIC)
  assert.deepEqual(captures.map((job) => job.payload),
    [{ visitorRowId: visitor.id, conversationId: conversation.conversationId }])
  assert.deepEqual(f.published.map((entry) => [entry.event, entry.data]),
    [['comms.updated', { endpointId: f.endpointId, conversationId: conversation.conversationId }]])

  // A model reads every message the CRM review reads, so a team without a CRM queues none.
  const reviews = async () => f.prisma.queueJob.count({ where: { topic: COMMS_CRM_SUGGESTION_REVIEW_TOPIC,
    OR: (await f.prisma.commsMessage.findMany({ where: { conversation: { organizationId: f.organizationId } },
      select: { id: true } })).map((row) => ({ payload: { path: ['messageId'], equals: row.id } })) } })
  assert.equal(await reviews(), 0)
  await f.prisma.commsCrmAuthority.create({ data: {
    organizationId: f.organizationId, teamId: f.teamId, provider: 'deepcrm', connectionRef: 'deepcrm:test',
  } })

  // While a conversation is open, an unauthenticated caller knowing visitorId
  // cannot overwrite the visitor's tokenHash or hijack the active conversation.
  const hijack = await f.start({ visitorId, name: 'Hijacker', email: 'hijack@elsewhere.test' })
  assert.equal(hijack.response.statusCode, 401)
  assert.equal(hijack.response.json().error.code, 'VISITOR_TOKEN_INVALID')
  const intact = await f.prisma.commsWebsiteChatVisitor.findUniqueOrThrow({ where: { id: visitor.id } })
  assert.equal(intact.tokenHash, visitor.tokenHash)
  assert.deepEqual([intact.name, intact.email], ['Jana Nová', 'jana.nova@example.test'])

  // Once the open conversation ends, a returning start proves nothing about who
  // sent it, so a later one with the same visitor id still never points the
  // contact, or the CRM capture, at another email.
  await f.prisma.commsConversation.update({ where: { id: conversation.conversationId }, data: { state: 'resolved' } })
  const later = await f.start({ visitorId, name: 'Jana', email: 'someone@elsewhere.test' })
  assert.equal(await reviews(), 1, 'with a CRM, the message is reviewed')
  assert.equal(later.response.statusCode, 201)
  const kept = await f.prisma.commsWebsiteChatVisitor.findUniqueOrThrow({ where: { id: visitor.id } })
  assert.deepEqual([kept.name, kept.email], ['Jana', 'jana.nova@example.test'])
  assert.equal((await f.prisma.commsStream.findUniqueOrThrow({ where: { id: stream.id } })).customerAddress,
    'jana.nova@example.test')

  // Without an email there is nobody to write to the CRM, and the stream is addressed by the visitor id.
  const anonymous = await f.started({ visitorId: `browser-${randomUUID()}` })
  const anonymousStream = await f.prisma.commsStream.findFirstOrThrow({
    where: { conversations: { some: { conversationId: anonymous.conversationId } } },
  })
  assert.equal(anonymousStream.customerAddress, `web:${anonymousStream.externalStreamId}`)
  assert.equal((await f.jobs(WEBSITE_CHAT_CRM_CAPTURE_TOPIC)).length, 1)
})

dbTest('a first message is held to the form the page shows', async (t) => {
  const f = await websiteChatWorld(t, {
    intake: { name: 'required', email: 'optional', consent: { required: true, text: 'I agree.', url: `${PAGE}/terms` } },
    present: false,
  })
  const consentAcceptedAt = new Date().toISOString()
  const refused = async (input: Record<string, unknown>, code: string, field?: string) => {
    const { response } = await f.start(input)
    assert.equal(response.statusCode, 400, JSON.stringify(input))
    assert.equal(response.json().error.code, code)
    if (field) assert.equal(response.json().error.field, field)
  }
  await refused({ consentAcceptedAt }, 'INTAKE_FIELD_REQUIRED', 'name')
  await refused({ name: 'Jana', email: 'jana@example.test' }, 'INTAKE_FIELD_REQUIRED', 'consentAcceptedAt')
  await refused({ name: 'Jana', consentAcceptedAt, email: 'jana@example.test', company: 'Acme' }, 'VALIDATION_ERROR')
  await refused({ name: 'Jana', consentAcceptedAt, email: 'jana@example.test', message: 'x'.repeat(2001) },
    'VALIDATION_ERROR', 'body')
  // Agreement to a sentence the team has since rewritten is not recorded: the widget asks again.
  const stale = await f.start({ name: 'Jana', consentAcceptedAt, consentText: 'I agreed to the old terms.' })
  assert.equal(stale.response.statusCode, 409)
  assert.equal(stale.response.json().error.code, 'CONSENT_CHANGED')
  assert.equal(await f.prisma.commsConversation.count({ where: { organizationId: f.organizationId } }), 0)

  const conversation = await f.started({
    name: 'Jana', consentAcceptedAt, consentText: 'I agree.', email: 'jana@example.test',
  })
  const visitor = await f.prisma.commsWebsiteChatVisitor.findFirstOrThrow({ where: { endpointId: f.endpointId } })
  assert.equal(visitor.consentUrl, `${PAGE}/terms`)
  assert.equal(visitor.consentText, 'I agree.')
  assert.ok(visitor.consentAcceptedAt)
  assert.equal(conversation.messages.length, 1)

  // Who can answer never changes what a first message must carry: the visitor filled in the form
  // they were shown, which can predate everyone going offline.
  const quiet = await websiteChatWorld(t, { intake: { email: 'optional' }, present: false })
  assert.equal((await quiet.start({})).response.statusCode, 201)

  const off = await websiteChatWorld(t, { intake: { name: 'off' } })
  const { response } = await off.start({ name: 'Jana', email: 'jana@example.test' })
  assert.equal(response.json().error.code, 'INTAKE_FIELD_NOT_ASKED')

  const big = await f.call('POST', '/conversations', {
    payload: { visitorId: 'visitor-big', pageUrl: PAGE, language: 'en', message: 'x'.repeat(17 * 1024) },
  })
  assert.equal(big.statusCode, 413)
})

dbTest('a conversation is read only with its own visitor’s token', async (t) => {
  const f = await websiteChatWorld(t)
  const jana = await f.started()
  const petr = await f.started()
  const read = (conversationId: string, token?: string) => f.call('GET', `/conversations/${conversationId}`, { token })

  const own = await read(jana.conversationId, jana.visitorToken)
  assert.equal(own.statusCode, 200)
  const resumed = WebsiteChatConversationSchema.parse(own.json())
  assert.deepEqual({ ...resumed }, { ...jana })

  assert.equal((await read(jana.conversationId, petr.visitorToken)).statusCode, 404)
  assert.equal((await read('not-a-conversation', jana.visitorToken)).statusCode, 404)
  assert.equal((await read(randomUUID(), jana.visitorToken)).statusCode, 404)
  for (const token of [undefined, 'x'.repeat(43), `${jana.visitorToken}x`]) {
    const response = await read(jana.conversationId, token)
    assert.equal(response.statusCode, 401)
    assert.equal(response.json().error.code, 'VISITOR_TOKEN_INVALID')
  }
  // Another widget's visitor is nobody here.
  const other = await websiteChatWorld(t)
  const stranger = await other.started()
  assert.equal((await read(jana.conversationId, stranger.visitorToken)).statusCode, 401)
  // A refused page keeps the browser's memory: the answer is the page's standing, not the conversation's.
  const refused = await f.call('GET', `/conversations/${jana.conversationId}`, {
    origin: 'https://evil-acme.test', token: jana.visitorToken,
  })
  assert.equal(refused.statusCode, 403)
})
