import assert from 'node:assert/strict'
import test from 'node:test'

import { markGmailMessagesRead } from '../src/gmail/read-state.js'
import { getGmailMessage, getGmailThread, searchGmailThreads } from '../src/gmail/read.js'

const message = {
  id: 'gmail-message-1', threadId: 'gmail-thread-1', internalDate: '0',
  payload: { headers: [
    { name: 'From', value: 'sender@example.com' }, { name: 'To', value: 'recipient@example.com' },
    { name: 'Subject', value: 'Status' }, { name: 'Message-ID', value: '<parent@example.com>' },
  ], mimeType: 'text/plain', body: { data: Buffer.from('Hello').toString('base64url') } },
}

const response = (body: unknown) => ({
  ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body),
})

test('Gmail read results expose RFC Message-ID separately from provider ids', async () => {
  const fetch = async (url: string) => {
    if (url.includes('/messages?')) return response({ messages: [{ id: message.id }] })
    if (url.includes('/threads/')) return response({ messages: [message] })
    return response(message)
  }
  const [search] = await searchGmailThreads(fetch, 'token', { maxResults: 1 })
  const detail = await getGmailMessage(fetch, 'token', message.id)
  const [threadMessage] = await getGmailThread(fetch, 'token', message.threadId)

  assert.equal(search?.messageId, 'gmail-message-1')
  assert.equal(search?.threadId, 'gmail-thread-1')
  assert.equal(search?.rfcMessageId, '<parent@example.com>')
  assert.equal(detail.rfcMessageId, '<parent@example.com>')
  assert.equal(threadMessage?.rfcMessageId, '<parent@example.com>')
})

test('Gmail agent reads accept deep MIME, large headers and recipient lists', async () => {
  const nested: { mimeType: string; parts?: unknown[] } = { mimeType: 'multipart/mixed' }
  let cursor = nested
  for (let index = 0; index <= 20; index += 1) {
    const child = { mimeType: 'multipart/mixed' }
    cursor.parts = [child]
    cursor = child
  }
  await getGmailMessage(async () => response({ ...message, payload: nested }), 'token', message.id)
  await getGmailMessage(async () => response({ ...message, payload: {
      headers: [{ name: 'To', value: Array.from({ length: 51 }, (_, index) => `p${index}@example.test`).join(',') }],
      mimeType: 'text/plain', body: { data: Buffer.from('Hello').toString('base64url') },
    } }), 'token', message.id)
  await getGmailMessage(async () => response({ ...message, payload: {
      headers: Array.from({ length: 101 }, () => ({ name: 'X', value: 'y' })),
      mimeType: 'text/plain', body: { data: Buffer.from('Hello').toString('base64url') },
    } }), 'token', message.id)
})


test('agent thread reads return every body beyond former byte and message allowances', async () => {
  const body = 'Complete evidence. '.repeat(40_000)
  const messages = Array.from({ length: 101 }, (_, index) => ({
    ...message, id: `message-${index}`, payload: {
      ...message.payload,
      body: { data: Buffer.from(index === 100 ? body : 'Earlier message').toString('base64url') },
    },
  }))
  const raw = JSON.stringify({ messages })
  assert(raw.length > 512 * 1024)
  const thread = await getGmailThread(async () => new Response(raw), 'token', message.threadId)
  assert.equal(thread.length, 101)
  assert.equal(thread[100]?.body, body)
})

test('human open removes UNREAD only from displayed Gmail messages; agent GET stays read-only', async () => {
  const calls: { url: string; method?: string; body?: string }[] = []
  const fetch = async (url: string, init?: { method?: string; body?: string }) => {
    calls.push({ url, ...init })
    return response(message)
  }
  await getGmailMessage(fetch, 'token', message.id)
  assert.equal(calls.length, 1)
  assert.notEqual(calls[0]?.method, 'POST')
  await markGmailMessagesRead(fetch, 'token', [message.id])
  assert.equal(calls[1]?.method, 'POST')
  assert.match(calls[1]?.url ?? '', /messages\/batchModify$/u)
  assert.deepEqual(JSON.parse(calls[1]?.body ?? '{}'), { ids: [message.id], removeLabelIds: ['UNREAD'] })
  await assert.rejects(markGmailMessagesRead(fetch, 'token', [message.id, message.id]))
  assert.equal(calls.length, 2)
})
