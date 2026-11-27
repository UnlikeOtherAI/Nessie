import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import {
  FINANCE_CASH_POLICY_ACTIONS, FinanceCashPageSchema, FinanceCashReceiptDetailSchema, FinanceCashReceiptMatchPageSchema,
  FinanceCashResultSchema, type FinanceCashCommand,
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
  // The reader joins the pilot after the first denied read. Their cash policy stays view-only.
  const viewer = await db.user.create({ data: {} })
  const capturer = await db.user.create({ data: { superAdmin: true } })
  const poster = await db.user.create({ data: { superAdmin: true, displayName: 'Receipt reviewer' } })
  const voider = await db.user.create({ data: { superAdmin: true } })
  const org = await db.organization.create({ data: {} })
  const project = await db.project.create({ data: { organizationId: org.id, name: 'Receipt verification' } })
  const team = await db.team.create({ data: { projectId: project.id } })
  const other = await db.team.create({ data: { projectId: project.id } })
  const app = Fastify()
  try {
    const admit = async (personId: string, teamId: string, allowed: ReadonlyArray<typeof FINANCE_CASH_POLICY_ACTIONS[number]>) => {
      await db.teamMember.create({ data: { teamId, userId: personId } })
      for (const action of FINANCE_CASH_POLICY_ACTIONS) await createPolicyRule(db, {
        organizationId: org.id, scope: 'team', scopeId: teamId, action, resourceType: 'finance_cash',
        effect: allowed.includes(action) ? 'allow' : 'deny', createdBy: owner.id,
        bindings: [{ actorType: 'user', actorId: personId }],
      })
      return admitLocalFinanceHuman(db, AuthorizedActionContextSchema.parse({
        actor: { actorType: 'user', actorId: personId }, tenant: { organizationId: org.id, teamId },
        actionContext: { requestId: randomUUID() },
      }))
    }
    await db.organizationMember.createMany({ data: [owner, viewer, capturer, poster, voider].map(user => ({
      organizationId: org.id, userId: user.id, role: 'member',
    })) })
    const actor = await admit(owner.id, team.id, FINANCE_CASH_POLICY_ACTIONS)
    const otherActor = await admit(owner.id, other.id, FINANCE_CASH_POLICY_ACTIONS)
    const reader = await admit(viewer.id, team.id, ['view'])
    const captureActor = await admit(capturer.id, team.id, ['view', 'edit'])
    const postActor = await admit(poster.id, team.id, ['view', 'create'])
    const voidActor = await admit(voider.id, team.id, ['view', 'revoke'])
    let principal = actor
    registerFinanceCashRoutes(app, { prisma: db, requireActorContext: () => principal, requireUserActor: () => true,
      allowedCorsOrigins: new Set(['https://nessie.test']), config: { mode: 'local' },
      parseHeaderValue: (value: unknown) => typeof value === 'string' ? value : null, isJsonContentType: () => true,
      personDisplays: createLivePersonDisplayResolver(),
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
      const response = await app.inject({ url: base + '/receipts/' + receiptId,
        headers: { 'x-nessie-finance-receipt-detail': '2' } })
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
    principal = captureActor
    assert.equal((await app.inject(base + '?area=receipts')).json().data.write, true)
    assert.equal((await app.inject(base + '?area=accounts')).json().data.write, false)
    assert.equal((await send({ ...upload, money: { ...upload.money, amount: '2.1371' } })).statusCode, 400)
    assert.equal((await send({ ...upload, mime: 'application/pdf' })).statusCode, 400)
    const receiptId = await save(upload)
    assert.equal(await save(upload), receiptId, 'same file and facts are retriable under a fresh key')
    const duplicate = await send({ ...upload, label: 'Same file, different facts' })
    assert.equal(duplicate.statusCode, 409)
    assert.equal(duplicate.json().error.code, 'FINANCE_CASH_DUPLICATE_RECEIPT')
    assert.deepEqual(duplicate.json().error.details, { organizationId: org.id, teamId: team.id, receiptId })
    principal = actor
    const otherPersonDuplicate = await send(upload)
    assert.equal(otherPersonDuplicate.statusCode, 409)
    assert.equal(otherPersonDuplicate.json().error.code, 'FINANCE_CASH_DUPLICATE_RECEIPT')
    assert.equal(otherPersonDuplicate.json().error.details, undefined)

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

    principal = captureActor
    const captured = await detail(receiptId)
    assert.deepEqual([captured.write, captured.post, captured.void, captured.link], [true, false, false, false])
    assert.equal((await send(post)).statusCode, 403)
    assert.equal((await send({ action: 'voidReceipt', receiptId, expectedRevision: 1, reason: 'Correction' })).statusCode, 403)
    const edit = { action: 'editReceipt', receiptId, expectedRevision: 1, label: 'Display cable',
      date: upload.date, supplierId: null, receiptNumber: 'PO-14', money: upload.money } as const
    assert.equal(await save(edit), receiptId)
    assert.equal((await send(edit)).statusCode, 409)
    principal = postActor
    const readyToPost = await detail(receiptId)
    assert.deepEqual([readyToPost.write, readyToPost.post, readyToPost.void, readyToPost.link], [false, true, false, false])
    assert.equal((await send({ ...edit, expectedRevision: 2 })).statusCode, 403)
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
    assert.deepEqual(posted.history.map(change => change.actorId), [poster.id, capturer.id, capturer.id])
    assert.equal(posted.history[0]?.actorName, 'Receipt reviewer')
    assert.equal(posted.history[1]?.kind === 'edited' && posted.history[1].previous.receiptNumber, 'PO-13')
    assert.equal((await accounts()).find(row => row.id === accountId)?.amount, '7.864')

    const voidReceipt = { action: 'voidReceipt', receiptId, expectedRevision: 3,
      date: '2024-01-17', reason: 'Recorded from the wrong account' } as const
    assert.equal((await send(voidReceipt)).statusCode, 403)
    principal = actor
    await save({ action: 'import', accountId, lines: [{ externalId: 'match_1', date: post.date,
      description: 'Display cable', amount: '-2.137' }] })
    const lines = FinanceCashPageSchema.parse((await app.inject(base + '?area=reconciliation')).json().data)
    const lineId = lines.rows[0]!.id
    const entryId = posted.movement!.id
    await save({ action: 'match', lineId, entryId, expectedEntryId: null })
    principal = voidActor
    const readyToVoid = await detail(receiptId)
    assert.deepEqual([readyToVoid.write, readyToVoid.post, readyToVoid.void, readyToVoid.link], [false, false, true, false])
    const matched = await send(voidReceipt)
    assert.equal(matched.statusCode, 409)
    assert.equal(matched.json().error.code, 'FINANCE_CASH_MATCHED_RECEIPT')
    principal = actor
    await save({ action: 'match', lineId, expectedEntryId: entryId, entryId: null })
    principal = voidActor
    const voidKey = randomUUID()
    assert.equal(saved(await send(voidReceipt, voidKey)), receiptId)
    assert.equal(saved(await send(voidReceipt, voidKey)), receiptId)
    assert.equal((await send(voidReceipt)).statusCode, 409)
    const voided = await detail(receiptId)
    assert.equal(voided.status, 'voided')
    assert.equal(voided.movement?.id, entryId)
    assert.equal(voided.movement?.reversal?.date, voidReceipt.date)
    assert.equal(voided.history[0]?.kind === 'voided' && voided.history[0].reason, voidReceipt.reason)
    assert.equal(voided.history[0]?.actorId, voider.id)
    assert.equal((await accounts()).find(row => row.id === accountId)?.amount, '10.001')
    assert.deepEqual((await app.inject(originalPath)).rawPayload, png)
    principal = actor
    const replacement = await save(upload)
    assert.notEqual(replacement, receiptId, 'a void leaves the original available for a corrected receipt')
    const expense = { action: 'entry', accountId, description: 'Expense already recorded',
      date: '2024-02-01', amount: '-2.137', supplierId: null, receiptId: null } as const
    const cardId = await save({ ...opening, name: 'Card' })
    const existing = await save({ ...expense, accountId: cardId })
    const source = { accountId: cardId, endDate: '2024-02-29', closingAmount: '7.864', filename: 'card.csv',
      original: Buffer.from('date,reference,description,amount\r\n2024-02-01,card-1,Expense already recorded,-2.137\r\n').toString('base64') }
    const statementId = await save({ action: 'statementImport', source })
    const statementRows = FinanceCashPageSchema.parse((await app.inject(base + '?area=reconciliation&statementId=' + statementId)).json().data)
    const statementLineId = statementRows.rows[0]!.id
    await save({ action: 'match', lineId: statementLineId, entryId: existing, expectedEntryId: null })
    const second = await save({ ...expense, description: 'Another payment', date: '2024-02-04' })
    const wrongAmount = await save({ ...expense, amount: '-2.136' })
    const wrongCurrencyId = await save({ ...expense, accountId: wrongAccount, amount: '-2.13' })
    const transferred = await save({ action: 'transfer', accountId, destinationId: await save({ ...opening, name: 'Reserve' }),
      description: 'Transfer', date: expense.date, amount: '2.137' })
    const reversed = await save({ ...expense, description: 'Mistaken expense' })
    const reversal = await save({ action: 'reverseEntry', entryId: reversed, date: expense.date, description: 'Correction' })
    principal = otherActor
    const otherExpense = await save({ ...expense, accountId: otherAccount })
    principal = actor
    const matches = async (source: 'receipt' | 'entry', id: string) => {
      const response = await app.inject(base + '/receipt-matches/' + source + '/' + id)
      assert.equal(response.statusCode, 200, response.body)
      return FinanceCashReceiptMatchPageSchema.parse(response.json().data).candidates.map(candidate => candidate.id)
    }
    assert.deepEqual(await matches('receipt', replacement), [second, existing])
    assert.deepEqual(await matches('entry', existing), [replacement])
    assert.deepEqual(await matches('entry', otherExpense), [])
    const attach = { action: 'matchReceipt', receiptId: replacement, entryId: existing, expectedRevision: 1 } as const
    for (const rejectedId of [wrongAmount, wrongCurrencyId, transferred, reversed, reversal, otherExpense, entryId]) {
      assert.equal((await send({ ...attach, entryId: rejectedId })).statusCode, 409)
    }
    principal = reader
    assert.equal((await app.inject(base + '/receipt-matches/entry/' + existing)).statusCode, 403)
    assert.equal((await send(attach)).statusCode, 403)
    principal = actor
    const competingReceipt = await save({ ...upload, label: 'Second receipt', filename: 'duplicate-evidence.png',
      original: Buffer.concat([png, Buffer.from([1])]).toString('base64') })
    const walletBalance = (await accounts()).find(row => row.id === accountId)?.amount
    const attachKey = randomUUID()
    const linked = await Promise.all([send(attach, attachKey), send(attach, attachKey)])
    assert.deepEqual(linked.map(saved), [replacement, replacement])
    assert.equal((await send({ ...attach, entryId: second })).statusCode, 409)
    assert.deepEqual(await matches('receipt', replacement), [])
    assert.equal((await send({ ...attach, receiptId: competingReceipt })).statusCode, 409)
    await save({ action: 'voidReceipt', receiptId: competingReceipt, expectedRevision: 1, reason: 'Separate evidence' })
    const linkedReceipt = await detail(replacement)
    assert.equal(linkedReceipt.movement?.existing, true)
    assert.equal(linkedReceipt.movement?.id, existing)
    const voidExisting = { action: 'voidReceipt', receiptId: replacement, expectedRevision: 2,
      date: expense.date, reason: 'Wrong receipt' } as const
    assert.equal((await send(voidExisting)).statusCode, 409)
    const detach = { action: 'detachReceipt', receiptId: replacement, entryId: existing,
      expectedRevision: 2, reason: 'Link to the other payment' } as const
    assert.equal((await send({ ...detach, entryId: second })).statusCode, 409)
    await save({ action: 'statementClose', statementId, expectedRevision: 1 })
    assert.equal((await detail(replacement)).movement?.locked, true)
    const lockedDetach = await send(detach)
    assert.equal(lockedDetach.statusCode, 409)
    assert.equal(lockedDetach.json().error.code, 'FINANCE_CASH_CLOSED_PERIOD')
    await save({ action: 'statementReopen', statementId, expectedRevision: 2, reason: 'Correct receipt evidence' })
    await save(detach)
    const retainedLine = await db.financeCashStatementLine.findUniqueOrThrow({ where: { id: statementLineId } })
    assert.equal(retainedLine.entryId, existing)
    assert.equal((await accounts()).find(row => row.id === cardId)?.amount, '7.864')
    await save({ action: 'statementClose', statementId, expectedRevision: 3 })
    assert.deepEqual(await matches('entry', existing), [])
    assert.equal((await send({ ...attach, expectedRevision: 3 })).statusCode, 409)
    assert.equal((await detail(replacement)).status, 'unposted')
    await save({ ...attach, entryId: second, expectedRevision: 3 })
    const corrected = await detail(replacement)
    assert.deepEqual(corrected.history.map(change => change.kind), ['matched', 'detached', 'matched', 'saved'])
    assert.equal(corrected.history[1]?.kind === 'detached' && corrected.history[1].movement.id, existing)
    assert.equal(corrected.history[1]?.kind === 'detached' && corrected.history[1].reason, detach.reason)
    assert.equal((await accounts()).find(row => row.id === accountId)?.amount, walletBalance)
    assert.deepEqual((await app.inject(base + '/receipts/' + replacement + '/original')).rawPayload, png)
    assert.equal((await db.financeCashEntry.findUniqueOrThrow({ where: { id: existing } })).receiptId, null)
    await save({ ...detach, entryId: second, expectedRevision: 4 })
    await save({ action: 'voidReceipt', receiptId: replacement, expectedRevision: 5, reason: 'Duplicate purchase' })
    const cancelledDraft = await detail(replacement)
    assert.equal(cancelledDraft.status, 'voided')
    assert.equal(cancelledDraft.movement, null)
    const supplierId = await save({ action: 'supplier', name: 'Original supplier', reference: '' })
    const anotherSupplier = await save({ action: 'supplier', name: 'Different supplier', reference: '' })
    const disputed = await save({ ...upload, supplierId })
    const conflicting = await save({ ...expense, supplierId: anotherSupplier })
    assert.ok(!(await matches('receipt', disputed)).includes(conflicting))
    assert.equal((await send({ ...attach, receiptId: disputed, entryId: conflicting })).statusCode, 409)
    const evidenceLines = [{ description: 'Cable', quantity: '1', unitPrice: '1.900', treatment: 'standard', rate: '10' }] as const
    const editLines = {
      action: 'setReceiptLines', receiptId: disputed, expectedRevision: 1, lines: [...evidenceLines],
    } satisfies FinanceCashCommand
    await save(editLines)
    assert.equal((await detail(disputed)).lines?.total, '2.090')
    assert.deepEqual(await matches('receipt', disputed), [])
    const postWithUnbalancedLines = await send({ ...post, receiptId: disputed, expectedRevision: 2 })
    assert.equal(postWithUnbalancedLines.json().error.code, 'FINANCE_CASH_RECEIPT_LINE_TOTAL')
    assert.equal((await send({ ...attach, receiptId: disputed, entryId: second, expectedRevision: 2 })).statusCode, 409)
    await save({ ...editLines, expectedRevision: 2, lines: [{ ...evidenceLines[0], unitPrice: '1.943' }] })
    const checked = await detail(disputed)
    assert.equal(checked.lines?.total, '2.137')
    assert.equal(checked.lines?.rows[0]?.netAmount, '1.943')
    assert.equal(checked.history[0]?.kind === 'lines' && checked.history[0].previous.total, '2.090')
    assert.deepEqual(await matches('receipt', disputed), [second])
    await save({ ...attach, receiptId: disputed, entryId: second, expectedRevision: 3 })
    assert.equal((await send({ ...editLines, expectedRevision: 4 })).statusCode, 409)
    assert.deepEqual((await app.inject(base + '/receipts/' + disputed + '/original')).rawPayload, png)
  } finally {
    await app.close()
    const books = await db.financeCashBook.findMany({ where: { organizationId: org.id }, select: { id: true } })
    const bookIds = books.map(book => book.id)
    const byBook = { bookId: { in: bookIds } }
    try {
      await db.financeCashStatementLine.deleteMany({ where: byBook })
      const statements = await db.financeCashStatement.findMany({ where: byBook, select: { id: true } })
      await db.financeCashStatementEvent.deleteMany({
        where: { statementId: { in: statements.map(statement => statement.id) } },
      })
      await db.financeCashStatement.deleteMany({ where: byBook })
      await db.financeCashEntry.deleteMany({ where: { ...byBook, reversesId: { not: null } } })
      await db.financeCashEntry.deleteMany({ where: byBook })
      await db.financeCashReceiptChange.deleteMany({ where: byBook })
      await db.financeCashReceipt.deleteMany({ where: byBook })
      await db.financeCashSupplier.deleteMany({ where: byBook })
      await db.financeCashAccount.deleteMany({ where: byBook })
      await db.financeCashMutation.deleteMany({ where: byBook })
      await db.financeCashBook.deleteMany({ where: { id: { in: bookIds } } })
      await db.organization.delete({ where: { id: org.id } })
      await db.user.deleteMany({ where: { id: { in: [owner.id, viewer.id, capturer.id, poster.id, voider.id] } } })
    } finally { await db.$disconnect() }
  }
})
