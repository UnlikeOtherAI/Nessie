import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createMetaGraphClient } from '../src/client.js'
import { META_LOGIN_PERMISSIONS } from '../src/client-oauth.js'
import { MetaGraphError } from '../src/errors.js'
import { type CapturedRequest, config, fakeGraph, json } from './fake-graph.js'

const bearer = (request: CapturedRequest) => request.headers.get('authorization')

const assertTransport = (request: CapturedRequest) => {
  assert.equal(request.url.origin, 'https://graph.facebook.com')
  assert.equal(request.headers.get('accept-encoding'), 'identity')
  assert.deepEqual(request.options, { credentialsPresent: true, maxRedirects: 0 })
}

test('the sign-in dialog asks for the ten permissions without a Login for Business configuration', () => {
  const client = createMetaGraphClient({ config, fetchImpl: fakeGraph([]).fetchImpl })
  const url = new URL(client.buildAuthorizeUrl({
    redirectUri: 'https://api.example.test/api/comms/meta/callback', state: 'state-123',
  }))
  assert.equal(`${url.origin}${url.pathname}`, 'https://www.facebook.com/v26.0/dialog/oauth')
  assert.equal(url.searchParams.get('client_id'), '4242')
  assert.equal(url.searchParams.get('redirect_uri'), 'https://api.example.test/api/comms/meta/callback')
  assert.equal(url.searchParams.get('state'), 'state-123')
  assert.equal(url.searchParams.get('response_type'), 'code')
  assert.equal(url.searchParams.get('scope'), META_LOGIN_PERMISSIONS.join(','))
  assert.equal(META_LOGIN_PERMISSIONS.length, 10)
  // Public comments: reading a Page's, answering and hiding them, and Instagram's.
  for (const scope of ['pages_read_user_content', 'pages_manage_engagement', 'instagram_manage_comments']) {
    assert.ok((META_LOGIN_PERMISSIONS as readonly string[]).includes(scope), scope)
  }
  assert.equal(url.searchParams.has('config_id'), false)
  assert.equal(url.toString().includes(config.appSecret), false)
})

test('a Login for Business configuration replaces the scope', () => {
  const client = createMetaGraphClient({
    config: { ...config, loginConfigId: '900100' }, fetchImpl: fakeGraph([]).fetchImpl,
  })
  const url = new URL(client.buildAuthorizeUrl({ redirectUri: 'https://api.example.test/cb', state: 's' }))
  assert.equal(url.searchParams.get('config_id'), '900100')
  assert.equal(url.searchParams.has('scope'), false)
})

test('the code is exchanged twice, and no secret or token is ever part of a URL', async () => {
  const graph = fakeGraph([json({ access_token: 'short-lived-user-token' }), json({ access_token: 'long-lived' })])
  const client = createMetaGraphClient({ config, fetchImpl: graph.fetchImpl })
  assert.deepEqual(await client.exchangeCode({
    code: 'auth-code', redirectUri: 'https://api.example.test/cb',
  }), { userToken: 'long-lived' })
  const [first, second] = graph.requests
  assert.ok(first && second)
  for (const request of graph.requests) {
    assertTransport(request)
    assert.equal(request.method, 'POST')
    assert.equal(request.url.toString(), 'https://graph.facebook.com/v26.0/oauth/access_token')
    assert.equal(request.headers.get('content-type'), 'application/x-www-form-urlencoded')
  }
  assert.deepEqual(Object.fromEntries(new URLSearchParams(first.body ?? '')), {
    client_id: '4242', client_secret: config.appSecret,
    redirect_uri: 'https://api.example.test/cb', code: 'auth-code',
  })
  assert.deepEqual(Object.fromEntries(new URLSearchParams(second.body ?? '')), {
    grant_type: 'fb_exchange_token', client_id: '4242', client_secret: config.appSecret,
    fb_exchange_token: 'short-lived-user-token',
  })
})

