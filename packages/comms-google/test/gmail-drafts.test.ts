import assert from 'node:assert/strict'
import test from 'node:test'

import { createGmailDraft, getGmailDraft } from '../src/gmail/drafts.js'
import { buildRawMessage } from '../src/gmail/mime-build.js'

const b64 = (value: string): string => Buffer.from(value).toString('base64url')

const response = (body: unknown) => ({
  json: async () => body,
  ok: true,
  status: 200,
  text: async () => JSON.stringify(body),
})

const draft = (payload: unknown) => ({
  id: 'draft-1',
  message: {
    id: 'message-1',
    payload,
    threadId: 'thread-1',
  },
})

test('Gmail draft reads retain bodies beyond the former byte budget', async () => {
  const body = 'x'.repeat(600 * 1024)
  const result = await getGmailDraft(async () => response(draft({
    headers: [{ name: 'To', value: 'person@example.test' }],
    mimeType: 'text/plain', body: { data: b64(body) },
  })), 'token', 'draft-1')
  assert.equal(result.body, body)
})

test('Gmail draft reads traverse deeply nested valid MIME without a read budget', async () => {
  const root: { mimeType: string; parts?: unknown[] } = { mimeType: 'multipart/mixed' }
  let cursor = root
  for (let index = 0; index <= 20; index += 1) {
    const child = { mimeType: 'multipart/mixed' }
    cursor.parts = [child]
    cursor = child
  }
  const result = await getGmailDraft(async () => response(draft(root)), 'token', 'draft-1')
  assert.equal(result.id, 'draft-1')
})

test('Gmail draft marks multipart alternatives as non-editable rather than flattening HTML', async () => {
  const result = await getGmailDraft(async () => response(draft({
    headers: [{ name: 'To', value: 'person@example.test' }],
    mimeType: 'multipart/alternative',
    parts: [
      { mimeType: 'text/plain', body: { data: b64('plain') } },
      { mimeType: 'text/html', body: { data: b64('<p>rich</p>') } },
    ],
  })), 'token', 'draft-1')
  assert.equal(result.editable, false)
  assert.equal(result.unsupportedReason, 'non_plain_content')
})

test('created Gmail replies bind the provider thread and RFC reply chain', async () => {
  let request: { body?: string } | undefined
  await createGmailDraft(async (_url, init) => {
    request = init
    return response({ id: 'draft-1', message: { id: 'message-1', threadId: 'thread-1' } })
  }, 'token', {
    to: ['person@example.test'], subject: 'Re: Status', body: 'Thanks.',
    inReplyTo: 'parent@example.test', references: ['parent@example.test'],
  }, 'thread-1')
  const message = JSON.parse(request?.body ?? '{}').message as { raw?: string; threadId?: string }
  const raw = Buffer.from(message.raw ?? '', 'base64url').toString('utf8')
  assert.equal(message.threadId, 'thread-1')
  assert.match(raw, /In-Reply-To: <parent@example\.test>/)
  assert.match(raw, /References: <parent@example\.test>/)
})
test('Gmail captures inline and provider attachment bytes in editable plain-text drafts', async () => {
  const binary = Buffer.from([0, 255, 1, 254])
  const result = await getGmailDraft(async (url) => {
    assert.equal(url.includes('/attachments/'), false, 'compose-only accounts must not need a message-read scope')
    return response(url.includes('format=raw')
    ? { id: 'draft-1', message: { id: 'message-1', raw: buildRawMessage({
      to: ['person@example.test'], subject: 'Files attached', body: 'Files attached', attachments: [
        { filename: 'report.pdf', mimeType: 'application/pdf', content: binary },
        { filename: 'data.csv', mimeType: 'text/csv', content: Buffer.from('a,b') },
      ],
    }) } }
    : draft({ mimeType: 'multipart/mixed', parts: [
      { mimeType: 'text/plain', body: { data: b64('Files attached') } },
      { filename: 'report.pdf', mimeType: 'application/pdf', body: { attachmentId: 'part-1', size: binary.length } },
      { filename: 'data.csv', mimeType: 'text/csv', body: { data: b64('a,b'), size: 3 } },
    ] }))
  }, 'token', 'draft-1')
  assert.equal(result.editable, true)
  assert.equal(result.unsupportedReason, null)
  assert.deepEqual(result.attachmentContents?.map((file) => file.content), [binary, Buffer.from('a,b')])
  assert.match(result.attachments[0]!.fingerprint!, /report\.pdf:4:application\/pdf:[a-f0-9]{64}/)
})

test('Gmail never captures an incomplete provider attachment', async () => {
  await assert.rejects(getGmailDraft(async () => response(draft({ mimeType: 'multipart/mixed', parts: [
    { mimeType: 'text/plain', body: { data: b64('hello') } },
    { filename: 'report.pdf', mimeType: 'application/pdf', body: { data: b64('bad'), size: 4 } },
  ] })), 'token', 'draft-1'), /incomplete/)
})
