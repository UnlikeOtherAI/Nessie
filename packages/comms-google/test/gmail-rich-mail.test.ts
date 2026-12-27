import assert from 'node:assert/strict'
import test from 'node:test'

import { getGmailDraft } from '../src/gmail/drafts.js'
import { listGmailMailThreads, readGmailMailThread } from '../src/gmail/mail-surface.js'
import { gmailMailSearchQuery } from '../src/gmail/mail-search-query.js'
import { buildRawMessage, canonicalDraftFingerprintInput } from '../src/gmail/mime-build.js'
import { getGmailThread, searchGmailThreads } from '../src/gmail/read.js'

const b64 = (value: string): string => Buffer.from(value).toString('base64url')
const response = (body: unknown) => ({
  json: async () => body, ok: true, status: 200, text: async () => JSON.stringify(body),
})
const decode = (raw: string): string => Buffer.from(raw, 'base64url').toString('utf8')

const base = { to: ['person@example.test'], subject: 'Hi', body: 'Plain' }
const image = { cid: 'logo@nessie', contentType: 'image/png', content: Buffer.from('png') }

test('rich messages nest text and sanitized HTML with cid pictures inside the attachments', () => {
  const raw = decode(buildRawMessage({
    ...base, html: '<p onclick="x()">Rich</p><script>x()</script><img src="cid:logo@nessie">', inlineImages: [image],
    attachments: [{ filename: 'a.txt', mimeType: 'text/plain', content: Buffer.from('a') }],
  }))
  const order = ['multipart/mixed', 'multipart/related', 'multipart/alternative', 'text/html', 'Content-ID: <logo@nessie>']
    .map((needle) => raw.indexOf(needle))
  assert.deepEqual(order, [...order].sort((left, right) => left - right))
  assert.equal(order.includes(-1), false)
  assert.match(raw, /Content-Disposition: inline/)
  const html = Buffer.from(/text\/html[^\n]*\r\n[^\n]*\r\n\r\n([A-Za-z0-9+/=\r\n]+?)\r\n--/.exec(raw)![1]!, 'base64')
    .toString('utf8')
  assert.equal(html, '<p>Rich</p><img src="cid:logo@nessie" />')
})

test('rich input errors are refused and plain fingerprints are unchanged', () => {
  assert.throws(() => buildRawMessage({ ...base, inlineImages: [image] }), /HTML part/)
  assert.throws(() => buildRawMessage({ ...base, html: '<p>a</p>', bodyHtml: '<p>b</p>' }), /not both/)
  assert.throws(() => buildRawMessage({ ...base, html: '<p>a</p>', inlineImages: [{ ...image, cid: 'a>\r\nBcc: x' }] }))
  const plain = canonicalDraftFingerprintInput(base)
  assert.doesNotMatch(plain, /html|inlineImageIds/)
  assert.notEqual(canonicalDraftFingerprintInput({ ...base, html: '<p>a</p>' }), plain)
})

test('a stored rich draft reads back its HTML and inline pictures and stays non-editable', async () => {
  const draft = await getGmailDraft(async () => response({ id: 'd', message: { id: 'm', payload: {
    mimeType: 'multipart/related', headers: [], parts: [
      { mimeType: 'multipart/alternative', parts: [
        { mimeType: 'text/plain', body: { data: b64('Plain') } },
        { mimeType: 'text/html', body: { data: b64('<p>Rich</p>') } },
      ] },
      { mimeType: 'image/png', filename: 'logo.png', body: { data: b64('png'), size: 3 }, headers: [
        { name: 'Content-ID', value: '<logo@nessie>' }, { name: 'Content-Disposition', value: 'inline' },
      ] },
    ],
  } } }), 'token', 'd')
  assert.equal(draft.html, '<p>Rich</p>')
  assert.equal(draft.editable, false)
  assert.deepEqual(draft.attachments, [])
  assert.equal(draft.inlineImages?.[0]?.cid, 'logo@nessie')
})

