import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { canAccessAttachment, isRelinkableAttachment } from '@nessie/dashboard'
import { createReceiptCategoryFixture, png, receiptPdf } from './finance-cash-receipt-category.fixture.js'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'

const skip = !financeNamespaceDbAvailable

test('an upload is admitted by the storage quota, stored once and recoverable', { skip }, async () => {
  const f = await createReceiptCategoryFixture()
  try {
    const organizationId = f.org.id
    const original = await receiptPdf('Quota receipt')
    const command = { action: 'receipt', label: 'Quota receipt', date: '2024-01-15', supplierId: null,
      money: { currency: 'GBP', amount: '12.50' }, filename: 'quota.pdf', mime: 'application/pdf',
      original: original.toString('base64') } as const
    const upload = (key: string, changes: Partial<{ label: string }> = {}) =>
      f.post('/api/finance/cash', { key, command: { ...command, ...changes } })
    const counts = async () => [await f.db.financeCashReceipt.count({ where: { book: { organizationId } } }),
      await f.db.attachment.count({ where: { organizationId } })]

    const budget = await f.db.budget.create({ data: { organizationId, scopeType: 'team', scopeId: f.team.id,
      storageLimitBytes: 16n } })
    const key = randomUUID()
    const refused = await upload(key)
    assert.equal(refused.statusCode, 413, refused.body)
    assert.equal(refused.json().error.code, 'FINANCE_CASH_STORAGE_QUOTA')
    assert.deepEqual(await counts(), [0, 0], 'a refused upload keeps nothing')

    await f.db.budget.update({ where: { id: budget.id }, data: { storageLimitBytes: 1_000_000n } })
    const accepted = await upload(key)
    assert.equal(accepted.statusCode, 200, accepted.body)
    const receiptId = accepted.json().data.resultId as string
    assert.equal((await upload(key)).json().data.resultId, receiptId, 'the retry key answers again')
    assert.equal((await upload(randomUUID())).json().data.resultId, receiptId, 'the same file is the same receipt')
    const amended = await upload(randomUUID(), { label: 'Same file, other words' })
    assert.equal(amended.statusCode, 409)
    assert.equal(amended.json().error.details.receiptId, receiptId)
    assert.deepEqual(await counts(), [1, 1])
    await f.db.budget.update({ where: { id: budget.id }, data: { storageLimitBytes: 16n } })
    assert.equal((await upload(randomUUID())).statusCode, 200, 'a kept receipt needs no new storage')

    const saved = await f.db.financeCashReceipt.findUniqueOrThrow({ where: { id: receiptId },
      include: { attachment: true } })
    assert.equal(saved.original, null)
    assert.equal(saved.originalSha256, createHash('sha256').update(original).digest('hex'))
    const attachment = saved.attachment!
    assert.deepEqual([attachment.uploaderId, attachment.filename, attachment.mime, Number(attachment.sizeBytes)],
      [null, 'quota.pdf', 'application/pdf', original.length])
    assert.deepEqual(await f.stored(receiptId), original)
    const usage = await f.db.storageUsageEvent.findMany({ where: { attachmentId: attachment.id } })
    assert.deepEqual(usage.map(event => [event.teamId, Number(event.deltaBytes)]), [[f.team.id, original.length]])
    const reader = { organizationId, teamId: f.team.id, userId: f.actors.writer.actor.actorId,
      isOrganizationAdmin: true }
    assert.equal(await canAccessAttachment(f.db, attachment, reader), false, 'only Finance serves the original')
    assert.equal(await isRelinkableAttachment(f.db, attachment), false)
  } finally { await f.close() }
})

test('identical uploads in flight together keep one receipt and one stored file', { skip }, async () => {
  const f = await createReceiptCategoryFixture()
  try {
    const [first, second] = await Promise.all([f.upload('Taxi'), f.upload('Taxi')])
    assert.equal(first, second)
    assert.equal(await f.db.attachment.count({ where: { organizationId: f.org.id } }), 1)
  } finally { await f.close() }
})

test('a receipt saved before FileService keeps its own bytes and reads the same way', { skip }, async () => {
  const f = await createReceiptCategoryFixture()
  try {
    await f.label({ action: 'create', group: 'category', kind: 'expense', name: 'Travel' })
    const current = await f.upload('New receipt', await receiptPdf('New'), 'application/pdf')
    const { bookId } = await f.db.financeCashReceipt.findUniqueOrThrow({ where: { id: current } })
    // The earlier writer: bytes in the row, with the hash filled by the database.
    const legacy = await f.db.financeCashReceipt.create({ data: { bookId, label: 'Earlier receipt',
      issuedOn: new Date('2024-01-02T00:00:00Z'), currency: 'GBP', amount: '3.00', filename: 'earlier.png',
      mime: 'image/png', original: Uint8Array.from(png), changes: { create: { kind: 'saved', revision: 1 } } } })
    assert.deepEqual(await f.stored(legacy.id), png)
    f.stub.reads({ readable: true, categoryIndex: 0, reason: 'A fare.', supplier: null, date: null,
      total: null, currency: null })
    assert.equal((await f.suggest(legacy.id)).suggestion?.state, 'suggested')
    assert.ok(f.stub.requests[0]!.includes(png.toString('base64')))
    await assert.rejects(f.db.financeCashReceipt.update({ where: { id: legacy.id }, data: { original: null } }),
      /finance_cash_receipts_original_custody_check/)
  } finally { await f.close() }
})
