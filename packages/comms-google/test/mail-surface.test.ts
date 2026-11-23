import assert from 'node:assert/strict'
import test from 'node:test'

import { listGmailMailThreads, readGmailMailThread } from '../src/gmail/mail-surface.js'

const b64 = (value: string): string => Buffer.from(value).toString('base64url')

const response = (body: unknown) => ({
  json: async () => body,
  ok: true,
  status: 200,
  text: async () => JSON.stringify(body),
})

test('Gmail mail paging preserves the provider cursor and estimate', async () => {
  const calls: string[] = []
  const fetch = async (url: string) => {
    calls.push(url)
    if (url.includes('/threads?')) return response({
      nextPageToken: 'google-next-token', resultSizeEstimate: 4242, threads: [{ id: 'thread-1' }],
    })
    return response({ messages: [{
      id: 'message-1', internalDate: '1000', labelIds: ['UNREAD'], payload: {
        headers: [{ name: 'From', value: 'sender@example.test' }, { name: 'Subject', value: 'Hello' }],
        mimeType: 'text/html', body: { data: b64('<img src="https://tracker.test/pixel">hello') },
      }, threadId: 'thread-1',
    }] })
  }
  const page = await listGmailMailThreads(fetch, 'token', {
    cursor: 'old-token', pageSize: 25, query: 'from:sender@example.test', unreadOnly: true,
  })
  assert.equal(page.nextCursor, 'google-next-token')
  assert.equal(page.estimate, 4242)
  assert.equal(page.items[0]?.unread, true)
  assert.equal(page.items[0]?.messageCount, 1)
  assert.equal(page.items[0]?.subject, 'Hello')
  assert.ok(calls[0]?.includes('pageToken=old-token'))
  assert.ok(calls[0]?.includes('is%3Aunread'))
  assert.ok(calls[1]?.includes('format=metadata'))
  assert.equal(calls.some((url) => url.includes('format=full')), false)
})

test('Gmail conversation sanitizes provider HTML before returning it', async () => {
  const conversation = await readGmailMailThread(async () => response({ messages: [{
    id: 'message-1', internalDate: '2000', payload: {
      headers: [
        { name: 'Subject', value: 'Hi' },
        { name: 'Message-ID', value: ' <Reply@Example.Test> ' },
        { name: 'In-Reply-To', value: ' <Parent@Example.Test> ' },
        { name: 'Reply-To', value: '"Petra, finance" <petra@example.test>' },
      ], mimeType: 'text/html',
      body: { data: b64('<script>bad()</script><img src="https://remote.test/a">safe') },
    }, threadId: 'thread-1',
  }] }), 'token', 'thread-1')
  assert.equal(conversation.messages[0]?.body.includes('<script'), false)
  assert.ok(conversation.messages[0]?.body.includes('data-blocked-src'))
  assert.equal(conversation.messages[0]?.blockedRemoteContent, true)
  assert.equal(conversation.messages[0]?.messageId, 'reply@example.test')
  assert.equal(conversation.messages[0]?.inReplyTo, 'parent@example.test')
  assert.equal(conversation.messages[0]?.replyTo, '"Petra, finance" <petra@example.test>')
})

test('Gmail conversation clamps provider data to the connected-mail contract', async () => {
  const conversation = await readGmailMailThread(async () => response({ messages: [{
    id: 'message-1', internalDate: '2000', payload: {
      headers: [
        { name: 'From', value: 'f'.repeat(1_001) },
        { name: 'Subject', value: 's'.repeat(1_001) },
        { name: 'To', value: Array.from({ length: 101 }, (_, i) => `person${i}@example.test`).join(',') },
      ],
      mimeType: 'text/plain', body: { data: b64('x'.repeat(100_001)) },
    }, threadId: 'thread-1',
  }] }), 'token', 'thread-1')
  const message = conversation.messages[0]
  assert.equal(message?.body.length, 100_000)
  assert.equal(message?.from?.length, 1_000)
  assert.equal(message?.subject.length, 1_000)
  assert.equal(message?.to.length, 100)
})

test('Gmail preserves quoted display-name recipients and inline filename attachments', async () => {
  const conversation = await readGmailMailThread(async () => response({ messages: [{
    id: 'message-1', internalDate: '2000', payload: {
      filename: 'logo.png', mimeType: 'image/png', body: { data: b64('inline') },
      headers: [{ name: 'To', value: '"Nessie, Team" <team@example.test>, person@example.test' }],
    }, threadId: 'thread-1',
  }] }), 'token', 'thread-1')
  assert.deepEqual(conversation.messages[0]?.to, [
    '"Nessie, Team" <team@example.test>', 'person@example.test',
  ])
  assert.equal(conversation.messages[0]?.attachments[0]?.filename, 'logo.png')
})

