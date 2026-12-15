import assert from 'node:assert/strict'
import test from 'node:test'

import { GoogleResponseTooLargeError } from '../src/http.js'
import { GmailSearchFilterError, gmailMailSearchQuery } from '../src/gmail/mail-search-query.js'
import {
  GMAIL_EXTERNAL_METADATA_MAX_BYTES,
  GMAIL_EXTERNAL_THREAD_MAX_BYTES,
  listGmailMailThreads,
  readGmailMailThread,
} from '../src/gmail/mail-surface.js'

const b64 = (value: string): string => Buffer.from(value).toString('base64url')

type Init = { signal?: AbortSignal }

const response = (body: unknown) => ({
  json: async () => body,
  ok: true,
  status: 200,
  text: async () => JSON.stringify(body),
})

const message = (input: {
  id: string; labels?: string[]; date: number; subject: string; snippet: string; from?: string; text?: string
}) => ({
  id: input.id,
  internalDate: String(input.date),
  ...(input.labels ? { labelIds: input.labels } : {}),
  snippet: input.snippet,
  threadId: 'thread-1',
  payload: {
    headers: [
      { name: 'From', value: input.from ?? 'buyer@example.test' },
      { name: 'Subject', value: input.subject },
    ],
    mimeType: 'text/plain',
    body: { data: b64(input.text ?? input.snippet) },
  },
})

const query = (url: string): string | null => new URL(url).searchParams.get('q')

test('the personal and shared queries keep their exact earlier form', () => {
  assert.equal(gmailMailSearchQuery({ query: 'from:a@example.test', unreadOnly: true }, 'personal'),
    'from:a@example.test is:unread')
  assert.equal(gmailMailSearchQuery({ query: 'quote' }, 'shared'), '{in:inbox in:sent} quote')
  assert.equal(gmailMailSearchQuery({}, 'personal'), undefined)
})

test('an external query is one group beside top-level filters and corpus exclusions', () => {
  assert.equal(gmailMailSearchQuery({
    query: 'revised OR quote', from: 'Jane Buyer', subject: 'Quote (v2)', since: new Date('2026-11-01T00:00:00Z'),
    unreadOnly: true,
  }, 'external'), '(revised OR quote) from:"Jane Buyer" subject:"Quote (v2)" after:1793491200 is:unread '
    + '-in:draft -in:spam -in:trash')
  assert.equal(gmailMailSearchQuery({}, 'external'), '-in:draft -in:spam -in:trash')
  // A person's own operators stay inside the admitted corpus.
  assert.equal(gmailMailSearchQuery({ query: 'in:anywhere' }, 'external'),
    '(in:anywhere) -in:draft -in:spam -in:trash')
})

test('filters Gmail cannot carry are refused by field, never approximated', () => {
  for (const [filters, field] of [
    [{ query: 'quote) OR (in:draft' }, 'query'],
    [{ query: 'quote OR (' }, 'query'],
    [{ query: '"unterminated' }, 'query'],
    [{ query: '{in:spam' }, 'query'],
    [{ from: 'a" OR in:draft "' }, 'from'],
    [{ subject: 'line\nbreak' }, 'subject'],
    [{ subject: '   ' }, 'subject'],
    [{ since: new Date(Number.NaN) }, 'since'],
  ] as const) {
    assert.throws(() => gmailMailSearchQuery(filters, 'external'),
      (error: unknown) => error instanceof GmailSearchFilterError && error.field === field)
  }
  // A person's own Gmail page keeps passing its query through unchanged.
  assert.equal(gmailMailSearchQuery({ query: 'quote) OR (x' }, 'personal'), 'quote) OR (x')
})

test('an external listing forms every field from admitted messages only', async () => {
  const calls: Array<{ url: string; init?: Init }> = []
  const controller = new AbortController()
  const fetch = async (url: string, init?: Init) => {
    calls.push({ url, ...(init ? { init } : {}) })
    if (url.includes('/threads?')) return response({
      threads: [
        { id: 'thread-1', snippet: 'DRAFT SECRET whole-thread snippet' },
        { id: 'thread-2', snippet: 'spam only' },
        { id: 'thread-3', snippet: 'unlabelled' },
      ],
    })
    if (url.includes('/threads/thread-1')) return response({ messages: [
      message({ id: 'm1', labels: ['INBOX', 'UNREAD'], date: 1000, subject: 'Quote', snippet: 'Delivered quote' }),
      message({ id: 'm2', labels: ['DRAFT'], date: 3000, subject: 'Draft reply', snippet: 'DRAFT SECRET',
        from: 'owner@example.test' }),
      message({ id: 'm3', labels: ['TRASH'], date: 2000, subject: 'Binned', snippet: 'binned text' }),
    ] })
    if (url.includes('/threads/thread-2')) return response({ messages: [
      message({ id: 'm4', labels: ['SPAM'], date: 1000, subject: 'Spam', snippet: 'spam' }),
    ] })
    return response({ messages: [message({ id: 'm5', date: 1000, subject: 'No labels', snippet: 'x' })] })
  }
  const page = await listGmailMailThreads(fetch, 'token', {
    pageSize: 10, query: 'quote', externalReader: { signal: controller.signal },
  })
  assert.deepEqual(page.items, [{
    flagged: false, labelIds: ['INBOX', 'UNREAD'],
    from: 'buyer@example.test', hasAttachments: false, id: 'thread-1', messageCount: 1,
    receivedAt: new Date(1000).toISOString(), snippet: 'Delivered quote', subject: 'Quote', unread: true,
  }])
  assert.equal(query(calls[0]!.url), '(quote) -in:draft -in:spam -in:trash')
  assert.ok(calls.every((call) => call.init?.signal === controller.signal), 'every request is cancellable')
})

