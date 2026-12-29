import assert from 'node:assert/strict'
import test from 'node:test'

import {
  OUTBOX_VIEWS,
  OutboxEvidenceSchema,
  OutboxItemScheduleSchema,
  OutboxItemSendBackSchema,
  OutboxRequestRefMessageMetadataSchema,
  OutboxSendAllInputSchema,
  outboxEvidenceExternal,
  outboxRequestPath,
  outboxStatusesOfView,
  outboxViewOfStatus,
  readOutboxRequestRef,
} from '../outbox.js'
import { ClientsMessagePrepareInputSchema, OutboxRevisionSchema } from '../outbox-tools.js'
import { outboxSendBackContent } from '../outbox-words.js'

const REQUEST = '00000000-0000-4000-8000-0000000000e1'
const ITEM = '00000000-0000-4000-8000-0000000000a1'
const OTHER_ITEM = '00000000-0000-4000-8000-0000000000a2'

test('Send all requires a nonempty, bounded list of distinct draft versions', () => {
  const input = { view: 'to_review', request: REQUEST }
  const first = { id: ITEM, expectedRevision: 0 }
  const next = { id: OTHER_ITEM, expectedRevision: 9 }
  assert.ok(OutboxSendAllInputSchema.safeParse({ ...input, confirmed: [first, next] }).success)
  for (const confirmed of [undefined, [], [first, first], [{ id: ITEM }], [{ ...first, expectedRevision: -1 }]]) {
    assert.equal(OutboxSendAllInputSchema.safeParse({ ...input, confirmed }).success, false)
  }
  const many = Array.from({ length: 501 }, (_, index) =>
    ({ id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, expectedRevision: 0 }))
  assert.ok(OutboxSendAllInputSchema.safeParse({ ...input, confirmed: many.slice(0, 500) }).success)
  assert.equal(OutboxSendAllInputSchema.safeParse({ ...input, confirmed: many }).success, false)
})

const message = (overrides: Record<string, unknown> = {}) => ({
  to: { address: 'sarah@crown.example', name: 'Sarah Mills' },
  subject: 'A guest ale', body: 'Hi Sarah', reason: 'A free house with a guest line.', ...overrides,
})

test('every list is a view of exactly the statuses it shows; a message being sent sits with the sent ones', () => {
  assert.deepEqual(OUTBOX_VIEWS, ['to_review', 'scheduled', 'with_agent', 'sent', 'skipped'])
  assert.equal(outboxViewOfStatus('sending'), 'sent')
  assert.equal(outboxViewOfStatus('scheduled'), 'scheduled')
  assert.deepEqual(outboxStatusesOfView('sent'), ['sending', 'sent'])
  for (const view of OUTBOX_VIEWS) {
    for (const status of outboxStatusesOfView(view)) assert.equal(outboxViewOfStatus(status), view)
  }
})

test('evidence opens a Nessie path or a public https address, never anything else', () => {
  const evidence = (href: string) => OutboxEvidenceSchema.safeParse({ href, id: 'e1', kind: 'link', title: 'Page' })
  assert.ok(evidence('/documents/crown').success)
  assert.ok(evidence('https://maps.example/crown').success)
  for (const href of ['//evil.example/x', 'http://plain.example', 'javascript:alert(1)', 'ftp://files.example/a']) {
    assert.equal(evidence(href).success, false, href)
  }
  assert.equal(outboxEvidenceExternal({ href: '/documents/crown' }), false)
  assert.equal(outboxEvidenceExternal({ href: 'https://maps.example/crown' }), true)
})

test('a prepare call starts a request or adds to one, never both or neither', () => {
  assert.ok(ClientsMessagePrepareInputSchema.safeParse({ messages: [message()], request: 'Pubs within ten miles' })
    .success)
  assert.ok(ClientsMessagePrepareInputSchema.safeParse({ messages: [message()], requestId: REQUEST }).success)
  assert.equal(ClientsMessagePrepareInputSchema.safeParse({ messages: [message()] }).success, false)
  assert.equal(ClientsMessagePrepareInputSchema.safeParse({ messages: [message()], request: 'Pubs', requestId: REQUEST })
    .success, false)
  assert.equal(ClientsMessagePrepareInputSchema.safeParse({ messages: [], request: 'Pubs' }).success, false)
  // Czech, German, slang and a misspelling are all just words: nothing reads them for meaning.
  for (const body of ['Dobrý den, pivo z Mill Lane?', 'Hallo, ein Fass für Sie?', 'yo, wanna try our pale? 🍺',
    'Helo, woud you like a tastng?']) {
    assert.ok(ClientsMessagePrepareInputSchema.safeParse({ messages: [message({ body })], request: 'Pubs' }).success)
  }
  assert.equal(ClientsMessagePrepareInputSchema.safeParse({
    messages: [message({ sendAt: 'tomorrow morning' })], request: 'Pubs' }).success, false)
})

