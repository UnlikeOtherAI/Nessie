import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'
import { canAccessAttachment, isRelinkableAttachment } from '@nessie/dashboard'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { createReceiptCategoryFixture, png, receiptPdf } from './finance-cash-receipt-category.fixture.js'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'

const skip = !financeNamespaceDbAvailable
type Fixture = Awaited<ReturnType<typeof createReceiptCategoryFixture>>

const receiptCounts = ({ db, org }: Fixture) => Promise.all([
  db.financeCashReceipt.count({ where: { book: { organizationId: org.id } } }),
  db.financeCashReceiptChange.count({ where: { receipt: { book: { organizationId: org.id } } } }),
  db.financeCashMutation.count({ where: { book: { organizationId: org.id } } }),
  db.attachment.count({ where: { organizationId: org.id } }),
  db.storageUsageEvent.count({ where: { organizationId: org.id } }),
])

test('a receipt commit can take more than five seconds and the same key replays', { skip }, async t => {
  const f = await createReceiptCategoryFixture()
  try {
    const store = f.files.store.bind(f.files)
    let storageError: unknown
    const writer = t.mock.method(f.files, 'store', async input => {
      const onStored = input.onStored!
      try {
        return await store({ ...input, onStored: async (tx, attachment, written) => {
          await tx.$executeRaw`SELECT pg_sleep(5.2)`
          await onStored(tx, attachment, written)
        } })
      } catch (error) { storageError = error; throw error }
    })
    const original = await receiptPdf('Slow receipt commit')
    const key = randomUUID()
    const command = { action: 'receipt', label: 'Slow receipt commit', date: '2024-01-15', supplierId: null,
      money: { currency: 'GBP', amount: '12.50' }, filename: 'slow.pdf', mime: 'application/pdf',
      original: original.toString('base64') }
    const upload = () => f.post('/api/v1/finance/cash', { key, command })
    const response = await upload()
    const errorCode = storageError instanceof Error && 'code' in storageError ? storageError.code : undefined
    assert.equal(response.statusCode, 200, `${response.body} (${errorCode ?? 'no Prisma error'})`)
    const receiptId = response.json().data.resultId as string
    const replay = await upload()
    assert.equal(replay.statusCode, 200, replay.body)
    assert.equal(replay.json().data.resultId, receiptId)
    assert.equal(writer.mock.callCount(), 1)
    assert.deepEqual(await receiptCounts(f), [1, 1, 1, 1, 1])
    assert.deepEqual(await f.stored(receiptId), original)
    const saved = await f.db.financeCashReceipt.findUniqueOrThrow({ where: { id: receiptId },
      include: { changes: true } })
    const actorId = f.actors.writer.actor.actorId
    assert.deepEqual(saved.changes.map(change => [change.kind, change.actorId]), [['saved', actorId]])
    const mutation = await f.db.financeCashMutation.findUniqueOrThrow({
      where: { bookId_key: { bookId: saved.bookId, key } },
    })
    assert.deepEqual([mutation.resultId, mutation.actorId], [receiptId, actorId])
  } finally { await f.close() }
})

test('an upload is admitted by the storage quota, stored once and recoverable', { skip }, async t => {
  const f = await createReceiptCategoryFixture()
  try {
    const organizationId = f.org.id
    const original = await receiptPdf('Quota receipt')
    const command = { action: 'receipt', label: 'Quota receipt', date: '2024-01-15', supplierId: null,
      money: { currency: 'GBP', amount: '12.50' }, filename: 'quota.pdf', mime: 'application/pdf',
      original: original.toString('base64') } as const
    const upload = (key: string, changes: Partial<{ label: string }> = {}) =>
      f.post('/api/v1/finance/cash', { key, command: { ...command, ...changes } })
    const counts = async () => [await f.db.financeCashReceipt.count({ where: { book: { organizationId } } }),
      await f.db.attachment.count({ where: { organizationId } })]

    const budget = await f.db.budget.create({ data: { organizationId, scopeType: 'team', scopeId: f.team.id,
      storageLimitBytes: 1_000_000n } })
    const putStream = f.storage.putStream.bind(f.storage)
    let staged: string | undefined
    t.mock.method(f.storage, 'putStream', async (storageKey, stream, options) => {
      const written = await putStream(storageKey, stream, options)
      if (!staged) {
        staged = storageKey
        await f.db.budget.update({ where: { id: budget.id }, data: { storageLimitBytes: 16n } })
      }
      return written
    })
    const key = randomUUID()
    const refused = await upload(key)
    assert.equal(refused.statusCode, 507, refused.body)
    assert.equal(refused.json().error.code, 'STORAGE_QUOTA_EXCEEDED')
    assert.deepEqual(await receiptCounts(f), [0, 0, 0, 0, 0], 'a refused upload keeps nothing')
    assert.ok(staged)
    assert.equal(await f.storage.get(staged), null)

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
      include: { originalAttachment: true } })
    assert.equal(saved.original, null)
    assert.equal(saved.originalSha256, createHash('sha256').update(original).digest('hex'))
    const attachment = saved.originalAttachment!
    assert.deepEqual([attachment.uploaderId, attachment.filename, attachment.mime, Number(attachment.sizeBytes)],
      [null, 'quota.pdf', 'application/pdf', original.length])
    assert.deepEqual(await f.stored(receiptId), original)
    const usage = await f.db.storageUsageEvent.findMany({ where: { attachmentId: attachment.id } })
    assert.deepEqual(usage.map(event => [event.teamId, Number(event.deltaBytes)]), [[f.team.id, original.length]])
    const reader = { organizationId, teamId: f.team.id, userId: f.actors.writer.actor.actorId,
      isOrganizationAdmin: true }
    assert.equal(await canAccessAttachment(f.db, attachment, reader), false, 'only Finance serves the original')
    assert.equal(await isRelinkableAttachment(f.db, attachment), false)
    await assert.rejects(f.files.delete(attachment.id, organizationId, {
      organizationId, actorType: 'user', actorId: reader.userId,
    }), { code: 'P2003' })
    assert.deepEqual(await f.stored(receiptId), original)
  } finally { await f.close() }
})