test('Pages are read across Meta’s paging from the cursor, never from its URL', async () => {
  const leakyNext = 'https://graph.facebook.com/v26.0/me/accounts?access_token=LEAKED-USER-TOKEN&after=cursor-2'
  const graph = fakeGraph([
    json({
      data: [
        {
          id: '101', name: 'Harbour Books', username: 'harbourbooks', access_token: 'page-token-101',
          tasks: ['MESSAGING', 'MODERATE'],
          instagram_business_account: { id: '17841400000000001', username: 'harbourbooks', name: 'Harbour' },
        },
        { id: '102', name: 'Kavárna U Mostu', access_token: 'page-token-102' },
        { id: '103', name: 'Missing token' },
      ],
      paging: { cursors: { after: 'cursor-2' }, next: leakyNext },
    }),
    json({
      data: [{ id: '104', name: 'Third', access_token: 'page-token-104', tasks: [] }],
      paging: { next: 'https://evil.example/v26.0/me/accounts?after=cursor-3' },
    }),
  ])
  const client = createMetaGraphClient({ config, fetchImpl: graph.fetchImpl })
  const pages = await client.listPages({ userToken: 'user-token' })
  assert.deepEqual(pages.map((page) => page.pageId), ['101', '102', '104'])
  assert.deepEqual(pages[0], {
    pageId: '101', name: 'Harbour Books', username: 'harbourbooks', accessToken: 'page-token-101',
    tasks: ['MESSAGING', 'MODERATE'],
    instagram: { accountId: '17841400000000001', username: 'harbourbooks', name: 'Harbour' },
  })
  assert.equal(pages[1]?.instagram, null)
  assert.equal(graph.requests.length, 2, 'a next page on another host is not followed')
  const [first, second] = graph.requests
  assert.ok(first && second)
  assert.equal(first.url.searchParams.get('fields'),
    'id,name,username,access_token,tasks,instagram_business_account{id,username,name}')
  assert.equal(second.url.searchParams.get('after'), 'cursor-2')
  for (const request of graph.requests) {
    assertTransport(request)
    assert.equal(bearer(request), 'Bearer user-token')
    assert.equal(request.url.searchParams.has('access_token'), false)
    assert.equal(request.url.toString().includes('LEAKED'), false)
  }
})

test('Page reading stops after ten reads', async () => {
  const page = (n: number) => json({
    data: [{ id: String(200 + n), name: `Page ${n}`, access_token: `t-${n}` }],
    paging: { next: `https://graph.facebook.com/v26.0/me/accounts?after=c-${n}` },
  })
  const graph = fakeGraph(Array.from({ length: 11 }, (_, n) => page(n)))
  const client = createMetaGraphClient({ config, fetchImpl: graph.fetchImpl })
  assert.equal((await client.listPages({ userToken: 'user-token' })).length, 10)
  assert.equal(graph.requests.length, 10)
})

test('granted scopes are the permissions whose status is granted', async () => {
  const graph = fakeGraph([json({ data: [
    { permission: 'pages_messaging', status: 'granted' },
    { permission: 'instagram_manage_messages', status: 'declined' },
    { permission: 'pages_show_list', status: 'granted' },
    { status: 'granted' },
  ] })])
  const client = createMetaGraphClient({ config, fetchImpl: graph.fetchImpl })
  assert.deepEqual(await client.grantedScopes({ userToken: 'user-token' }), ['pages_messaging', 'pages_show_list'])
  assert.equal(graph.requests[0]?.url.pathname, '/v26.0/me/permissions')
})

test('a Messenger reply carries its send key; an Instagram one does not', async () => {
  const graph = fakeGraph([
    json({ recipient_id: '6152483720011', message_id: 'm_sent_1' }),
    json({ recipient_id: '9001', message_id: 'm_sent_2' }),
  ])
  const client = createMetaGraphClient({ config, fetchImpl: graph.fetchImpl })
  assert.deepEqual(await client.sendText({
    provider: 'facebook', pageId: '101', pageToken: 'page-token', customerId: '6152483720011',
    text: 'Dobrý den, zásilka už je na cestě 🚚', humanAgent: false, metadata: 'send-key-1',
  }), { messageId: 'm_sent_1' })
  await client.sendText({
    provider: 'instagram', pageId: '101', pageToken: 'page-token', customerId: '9001',
    text: 'Gracias, lo revisamos', humanAgent: true, metadata: 'send-key-2',
  })
  const [messenger, instagram] = graph.requests
  assert.ok(messenger && instagram)
  assert.equal(messenger.url.toString(), 'https://graph.facebook.com/v26.0/101/messages')
  assert.equal(bearer(messenger), 'Bearer page-token')
  assert.deepEqual(JSON.parse(messenger.body ?? ''), {
    recipient: { id: '6152483720011' }, messaging_type: 'RESPONSE',
    message: { text: 'Dobrý den, zásilka už je na cestě 🚚', metadata: 'send-key-1' },
  })
  assert.deepEqual(JSON.parse(instagram.body ?? ''), {
    recipient: { id: '9001' }, messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT',
    message: { text: 'Gracias, lo revisamos' },
  })
})