test('the person-facing listing still uses Gmail’s whole-thread snippet and every message', async () => {
  const fetch = async (url: string, init?: Init) => {
    assert.equal(init?.signal, undefined)
    if (url.includes('/threads?')) return response({ threads: [{ id: 'thread-1', snippet: 'listed snippet' }] })
    return response({ messages: [
      message({ id: 'm1', labels: ['INBOX'], date: 1000, subject: 'Quote', snippet: 'Delivered' }),
      message({ id: 'm2', labels: ['DRAFT'], date: 3000, subject: 'Draft reply', snippet: 'Draft text' }),
    ] })
  }
  const page = await listGmailMailThreads(fetch, 'token', { pageSize: 10 })
  assert.equal(page.items[0]?.messageCount, 2)
  assert.equal(page.items[0]?.subject, 'Draft reply')
})

test('an external thread read drops drafts, spam and trash before projecting bodies', async () => {
  const fetch = async () => response({ messages: [
    message({ id: 'm1', labels: ['INBOX'], date: 1000, subject: 'Quote', snippet: 'a', text: 'The revised quote' }),
    message({ id: 'm2', labels: ['SENT'], date: 2000, subject: 'Re: Quote', snippet: 'b', text: 'Thanks' }),
    message({ id: 'm3', labels: ['DRAFT'], date: 3000, subject: 'Re: Quote', snippet: 'c', text: 'unsent words' }),
    message({ id: 'm4', labels: ['SPAM'], date: 4000, subject: 'Quote', snippet: 'd', text: 'spam words' }),
  ] })
  const conversation = await readGmailMailThread(fetch, 'token', 'thread-1', false, {})
  assert.deepEqual(conversation.messages.map((row) => [row.id, row.body]),
    [['m1', 'The revised quote'], ['m2', 'Thanks']])
  assert.equal(conversation.messageCount, 2)
  const person = await readGmailMailThread(fetch, 'token', 'thread-1')
  assert.equal(person.messages.length, 4, 'the owner’s own Mail page is unchanged')
})

test('external reads refuse a provider response larger than their bound before parsing', async () => {
  let cancelled = false
  const oversized = (bytes: number) => ({
    ...response({}),
    headers: { get: () => null },
    body: { getReader: () => {
      let sent = 0
      return {
        cancel: async () => { cancelled = true },
        read: async () => {
          sent += 1024 * 1024
          return sent > bytes + 2 * 1024 * 1024 ? { done: true } : { done: false, value: new Uint8Array(1024 * 1024) }
        },
      }
    } },
  })
  await assert.rejects(
    () => readGmailMailThread(async () => oversized(GMAIL_EXTERNAL_THREAD_MAX_BYTES), 'token', 'thread-1', false, {}),
    GoogleResponseTooLargeError,
  )
  assert.equal(cancelled, true, 'the stream stops at the bound')
  const declared = { ...response({}), headers: { get: (name: string) =>
    name === 'content-length' ? String(GMAIL_EXTERNAL_METADATA_MAX_BYTES + 1) : null } }
  await assert.rejects(() => listGmailMailThreads(async (url) => url.includes('/threads?')
    ? response({ threads: [{ id: 'thread-1' }] }) : declared, 'token', { pageSize: 10, externalReader: {} }),
  GoogleResponseTooLargeError)
})

test('an aborted external read rejects with the transport’s own cancellation', async () => {
  const controller = new AbortController()
  const fetch = async (_url: string, init?: Init) => new Promise<never>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
  })
  const pending = readGmailMailThread(fetch, 'token', 'thread-1', false, { signal: controller.signal })
  controller.abort()
  await assert.rejects(pending, (error: unknown) => error instanceof Error && error.name === 'AbortError')
})
