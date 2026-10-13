import assert from 'node:assert/strict'
import test from 'node:test'
import { readGmailMailAttachment } from '../src/gmail/mail-attachment.js'

const response = (body: unknown) => ({
  ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body),
})
const raw = { id: 'message-1', threadId: 'thread-1', payload: { parts: [
  { filename: 'inline.png', mimeType: 'image/png', body: { data: Buffer.from('inline').toString('base64url'), size: 6 } },
  { filename: 'report.pdf', mimeType: 'application/pdf', body: { attachmentId: 'file-1', size: 4 } },
] } }

test('received Gmail files resolve inline and provider bytes in the reader order', async () => {
  const calls: string[] = []
  const fetch = async (url: string) => {
    calls.push(url)
    return response(url.includes('/attachments/') ? { data: Buffer.from('file').toString('base64url') } : raw)
  }
  const input = { messageId: raw.id, threadId: raw.threadId, maxBytes: 100 }
  assert.equal((await readGmailMailAttachment(fetch, 'token', { ...input, attachmentIndex: 0 }))?.content.toString(), 'inline')
  const file = await readGmailMailAttachment(fetch, 'token', { ...input, attachmentIndex: 1 })
  assert.equal(file?.content.toString(), 'file')
  assert.equal(file?.filename, 'report.pdf')
  assert.ok(calls.some((url) => url.endsWith('/messages/message-1/attachments/file-1')))
})

test('another thread and a missing file cannot use an attachment doorway', async () => {
  const fetch = async () => response(raw)
  const input = { messageId: raw.id, maxBytes: 100, attachmentIndex: 0 }
  assert.equal(await readGmailMailAttachment(fetch, 'token', { ...input, threadId: 'foreign' }), null)
  assert.equal(await readGmailMailAttachment(fetch, 'token', { ...input, threadId: raw.threadId, attachmentIndex: 99 }), null)
})

test('oversized received bytes are refused before attachment transfer', async () => {
  const calls: string[] = []
  await assert.rejects(readGmailMailAttachment(async (url) => { calls.push(url); return response(raw) }, 'token', {
    threadId: raw.threadId, messageId: raw.id, attachmentIndex: 1, maxBytes: 3,
  }), /exceeds read limit/)
  assert.equal(calls.length, 1)
})