test('a sender action names the customer and the action and nothing else', async () => {
  const graph = fakeGraph([
    json({ recipient_id: '6152483720011' }), json({ recipient_id: '9001' }), json({ recipient_id: '9001' }), json('ok'),
  ])
  const client = createMetaGraphClient({ config, fetchImpl: graph.fetchImpl })
  await client.senderAction({ pageId: '101', pageToken: 'page-token', customerId: '6152483720011', action: 'typing_on' })
  await client.senderAction({ pageId: '101', pageToken: 'page-token', customerId: '9001', action: 'typing_off' })
  // The read mark the reader sends for the person holding the conversation (Receipts).
  await client.senderAction({ pageId: '101', pageToken: 'page-token', customerId: '9001', action: 'mark_seen' })
  const [on, off, seen] = graph.requests
  assert.ok(on && off && seen)
  assert.equal(on.url.toString(), 'https://graph.facebook.com/v26.0/101/messages')
  assert.equal(bearer(on), 'Bearer page-token')
  assert.deepEqual(JSON.parse(on.body ?? ''), { recipient: { id: '6152483720011' }, sender_action: 'typing_on' })
  assert.deepEqual(JSON.parse(off.body ?? ''), { recipient: { id: '9001' }, sender_action: 'typing_off' })
  assert.deepEqual(JSON.parse(seen.body ?? ''), { recipient: { id: '9001' }, sender_action: 'mark_seen' })
  await assert.rejects(
    client.senderAction({ pageId: '101', pageToken: 'page-token', customerId: '9001', action: 'typing_on' }),
    (error: unknown) => error instanceof MetaGraphError && error.code === 'PROVIDER_REJECTED',
  )
})

test('subscribing, unsubscribing and verifying a Page', async () => {
  const graph = fakeGraph([
    json({ success: true }),
    json({ success: true }),
    json({ name: 'Harbour Books', id: '101' }),
    json({ data: [{ id: '4242', name: 'Nessie', subscribed_fields: [
      'messages', 'message_echoes', 'message_deliveries', 'message_reads', 'feed',
    ] }] }),
    json({ name: 'Harbour Books', id: '101' }),
    json({ data: [{ id: '777', name: 'Another tool' }] }),
    json({ name: 'Harbour Books', id: '101' }),
    // Subscribed before receipts were asked for: the next verify subscribes it again.
    json({ data: [{ id: '4242', name: 'Nessie', subscribed_fields: ['messages', 'message_echoes', 'feed'] }] }),
    json({ name: 'Harbour Books', id: '101' }),
    json({ data: [{ id: '4242', name: 'Nessie' }] }),
    json({ success: false }),
  ])
  const client = createMetaGraphClient({ config, fetchImpl: graph.fetchImpl })
  const page = { pageId: '101', pageToken: 'page-token' }
  await client.subscribePage(page)
  await client.unsubscribePage(page)
  assert.deepEqual(await client.verifyPage(page), { name: 'Harbour Books', subscribed: true })
  assert.deepEqual(await client.verifyPage(page), { name: 'Harbour Books', subscribed: false })
  assert.deepEqual(await client.verifyPage(page), { name: 'Harbour Books', subscribed: false })
  assert.deepEqual(await client.verifyPage(page), { name: 'Harbour Books', subscribed: true })
  await assert.rejects(client.subscribePage(page),
    (error: unknown) => error instanceof MetaGraphError && error.code === 'PROVIDER_REJECTED')
  const [subscribe, unsubscribe] = graph.requests
  assert.equal(subscribe?.method, 'POST')
  assert.equal(subscribe?.url.searchParams.get('subscribed_fields'),
    'messages,message_echoes,message_deliveries,message_reads,feed')
  assert.equal(unsubscribe?.method, 'DELETE')
  assert.equal(unsubscribe?.url.pathname, '/v26.0/101/subscribed_apps')
})

test('a customer’s name, or their Instagram handle, and their picture’s address', async () => {
  const picture = 'https://platform-lookaside.fbsbx.com/platform/profilepic/?psid=6152483720011&ext=1&hash=x'
  const graph = fakeGraph([
    json({ name: 'Dana Whitfield', profile_pic: picture }),
    json({ username: 'dana.w', profile_pic: 'http://cdn.example.test/plain.jpg' }),
    json({ profile_pic: 'not a url' }),
  ])
  const client = createMetaGraphClient({ config, fetchImpl: graph.fetchImpl })
  const ask = (provider: 'facebook' | 'instagram') =>
    client.customerProfile({ provider, customerId: '6152483720011', pageToken: 'page-token' })
  assert.deepEqual(await ask('facebook'), { displayName: 'Dana Whitfield', pictureUrl: picture })
  assert.deepEqual(await ask('instagram'), { displayName: '@dana.w', pictureUrl: null }, 'never over plain HTTP')
  assert.deepEqual(await ask('instagram'), { displayName: null, pictureUrl: null })
  assert.equal(graph.requests[0]?.url.searchParams.get('fields'), 'name,profile_pic')
  assert.equal(graph.requests[1]?.url.searchParams.get('fields'), 'name,username,profile_pic')
})

