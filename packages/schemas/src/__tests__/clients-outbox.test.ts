import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { ClientsOutboxInputSchema, OutboxEvidenceSchema, OutboxPreparedItemSchema,
  OutboxSendBackSchema } from '../clients-outbox.js'

test('Outbox references refuse executable and protocol-relative addresses', () => {
  const reference = { id: 'source', kind: 'link', title: 'Source' }
  for (const href of ['javascript:alert(1)', 'data:text/html,hello', '//other.test', '/\\other.test',
    '/\n/other.test']) {
    assert.equal(OutboxEvidenceSchema.safeParse({ ...reference, href }).success, false)
  }
  for (const href of ['https://example.test/page', '/knowledge-base/spaces/one?open=two']) {
    assert.equal(OutboxEvidenceSchema.safeParse({ ...reference, href }).success, true)
  }
})
test('preparation requires linked evidence and a nonempty note is structural in every language', () => {
  const item = { key: 'crown', endpointId: randomUUID(), recipient: { name: 'Sarah', address: 'sarah@example.test' },
    message: { subject: 'Ochutnávka', body: 'Ahoj, stavte se ochutnat.' }, reason: 'They asked for local beers.',
    findings: [{ text: 'Two guest taps', evidenceId: 'missing' }], evidence: [] }
  assert.equal(OutboxPreparedItemSchema.safeParse(item).success, false)
  assert.equal(OutboxPreparedItemSchema.safeParse({ ...item, findings: [] }).success, true)
  assert.equal(OutboxSendBackSchema.safeParse({ expectedRevision: 0, note: '  ' }).success, false)
  for (const note of ['Neuváděj cenu.', 'keep it shrt pls', 'Invítales a probarla.']) {
    assert.equal(OutboxSendBackSchema.safeParse({ expectedRevision: 0, note }).success, true)
  }
  assert.equal(ClientsOutboxInputSchema.safeParse({ action: 'send', itemId: randomUUID() }).success, false,
    'the preparing agent has no Send operation')
})
