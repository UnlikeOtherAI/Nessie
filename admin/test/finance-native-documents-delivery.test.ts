import assert from 'node:assert/strict'
import test from 'node:test'
import type { FinanceMailStatus } from '@nessie/schemas/finance-native-legal'
import { createFinanceMailGateway } from '../src/facades/finance-native-delivery/api'
import { financeMailAction, reviewFinanceMail } from '../src/facades/finance-native-delivery/model'

const senderId = '7b814252-d7a9-4b07-92cf-656796355d2b'
const selection = { ledgerId: 'dfa20118-7844-4ab3-aea7-4fbd12f01d47', documentKind: 'credit' as const,
  documentId: '99ebfd16-2392-4190-aea9-4db4928253cc', artifactId: '0c2b05ca-ce75-4ced-bb3e-f31e62504f55' }
const sha256 = '9'.repeat(64)
const data = {
  ledgerId: selection.ledgerId, documentId: selection.documentId, artifactId: selection.artifactId,
  recipient: 'customer@example.test', number: 'CN/123', filename: 'CN-123.pdf', blocked: null,
  senders: [{ id: senderId, address: 'billing@example.test' }], attempt: null,
} satisfies FinanceMailStatus

test('a person explicitly chooses an eligible team sender and reviews the saved recipient and exact PDF', () => {
  assert.equal(reviewFinanceMail(data, sha256, '', 'PDF attached.'), null)
  assert.equal(reviewFinanceMail({ ...data, senders: [] }, sha256, senderId, 'PDF attached.'), null)
  assert.equal(reviewFinanceMail({ ...data, recipient: null }, sha256, senderId, 'PDF attached.'), null)
  const review = reviewFinanceMail(data, sha256, senderId, 'PDF attached.')
  assert.deepEqual(review, { senderId, sender: 'billing@example.test', recipient: 'customer@example.test',
    subject: 'CN/123', body: 'PDF attached.', pdfSha256: sha256 })
  assert.equal(financeMailAction(data, review), 'review')
})

test('a retry preserves the original message and sender, while unknown and accepted actions only reconcile', () => {
  const attempt = { from: data.senders[0]!.address, to: data.recipient, senderId, subject: data.number,
    body: 'Original message.', observedAt: null, canRetry: true, state: 'ready' as const }
  const status = { ...data, attempt }
  const retry = reviewFinanceMail(status, sha256, '', 'New message.')
  assert.equal(retry?.body, attempt.body)
  assert.equal(financeMailAction(status, retry), 'retry')
  assert.equal(reviewFinanceMail({ ...status, attempt: { ...attempt, canRetry: false } }, sha256, '', ''), null)
  assert.equal(reviewFinanceMail({ ...status, recipient: 'changed@example.test' }, sha256, '', ''), null)
  for (const state of ['sending', 'unknown', 'accepted', 'recorded'] as const) {
    const existing = { ...data, attempt: { ...attempt, state, canRetry: false } }
    assert.equal(reviewFinanceMail(existing, sha256, senderId, ''), null)
    assert.equal(financeMailAction(existing, null), { sending: 'check', unknown: 'check', accepted: 'record', recorded: null }[state])
  }
})

test('status responses with another identity are ignored and malformed send input never reaches the API', async () => {
  const seen: string[] = []
  const api = {
    get: async <T>(url: string) => { seen.push(url); return { ...data, artifactId: senderId } as T },
    post: async <T>(url: string) => { seen.push(url); return data as T },
  }
  const gateway = createFinanceMailGateway(api, selection)
  await assert.rejects(gateway.read(), /selection retired/)
  const review = reviewFinanceMail(data, sha256, senderId, 'PDF attached.')!
  await assert.rejects(gateway.send({ ...review, pdfSha256: 'attacker-controlled' }))
  assert.equal(seen.length, 1)
  await gateway.record()
  assert.match(seen[1]!, /\/email\/record\?/)
})
