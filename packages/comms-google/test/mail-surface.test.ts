import assert from 'node:assert/strict'
import test from 'node:test'

import { gmailMailSearchQuery } from '../src/gmail/mail-search-query.js'
import {
  findGmailSentThreadId, listGmailInboxChanges, listGmailMailThreads, readGmailMailThread, readGmailMessageThreadId,
} from '../src/gmail/mail-surface.js'

const b64 = (value: string): string => Buffer.from(value).toString('base64url')

const response = (body: unknown) => ({
  json: async () => body,
  ok: true,
  status: 200,
  text: async () => JSON.stringify(body),
})

test('private reply polling asks only for inbox thread ids and change markers in one bounded call', async () => {
  const calls: string[] = []
  const changes = await listGmailInboxChanges(async (url) => {
    calls.push(url)
    return response({ threads: [
      { id: 'one', historyId: '123', snippet: 'never returned' }, { id: 'two' }, { historyId: 'bad' },
    ] })
  }, 'token')
  assert.deepEqual(changes, [{ id: 'one', historyId: '123' }, { id: 'two', historyId: null }])
  assert.equal(calls.length, 1)
  const url = new URL(calls[0]!)
  assert.ok(url.pathname.endsWith('/threads'))
  assert.equal(url.searchParams.get('fields'), 'threads(id,historyId)')
  assert.equal(url.searchParams.get('labelIds'), 'INBOX')
  assert.equal(url.searchParams.get('maxResults'), '50')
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

test('Inbox omits sent-only non-self threads, keeps self-sent notes and replies, and Sent keeps sent-only threads', async () => {
  const sentOnly = {
    id: 'm-sent-only', labelIds: ['SENT', 'INBOX'], internalDate: '1000',
    payload: {
      headers: [
        { name: 'From', value: 'robin.volf@kilomayo.com' },
        { name: 'To', value: 'prospect@spirit-bar.cz' },
        { name: 'Subject', value: 'Outreach note' },
      ],
    },
  }
  const selfNote = {
    id: 'm-self', labelIds: ['SENT', 'INBOX'], internalDate: '2000',
    payload: {
      headers: [
        { name: 'From', value: 'Robin Volf <robin.volf@kilomayo.com>' },
        { name: 'To', value: 'robin.volf@kilomayo.com' },
        { name: 'Subject', value: 'Reminder to self' },
      ],
    },
  }
  const replySent = {
    id: 'm-replied-1', labelIds: ['SENT'], internalDate: '1500',
    payload: {
      headers: [
        { name: 'From', value: 'robin.volf@kilomayo.com' },
        { name: 'To', value: 'martin@spirit-bar.cz' },
        { name: 'Subject', value: 'Bar pri partii deskovky' },
      ],
    },
  }
  const replyInbound = {
    id: 'm-replied-2', labelIds: ['INBOX'], internalDate: '3000',
    payload: {
      headers: [
        { name: 'From', value: 'Martin Jagr <martin@spirit-bar.cz>' },
        { name: 'To', value: 'robin.volf@kilomayo.com' },
        { name: 'Subject', value: 'Re: Bar pri partii deskovky' },
      ],
    },
  }
  const fetch = async (url: string) => {
    if (url.includes('/threads?')) {
      const threads = url.includes('labelIds=SENT')
        ? [{ id: 'sent-only' }, { id: 'replied' }]
        : [{ id: 'sent-only' }, { id: 'self-note' }, { id: 'replied' }]
      return response({ threads })
    }
    if (url.includes('/threads/sent-only')) return response({ messages: [sentOnly] })
    if (url.includes('/threads/self-note')) return response({ messages: [selfNote] })
    return response({ messages: [replySent, replyInbound] })
  }

  const inbox = await listGmailMailThreads(fetch, 'token', { folder: 'INBOX', pageSize: 25 })
  assert.deepEqual(inbox.items.map((row) => row.id), ['self-note', 'replied'])

  const sent = await listGmailMailThreads(fetch, 'token', { folder: 'Sent', pageSize: 25 })
  assert.deepEqual(sent.items.map((row) => row.id), ['sent-only', 'replied'])

  const opened = await readGmailMailThread(fetch, 'token', 'replied')
  assert.deepEqual(opened.messages.map((m) => [m.id, m.providerSent]), [['m-replied-1', true], ['m-replied-2', false]])
})

test('readGmailMessageThreadId resolves threadId from minimal message metadata', async () => {
  let requestedUrl = ''
  const threadId = await readGmailMessageThreadId(async (url: string) => {
    requestedUrl = url
    return response({ id: 'gmail-msg-1', threadId: 'gmail-thread-99' })
  }, 'token', 'gmail-msg-1')
  assert.equal(threadId, 'gmail-thread-99')
  assert.match(requestedUrl, /\/messages\/gmail-msg-1\?format=minimal&fields=threadId$/)
})

test('gmailMailSearchQuery applies flaggedOnly and hasAttachments alone and together', () => {
  assert.equal(gmailMailSearchQuery({ flaggedOnly: true }, 'personal'), 'is:starred')
  assert.equal(gmailMailSearchQuery({ hasAttachments: true }, 'personal'), 'has:attachment')
  assert.equal(
    gmailMailSearchQuery({ flaggedOnly: true, hasAttachments: true }, 'personal'),
    'is:starred has:attachment',
  )
  assert.equal(
    gmailMailSearchQuery({ flaggedOnly: true, hasAttachments: true, filter: 'flagged' }, 'personal'),
    'has:attachment is:starred',
  )
})

test('a backfill by RFC id reads no headers and refuses an ambiguous result', async () => {
  const lookup = (result: object) => findGmailSentThreadId(async (url) => {
    const params = new URL(url).searchParams
    assert.equal(params.get('fields'), 'threads(id),nextPageToken')
    assert.equal(params.get('q'), '{in:inbox in:sent} rfc822msgid:sent+1@example.test')
    assert.equal(params.get('maxResults'), '2')
    return response(result)
  }, 'token', '<sent+1@example.test>')
  assert.equal(await lookup({ threads: [{ id: 'one' }] }), 'one')
  assert.equal(await lookup({ threads: [{ id: 'one' }], nextPageToken: 'next' }), null)
  assert.equal(await lookup({ threads: [{ id: 'one' }, { id: 'two' }] }), null)
  assert.equal(await findGmailSentThreadId(async () => assert.fail(), 'token', 'invalid search'), null)
})