test('a receipt grant withdrawn after the bytes are staged leaves no upload', { skip }, async t => {
  const f = await createReceiptCategoryFixture()
  try {
    const putStream = f.storage.putStream.bind(f.storage)
    let staged: string | undefined
    t.mock.method(f.storage, 'putStream', async (storageKey, stream, options) => {
      const written = await putStream(storageKey, stream, options)
      staged = storageKey
      const actorId = f.actors.writer.actor.actorId
      await createPolicyRule(f.db, { organizationId: f.org.id, scope: 'team', scopeId: f.team.id,
        action: 'edit', resourceType: 'finance_cash', effect: 'deny', createdBy: actorId,
        bindings: [{ actorType: 'user', actorId }] })
      return written
    })
    const response = await f.send({ action: 'receipt', label: 'Withdrawn receipt grant', date: '2024-01-15',
      supplierId: null, money: { currency: 'GBP', amount: '12.50' }, filename: 'withdrawn.pdf',
      mime: 'application/pdf', original: (await receiptPdf()).toString('base64') })
    assert.equal(response.statusCode, 403, response.body)
    assert.equal(response.json().error.code, 'FINANCE_NATIVE_POLICY_DENIED')
    assert.deepEqual(await receiptCounts(f), [0, 0, 0, 0, 0])
    assert.ok(staged)
    assert.equal(await f.storage.get(staged), null)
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
      /Receipt original is immutable/)
  } finally { await f.close() }
})

test('the published FileService receipt keeps its original without a separate stored digest', { skip }, async () => {
  const f = await createReceiptCategoryFixture()
  try {
    const original = await receiptPdf('Earlier FileService original')
    const organizationId = f.org.id
    const teamId = f.team.id
    const actorId = f.actors.writer.actor.actorId
    const book = await f.db.financeCashBook.create({ data: { organizationId, teamId } })
    const { attachment } = await f.files.store({ organizationId, uploaderId: null, scope: { teamId },
      attribution: { organizationId, teamId, actorId, actorType: 'user' },
      filename: 'original.pdf', mime: 'application/octet-stream', body: Readable.from([original]) })
    const digest = createHash('sha256').update(original).digest('hex')
    const receipt = await f.db.financeCashReceipt.create({ data: { bookId: book.id, label: 'Earlier FileService',
      issuedOn: new Date('2024-01-02T00:00:00Z'), currency: 'GBP', amount: '3.00', filename: 'original.pdf',
      mime: 'application/pdf', originalAttachmentId: attachment.id, originalSha256: digest,
      changes: { create: { kind: 'saved', revision: 1, actorId } } } })
    assert.equal(receipt.storedSha256, null)
    assert.deepEqual(await f.stored(receipt.id), original)
    assert.equal(await canAccessAttachment(f.db, attachment, { organizationId, teamId, userId: actorId }), false)
    assert.equal(await isRelinkableAttachment(f.db, attachment), false)
    await assert.rejects(f.db.financeCashReceipt.update({ where: { id: receipt.id }, data: {
      storedSha256: 'sha256:' + digest,
    } }), /Receipt original is immutable/)
  } finally { await f.close() }
})