test('folder, filter and address search terms are mapped and escaped', () => {
  assert.equal(gmailMailSearchQuery({ folder: 'archive', filter: 'attachments', to: 'a b', unreadOnly: true,
    before: new Date(2000) }, 'personal'),
  'to:"a b" before:2 is:unread has:attachment -in:inbox -in:trash -in:spam')
  assert.equal(gmailMailSearchQuery({ filter: 'flagged' }, 'personal'), 'is:starred')
  assert.equal(gmailMailSearchQuery({ filter: 'unread', unreadOnly: true }, 'personal'), 'is:unread')
  assert.throws(() => gmailMailSearchQuery({ to: 'x" in:trash "' }, 'personal'))
})

test('thread listing selects the label, flags starred threads and opens bins only for the owner', async () => {
  const urls: string[] = []
  const fetchImpl = async (url: string) => {
    urls.push(url)
    return response(url.includes('/threads?') ? { threads: [{ id: 't' }] }
      : { messages: [{ id: 'm', labelIds: ['STARRED', 'TRASH', 'Label_1'], snippet: 'a &amp; b' }] })
  }
  const page = await listGmailMailThreads(fetchImpl, 'token', { pageSize: 10, folder: 'trash' })
  assert.match(urls[0]!, /labelIds=TRASH/)
  assert.match(urls[0]!, /includeSpamTrash=true/)
  assert.deepEqual(
    [page.items[0]?.flagged, page.items[0]?.labelIds, page.items[0]?.folder, page.items[0]?.snippet],
    [true, ['STARRED', 'TRASH', 'Label_1'], 'trash', 'a & b'])
  urls.length = 0
  await listGmailMailThreads(fetchImpl, 'token', { pageSize: 10, folder: 'trash', externalReader: {} })
  assert.doesNotMatch(urls[0]!, /includeSpamTrash/)
})

const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:e1', 'DTSTART:20260710T100000Z',
  'ATTENDEE;PARTSTAT=TENTATIVE:mailto:me@example.test', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
const thread = { messages: [{ id: 'm', payload: {
  mimeType: 'multipart/mixed', headers: [{ name: 'Delivered-To', value: 'me@example.test' }], parts: [
    { mimeType: 'application/ics', filename: 'invite.ics', body: { attachmentId: 'a1', size: ics.length } },
  ],
} }] }

test('invitations are read into both Gmail readers, and a failed attachment read keeps the mail', async () => {
  const fetchImpl = async (url: string) => response(url.includes('/attachments/a1') ? { data: b64(ics) } : thread)
  const surface = await readGmailMailThread(fetchImpl, 'token', 't')
  assert.equal(surface.messages[0]?.calendarInvite?.status, 'tentative')
  const [detail] = await getGmailThread(fetchImpl, 'token', 't')
  assert.equal(detail?.calendarInvite?.uid, 'e1')
  const broken = await readGmailMailThread(async (url) => {
    if (url.includes('/attachments/')) throw new Error('offline')
    return response(thread)
  }, 'token', 't')
  assert.equal(broken.messages.length, 1)
  assert.equal(broken.messages[0]?.calendarInvite, undefined)
})

test('agent search snippets are plain text', async () => {
  const [summary] = await searchGmailThreads(async (url) => response(url.includes('/messages?')
    ? { messages: [{ id: 'm' }] } : { id: 'm', snippet: 'Tom&#39;s &lt;plan&gt;' }), 'token', {})
  assert.equal(summary?.snippet, "Tom's <plan>")
})

test('multipart mail preserves a binary PDF across base64 line wrapping', () => {
  const content = Buffer.alloc(2_300_000, 0xff)
  content.write('%PDF-1.7')
  const raw = decode(buildRawMessage({ ...base, attachments: [
    { filename: 'report.pdf', mimeType: 'application/pdf', content },
  ] }))
  assert.match(raw, /multipart\/mixed/)
  const part = raw.slice(raw.indexOf('Content-Type: application/pdf'))
  assert.match(part, /Content-Disposition: attachment;.*report\.pdf/)
  const data = part.split('\r\n\r\n')[1]!.split('\r\n--')[0]!
  assert.ok(Buffer.from(data, 'base64').equals(content))
})
