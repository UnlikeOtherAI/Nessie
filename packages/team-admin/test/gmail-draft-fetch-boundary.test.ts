import assert from 'node:assert/strict'
import test from 'node:test'

import { getGmailDraft } from '@nessie/comms-google'

import { gmailFetch } from '../src/gmail-drafts.js'
import { ENCRYPTION_SECRET, liveDraft } from './gmail-draft-test-support.js'

const largeBody = 'A'.repeat(600 * 1024)
const largeDraft = JSON.stringify(liveDraft({ message: {
  id: 'msg-1', threadId: 'thread-1', payload: {
    mimeType: 'text/plain', body: { data: Buffer.from(largeBody).toString('base64url') },
  },
} }))

test('the Gmail fetch adapter preserves streaming bytes and response headers', async () => {
  const upstream = new Response('{"ok":true}', { headers: { 'content-length': '11' } })
  const response = await gmailFetch({
    encryptionSecret: ENCRYPTION_SECRET,
    fetchImpl: (async () => upstream) as never,
  })('https://gmail.example.test/drafts')
  assert.ok(response.body, 'complete reads retain the original response stream')
  assert.equal(response.headers?.get('content-length'), '11')
})

test('the Gmail fetch adapter reads a complete draft beyond the former content-length cap', async () => {
  const draft = await getGmailDraft(gmailFetch({
    encryptionSecret: ENCRYPTION_SECRET,
    fetchImpl: (async () => new Response(largeDraft, {
      headers: { 'content-length': String(Buffer.byteLength(largeDraft)) },
    })) as never,
  }), 'token', 'draft-1')
  assert.equal(draft.body, largeBody)
})

test('the Gmail fetch adapter completes a large chunked provider stream', async () => {
  let cancelled = false
  const bytes = new TextEncoder().encode(largeDraft)
  const stream = new ReadableStream<Uint8Array>({
    cancel: () => { cancelled = true },
    start: (controller) => {
      controller.enqueue(bytes.subarray(0, 400000))
      controller.enqueue(bytes.subarray(400000))
      controller.close()
    },
  })
  const draft = await getGmailDraft(gmailFetch({
    encryptionSecret: ENCRYPTION_SECRET,
    fetchImpl: (async () => new Response(stream)) as never,
  }), 'token', 'draft-1')
  assert.equal(draft.body, largeBody)
  assert.equal(cancelled, false)
})

test('the Gmail fetch adapter preserves a provider stream failure', async () => {
  const failure = new Error('Provider stream disconnected')
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => controller.error(failure),
  })
  await assert.rejects(
    getGmailDraft(gmailFetch({
      encryptionSecret: ENCRYPTION_SECRET,
      fetchImpl: (async () => new Response(stream)) as never,
    }), 'token', 'draft-1'),
    failure,
  )
})