test('recent conversations come back oldest first, with the customer and the echoes told apart', async () => {
  const graph = fakeGraph([
    json({ instagram_business_account: { id: '17841400000000001' } }),
    json({ data: [{
      participants: { data: [
        { id: '17841400000000001', username: 'harbourbooks' },
        { id: '9001', username: 'dana.w' },
      ] },
      messages: { data: [
        { id: 'm_3', created_time: '2026-09-28T10:02:00+0000', from: { id: '17841400000000001' },
          message: 'Jasně, pošleme to zítra' },
        { id: 'm_2', created_time: '2026-09-28T10:01:00+0000', from: { id: '9001' }, message: '',
          attachments: { data: [{ mime_type: 'image/jpeg' }, { mime_type: 'application/pdf' }] } },
        { id: 'm_1', created_time: '2026-09-28T10:00:00+0000', from: { id: '9001' },
          message: 'Ahoj, kdy to přijde?? 🙏' },
        { id: 'm_bad', created_time: 'yesterday', from: { id: '9001' } },
      ] },
    }, { participants: { data: [{ id: '17841400000000001' }] } }] }),
  ])
  const client = createMetaGraphClient({ config, fetchImpl: graph.fetchImpl })
  const conversations = await client.listConversations({
    provider: 'instagram', pageId: '101', pageToken: 'page-token', conversations: 20, messagesEach: 20,
  })
  assert.equal(conversations.length, 1)
  const [conversation] = conversations
  assert.equal(conversation?.customerId, '9001')
  assert.equal(conversation?.customerName, 'dana.w')
  assert.deepEqual(conversation?.messages.map((event) => [event.messageId, event.kind]), [
    ['m_1', 'message'], ['m_2', 'message'], ['m_3', 'echo'],
  ])
  assert.deepEqual(conversation?.messages[1]?.attachments, ['image', 'file'])
  assert.equal(conversation?.messages[0]?.occurredAt, '2026-09-28T10:00:00.000Z')
  assert.equal(conversation?.messages[0]?.accountId, '17841400000000001')
  const list = graph.requests[1]
  assert.equal(list?.url.pathname, '/v26.0/101/conversations')
  assert.equal(list?.url.searchParams.get('platform'), 'instagram')
  assert.equal(list?.url.searchParams.get('limit'), '20')
  assert.equal(list?.url.searchParams.get('fields'),
    'participants,messages.limit(20){id,created_time,from,to,message,attachments{mime_type}}')
})

test('a token never reaches a requested URL or a thrown error', async () => {
  const secret = 'TOKEN-THAT-MUST-NOT-LEAK'
  const echo = (request: CapturedRequest) => json({
    error: { message: `Invalid token ${secret} for ${request.url.toString()}`, code: 190 },
  }, 400)
  const graph = fakeGraph(Array.from({ length: 14 }, () => echo))
  const client = createMetaGraphClient({ config: { ...config, appSecret: secret }, fetchImpl: graph.fetchImpl })
  const page = { pageId: '101', pageToken: secret }
  const calls: Array<() => Promise<unknown>> = [
    () => client.exchangeCode({ code: secret, redirectUri: 'https://api.example.test/cb' }),
    () => client.listPages({ userToken: secret }),
    () => client.grantedScopes({ userToken: secret }),
    () => client.subscribePage(page),
    () => client.unsubscribePage(page),
    () => client.verifyPage(page),
    () => client.customerProfile({ provider: 'facebook', customerId: '9001', pageToken: secret }),
    () => client.sendText({ ...page, provider: 'facebook', customerId: '9001', text: 'hi', humanAgent: false,
      metadata: 'k' }),
    () => client.senderAction({ ...page, customerId: '9001', action: 'typing_on' }),
    () => client.listConversations({ ...page, provider: 'facebook', conversations: 20, messagesEach: 20 }),
    () => client.replyToComment({ provider: 'facebook', commentId: '101_202', pageToken: secret, text: 'hi' }),
    () => client.setCommentHidden({ provider: 'instagram', commentId: '303', pageToken: secret, hidden: true }),
  ]
  for (const call of calls) {
    const error = await call().then(() => null, (thrown: unknown) => thrown)
    assert.ok(error instanceof MetaGraphError)
    assert.equal(error.code, 'NEEDS_REAUTHORIZATION')
    for (const text of [error.message, String(error), error.stack ?? '', JSON.stringify(error)]) {
      assert.equal(text.includes(secret), false, text)
    }
  }
  assert.equal(graph.requests.length, calls.length)
  for (const request of graph.requests) {
    assert.equal(request.url.toString().includes(secret), false, request.url.toString())
  }
})

test('an id that is not a Graph id never becomes a request path', async () => {
  const graph = fakeGraph([])
  const client = createMetaGraphClient({ config, fetchImpl: graph.fetchImpl })
  await assert.rejects(client.subscribePage({ pageId: '../me', pageToken: 't' }),
    (error: unknown) => error instanceof MetaGraphError && error.code === 'PROVIDER_REJECTED')
  assert.equal(graph.requests.length, 0)
})