test('Gmail thread metadata requests are concurrent but bounded', async () => {
  let active = 0
  let peak = 0
  const fetch = async (url: string) => {
    if (url.includes('/threads?')) return response({
      threads: Array.from({ length: 24 }, (_, index) => ({ id: `thread-${index}` })),
    })
    active += 1
    peak = Math.max(peak, active)
    await new Promise((resolve) => setImmediate(resolve))
    active -= 1
    return response({ messages: [{
      id: 'message', internalDate: '1000', payload: {
        headers: [{ name: 'Subject', value: 'Bounded' }], mimeType: 'text/plain', body: { data: b64('ok') },
      }, threadId: 'thread',
    }] })
  }
  const page = await listGmailMailThreads(fetch, 'token', { pageSize: 24 })
  assert.equal(page.items.length, 24)
  assert.ok(peak > 1, 'metadata must not be requested serially')
  assert.ok(peak <= 8, `metadata concurrency must be bounded, received ${peak}`)
})

test('Gmail opens a thread beyond the former decoded-body budget', async () => {
  const conversation = await readGmailMailThread(async () => response({ messages: [{
      id: 'message-1', internalDate: '2000', payload: {
        headers: [{ name: 'Subject', value: 'Too large' }], mimeType: 'text/plain',
        body: { data: b64('x'.repeat(300 * 1024)) },
      }, threadId: 'thread-1',
    }] }), 'token', 'thread-1')
  assert.equal(conversation.messages.length, 1)
})

test('Gmail mail surface reads deep and wide valid MIME trees', async () => {
  const deep: { mimeType: string; parts?: unknown[] } = { mimeType: 'multipart/mixed' }
  let cursor = deep
  for (let index = 0; index <= 20; index += 1) {
    const child = { mimeType: 'multipart/mixed' }
    cursor.parts = [child]
    cursor = child
  }
  const wide = {
    mimeType: 'multipart/mixed',
    parts: Array.from({ length: 201 }, () => ({ mimeType: 'text/plain', body: { data: b64('x') } })),
  }
  for (const payload of [deep, wide]) {
    const conversation = await readGmailMailThread(async () => response({ messages: [{
        id: 'message-1', payload, threadId: 'thread-1',
      }] }), 'token', 'thread-1')
    assert.equal(conversation.messages.length, 1)
  }
})

test('Gmail mail surface bounds messages before MIME traversal but preserves truncation', async () => {
  const messages = Array.from({ length: 201 }, (_, index) => ({
    id: `message-${index}`, internalDate: String(index), payload: {
      mimeType: 'text/plain', body: { data: b64('ok') },
    }, threadId: 'thread-1',
  }))
  const conversation = await readGmailMailThread(
    async () => response({ messages }), 'token', 'thread-1',
  )
  assert.equal(conversation.earlierMessagesMayExist, true)
  assert.equal(conversation.messageCount, 201)
  assert.equal(conversation.messages.length, 200)
  assert.equal(conversation.messages[0]?.id, 'message-1')
})

test('team imports never surface a private draft, attachment or snippet from a mixed Gmail thread', async () => {
  const draft = { id: 'private-draft', labelIds: ['DRAFT', 'SENT'], snippet: 'private draft',
    internalDate: '3000', payload: { headers: [{ name: 'Subject', value: 'private subject' }],
      parts: [{ filename: 'private.pdf', body: { attachmentId: 'private-file' } }] } }
  const incoming = { id: 'delivered', labelIds: ['INBOX'], internalDate: '1000',
    payload: { headers: [{ name: 'Subject', value: 'Received mail' }] } }
  const sent = { id: 'reply', labelIds: ['SENT'], internalDate: '2000',
    payload: { headers: [{ name: 'Subject', value: 'Our reply' }] } }
  const fetch = async (url: string) => url.includes('/threads?')
    ? response({ threads: [{ id: 'mixed', snippet: 'private draft' }, { id: 'draft-only' }] })
    : response({ messages: url.includes('draft-only') ? [draft] : [incoming, sent, draft] })
  const page = await listGmailMailThreads(fetch, 'token', { pageSize: 25, sharedHistory: true })
  assert.deepEqual(page.items.map((row) => row.id), ['mixed'])
  assert.equal(page.items[0]?.messageCount, 2)
  assert.equal(page.items[0]?.hasAttachments, false)
  assert.doesNotMatch(JSON.stringify(page), /private/)
  const thread = await readGmailMailThread(fetch, 'token', 'mixed', true)
  assert.deepEqual(thread.messages.map((message) => message.id), ['delivered', 'reply'])
  assert.deepEqual(thread.messages.map((message) => message.providerSent), [false, true])
  // Google's acceptance time is the arrival, so a live sync counts the delivery as new mail.
  assert.deepEqual(thread.messages.map((message) => message.arrivedAt),
    [new Date(1000).toISOString(), new Date(2000).toISOString()])
  assert.doesNotMatch(JSON.stringify(thread), /private/)
  assert.equal((await readGmailMailThread(fetch, 'token', 'mixed')).messageCount, 3)
})
