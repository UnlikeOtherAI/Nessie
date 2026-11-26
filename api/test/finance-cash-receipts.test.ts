import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import {
  FinanceCashPageSchema, FinanceCashReceiptDetailSchema, FinanceCashResultSchema, type FinanceCashCommand,
} from '@nessie/schemas/finance-cash'
import { registerFinanceCashRoutes } from '../src/routes/finance-cash.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { admitLocalFinanceHuman } from './finance-authority.fixture.js'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC', 'base64')
const base = '/api/finance/cash'

test('selected-team receipts preserve original bytes, post exactly once, and compensate a void', {
  skip: !financeNamespaceDbAvailable,
}, async () => {
  const db = new PrismaClient()
  const owner = await db.user.create({ data: { superAdmin: true } })
  const viewer = await db.user.create({ data: {} })
  const org = await db.organization.create({ data: {} })
  const project = await db.project.create({ data: { organizationId: org.id, name: 'Receipt verification' } })
  const team = await db.team.create({ data: { projectId: project.id } })
  const other = await db.team.create({ data: { projectId: project.id } })
  const app = Fastify()
  try {
    const admit = async (personId: string, teamId: string, writable: boolean) => {
      await db.teamMember.create({ data: { teamId, userId: personId } })
      for (const action of ['view', 'create', 'link'] as const) await createPolicyRule(db, {
        organizationId: org.id, scope: 'team', scopeId: teamId, action, resourceType: 'finance_cash',
        effect: action === 'view' || writable ? 'allow' : 'deny', createdBy: owner.id,
        bindings: [{ actorType: 'user', actorId: personId }],
      })
      return admitLocalFinanceHuman(db, AuthorizedActionContextSchema.parse({
        actor: { actorType: 'user', actorId: personId }, tenant: { organizationId: org.id, teamId },
        actionContext: { requestId: randomUUID() },
      }))
    }
    await db.organizationMember.createMany({ data: [owner, viewer].map(user => ({
      organizationId: org.id, userId: user.id, role: 'member',
    })) })
    const actor = await admit(owner.id, team.id, true)
    const otherActor = await admit(owner.id, other.id, true)
    const reader = await admit(viewer.id, team.id, false)
    let principal = actor
    registerFinanceCashRoutes(app, { prisma: db, requireActorContext: () => principal, requireUserActor: () => true,
      allowedCorsOrigins: new Set(['https://nessie.test']), config: { mode: 'local' },
      parseHeaderValue: (value: unknown) => typeof value === 'string' ? value : null, isJsonContentType: () => true,
    } as unknown as RouteDeps)
    const send = (command: FinanceCashCommand, key = randomUUID()) => app.inject({
      method: 'POST', path: base, headers: { origin: 'https://nessie.test', 'content-type': 'application/json' },
      payload: { key, command },
    })
    const saved = (response: Awaited<ReturnType<typeof send>>) => {
      assert.equal(response.statusCode, 200, response.body)
      return FinanceCashResultSchema.parse(response.json().data).resultId
    }
    const save = async (command: FinanceCashCommand) => saved(await send(command))
    const detail = async (receiptId: string) => {
      const response = await app.inject(base + '/receipts/' + receiptId)
      assert.equal(response.statusCode, 200, response.body)
      return FinanceCashReceiptDetailSchema.parse(response.json().data)
    }
    const accounts = async () =>
      FinanceCashPageSchema.parse((await app.inject(base + '?area=accounts')).json().data).rows
    const opening = { action: 'account', name: 'Wallet', date: '2024-01-01',
      opening: { currency: 'KWD', amount: '10.001' } } as const
    const upload = { action: 'receipt', label: 'Monitor cable', date: '2024-01-15', supplierId: null,
      receiptNumber: 'PO-13', money: { currency: 'KWD', amount: '2.137' },
      filename: 'cable.png', mime: 'image/png', original: png.toString('base64') } as const

    const accountId = await save(opening)
    const wrongAccount = await save({ ...opening, name: 'Pounds', opening: { currency: 'GBP', amount: '4' } })
    assert.equal((await send({ ...upload, money: { ...upload.money, amount: '2.1371' } })).statusCode, 400)
    assert.equal((await send({ ...upload, mime: 'application/pdf' })).statusCode, 400)
    const receiptId = await save(upload)
    assert.equal(await save(upload), receiptId, 'same file and facts are retriable under a fresh key')
    const duplicate = await send({ ...upload, label: 'Same file, different facts' })
    assert.equal(duplicate.statusCode, 409)
    assert.equal(duplicate.json().error.code, 'FINANCE_CASH_DUPLICATE_RECEIPT')

    const originalPath = base + '/receipts/' + receiptId + '/original'
    const original = await app.inject(originalPath)
    assert.equal(original.statusCode, 200)
    assert.equal(original.headers['content-type'], 'image/png')
    assert.equal(original.headers['cache-control'], 'private, no-store')
    assert.match(String(original.headers['content-disposition']), /attachment; .*cable\.png/)
    assert.deepEqual(original.rawPayload, png)
    const digest = createHash('sha256').update(png).digest('hex')
    const stored = await db.financeCashReceipt.findUniqueOrThrow({ where: { id: receiptId } })
    assert.equal(stored.originalSha256, digest)
    await assert.rejects(db.financeCashReceipt.update({ where: { id: receiptId }, data: { originalSha256: '0'.repeat(64) } }))

    principal = otherActor
    assert.equal((await app.inject(originalPath)).statusCode, 404)
    assert.equal((await app.inject(base + '/receipts/' + receiptId)).statusCode, 404)
    const otherAccount = await save(opening)
    const independent = await save(upload)
    assert.notEqual(independent, receiptId)

    principal = reader
    const pilotDenied = await app.inject(base + '/receipts/' + receiptId)
    assert.equal(pilotDenied.statusCode, 403)
    assert.equal(pilotDenied.json().error.code, 'FINANCE_NATIVE_PILOT_DENIED')
    await db.user.update({ where: { id: viewer.id }, data: { superAdmin: true } })
    assert.equal((await detail(receiptId)).write, false)
    assert.deepEqual((await app.inject(originalPath)).rawPayload, png)
    const post = { action: 'postReceipt', receiptId, accountId, expectedRevision: 2, date: '2024-01-16' } as const
    assert.equal((await send(post)).statusCode, 403)

    principal = actor
    const edit = { action: 'editReceipt', receiptId, expectedRevision: 1, label: 'Display cable',
      date: upload.date, supplierId: null, receiptNumber: 'PO-14', money: upload.money } as const
    assert.equal(await save(edit), receiptId)
    assert.equal((await send(edit)).statusCode, 409)
    assert.equal((await send({ ...post, accountId: otherAccount })).statusCode, 404)
    const wrongCurrency = await send({ ...post, accountId: wrongAccount })
    assert.equal(wrongCurrency.statusCode, 400)
    assert.equal(wrongCurrency.json().error.code, 'FINANCE_CASH_RECEIPT_CURRENCY')
    const postKey = randomUUID()
    const [first, retry] = await Promise.all([send(post, postKey), send(post, postKey)])
    assert.equal(saved(first), receiptId)
    assert.equal(saved(retry), receiptId)
    assert.equal((await send(post)).statusCode, 409)
    const posted = await detail(receiptId)
    assert.equal(posted.status, 'posted')
    assert.equal(posted.revision, 3)
    assert.equal(posted.label, 'Display cable')
    assert.equal(posted.movement?.date, post.date)
    assert.deepEqual(posted.history.map(change => change.kind), ['posted', 'edited', 'saved'])
    assert.equal(posted.history[1]?.kind === 'edited' && posted.history[1].previous.receiptNumber, 'PO-13')
    assert.equal((await accounts()).find(row => row.id === accountId)?.amount, '7.864')

    const voidReceipt = { action: 'voidReceipt', receiptId, expectedRevision: 3,
      date: '2024-01-17', reason: 'Recorded from the wrong account' } as const
    await save({ action: 'import', accountId, lines: [{ externalId: 'match_1', date: post.date,
      description: 'Display cable', amount: '-2.137' }] })
    const lines = FinanceCashPageSchema.parse((await app.inject(base + '?area=reconciliation')).json().data)
    const lineId = lines.rows[0]!.id
    const entryId = posted.movement!.id
    await save({ action: 'match', lineId, entryId, expectedEntryId: null })
    const matched = await send(voidReceipt)
    assert.equal(matched.statusCode, 409)
    assert.equal(matched.json().error.code, 'FINANCE_CASH_MATCHED_RECEIPT')
    await save({ action: 'match', lineId, expectedEntryId: entryId, entryId: null })
    const voidKey = randomUUID()
    assert.equal(saved(await send(voidReceipt, voidKey)), receiptId)
    assert.equal(saved(await send(voidReceipt, voidKey)), receiptId)
    assert.equal((await send(voidReceipt)).statusCode, 409)
    const voided = await detail(receiptId)
    assert.equal(voided.status, 'voided')
    assert.equal(voided.movement?.id, entryId)
    assert.equal(voided.movement?.reversal?.date, voidReceipt.date)
    assert.equal(voided.history[0]?.kind === 'voided' && voided.history[0].reason, voidReceipt.reason)
    assert.equal((await accounts()).find(row => row.id === accountId)?.amount, '10.001')
    assert.deepEqual((await app.inject(originalPath)).rawPayload, png)
    const replacement = await save(upload)
    assert.notEqual(replacement, receiptId, 'a void leaves the original available for a corrected receipt')
    await save({ action: 'voidReceipt', receiptId: replacement, expectedRevision: 1, reason: 'Duplicate purchase' })
    const cancelledDraft = await detail(replacement)
    assert.equal(cancelledDraft.status, 'voided')
    assert.equal(cancelledDraft.movement, null)
    assert.equal((await accounts()).find(row => row.id === accountId)?.amount, '10.001')
  } finally {
    await app.close()
    const bookIds = (await db.financeCashBook.findMany({ where: { organizationId: org.id }, select: { id: true } })).map(book => book.id)
    const byBook = { bookId: { in: bookIds } }
    try {
      await db.financeCashStatementLine.deleteMany({ where: byBook })
      await db.financeCashEntry.deleteMany({ where: { ...byBook, reversesId: { not: null } } })
      await db.financeCashEntry.deleteMany({ where: byBook })
      await db.financeCashReceiptChange.deleteMany({ where: byBook })
      await db.financeCashReceipt.deleteMany({ where: byBook })
      await db.financeCashAccount.deleteMany({ where: byBook })
      await db.financeCashMutation.deleteMany({ where: byBook })
      await db.financeCashBook.deleteMany({ where: { id: { in: bookIds } } })
      await db.organization.delete({ where: { id: org.id } })
      await db.user.deleteMany({ where: { id: { in: [owner.id, viewer.id] } } })
    } finally { await db.$disconnect() }
  }
})