test('a schedule names an exact time and a note to the agent is never empty', () => {
  const answer = { expectedRevision: 2, message: { body: 'Hi', subject: 'Hello' } }
  assert.ok(OutboxItemScheduleSchema.safeParse({ ...answer, sendAt: '2026-11-10T09:00:00.000Z' }).success)
  assert.equal(OutboxItemScheduleSchema.safeParse({ ...answer, sendAt: 'Tuesday' }).success, false)
  assert.equal(OutboxItemSendBackSchema.safeParse({ everyWaiting: false, expectedRevision: 1, note: '   ' }).success,
    false)
})

test('the request card is a server pointer carrying only the request id', () => {
  const metadata = { outboxRequestRef: { requestId: REQUEST, schemaVersion: 1 } }
  assert.ok(OutboxRequestRefMessageMetadataSchema.safeParse(metadata).success)
  assert.equal(readOutboxRequestRef(metadata), REQUEST)
  assert.equal(readOutboxRequestRef({ outboxRequestRef: { requestId: REQUEST, schemaVersion: 1, counts: 4 } }), null)
  assert.equal(readOutboxRequestRef(null), null)
  assert.equal(outboxRequestPath(REQUEST), `/comms/outbox?request=${REQUEST}`)
})

test('a sent-back note opens in the reviewer’s own language, with the note as they typed it', () => {
  const note = 'Neuvádějte cenu.'
  assert.equal(outboxSendBackContent('en-GB', 1, 'Pubs', note),
    'Sent back from the Outbox: one message for “Pubs”.\n\nNeuvádějte cenu.')
  assert.match(outboxSendBackContent('cs', 3, 'Hospody', note), /^Vráceno ze sekce K odeslání: 3 zprávy pro „Hospody“\./u)
  assert.match(outboxSendBackContent('cs', 5, 'Hospody', note), /5 zpráv/u)
  assert.match(outboxSendBackContent('cs', 22, 'Hospody', note), /22 zprávy/u)
  assert.match(outboxSendBackContent('cs', 12, 'Hospody', note), /12 zpráv/u)
  assert.match(outboxSendBackContent('de', 4, 'Kneipen', 'Bitte ohne Preis.'), /4 Nachrichten für „Kneipen“/u)
  for (const language of ['en-US', 'fr', 'it', 'es'] as const) {
    assert.ok(outboxSendBackContent(language, 2, 'Pubs', note).endsWith(`\n\n${note}`), language)
  }
})

test('OutboxRevisionSchema accepts itemId, replacesItemId, or matching alias while refusing mismatches', () => {
  assert.deepEqual(OutboxRevisionSchema.parse({ itemId: ITEM, body: 'Updated' }),
    { itemId: ITEM, body: 'Updated' })
  assert.deepEqual(OutboxRevisionSchema.parse({ itemId: ITEM, expectedRevision: 3, body: 'Updated' }),
    { itemId: ITEM, expectedRevision: 3, body: 'Updated' })
  assert.deepEqual(OutboxRevisionSchema.parse({ replacesItemId: ITEM, expectedRevision: 3, body: 'Updated' }),
    { replacesItemId: ITEM, expectedRevision: 3, body: 'Updated', itemId: ITEM })
  assert.deepEqual(
    OutboxRevisionSchema.parse({ itemId: ITEM, replacesItemId: ITEM, expectedRevision: 3, body: 'Updated' }),
    { itemId: ITEM, replacesItemId: ITEM, expectedRevision: 3, body: 'Updated' },
  )
  assert.equal(OutboxRevisionSchema.safeParse({ body: 'Missing id' }).success, false)
  assert.equal(OutboxRevisionSchema.safeParse({ replacesItemId: ITEM, body: 'Missing revision' }).success, false)
  assert.equal(
    OutboxRevisionSchema.safeParse({ itemId: ITEM, replacesItemId: OTHER_ITEM, expectedRevision: 3, body: 'Mismatch' }).success,
    false,
  )
})
