import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { cashBusinessDate, FinanceCashQuerySchema, type FinanceCashCommand, type FinanceCashArea } from '@nessie/schemas/finance-cash'
import { inspectBankSource } from '../src/services/finance-cash/bank-import.js'
import { saveFinanceCash, readFinanceCash } from '../src/services/finance-cash/service.js'
import { readCashReceiptOriginal } from '../src/services/finance-cash/receipts.js'
import { readBankStatementOriginal } from '../src/services/finance-cash/statement-read.js'
import { createReceiptFiles } from './finance-cash-files.fixture.js'
import { dayString, cashDate, nextCashDate } from '../src/services/finance-cash/values.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { backendPid, fenceGate, fenceTransactionBoundary, waitForFenceBlocker, waitForFenceEntry }
  from './finance-native-commit-fence.fixture.js'
import { admitLocalFinanceHuman } from './finance-authority.fixture.js'

test('monthly and yearly entries return to their original day after a short month', () => {
  const start = cashDate('2024-01-31')
  const february = nextCashDate(start, start, 'month', 1)
  assert.equal(dayString(february), '2024-02-29')
  assert.equal(dayString(nextCashDate(february, start, 'month', 1)), '2024-03-31')
  assert.equal(dayString(nextCashDate(february, february, 'year', 1)), '2025-02-28')
  assert.equal(dayString(nextCashDate(start, start, 'month', 1, 'skip')), '2024-03-31')
  const instant = new Date('2026-11-26T01:00:00.000Z')
  assert.equal(cashBusinessDate(instant, 'America/New_York'), '2026-11-25')
  assert.equal(cashBusinessDate(instant, 'Europe/Prague'), '2026-11-26')
})

test('team cash book persists movements, matches and originals exactly once and isolates teams', {
  skip: !process.env.DATABASE_URL,
}, async t => {
  const db = new PrismaClient()
  const user = await db.user.create({ data: { superAdmin: true } })
  const org = await db.organization.create({ data: {} })
  const project = await db.project.create({ data: { organizationId: org.id, name: 'Cash book check' } })
  try {
    await db.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
    const teamActor = async () => {
      const team = await db.team.create({ data: { projectId: project.id } })
      await db.teamMember.create({ data: { teamId: team.id, userId: user.id } })
      for (const action of ['view', 'create', 'edit', 'link'] as const) await createPolicyRule(db, {
        organizationId: org.id, scope: 'team', scopeId: team.id, action, resourceType: 'finance_cash',
        effect: 'allow', createdBy: user.id, bindings: [{ actorType: 'user', actorId: user.id }] })
      return admitLocalFinanceHuman(db, AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
        tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() } }))
    }
    const actor = await teamActor(), other = await teamActor()
    const receiptFiles = await createReceiptFiles(db)
    t.after(receiptFiles.close)
    const write = (cmd: FinanceCashCommand, key = randomUUID()) =>
      saveFinanceCash(db, actor, key, cmd, receiptFiles.files)
    const inventory = (area: FinanceCashArea, viewer = actor, filters: Record<string, string> = {}) =>
      readFinanceCash(db, viewer, FinanceCashQuerySchema.parse({ ...filters, area }))
    assert.deepEqual((await inventory('accounts')).rows, [])
    const account = { action: 'account', name: 'Till', date: '2024-01-01', opening: { amount: '20', currency: 'GBP' } } as const
    const key = randomUUID()
    const [a,b] = await Promise.all([write(account, key), write(account, key)])
    assert.equal(a.resultId, b.resultId)
    await assert.rejects(write({ ...account, name: 'Other till' }, key), { code: 'conflict' })
    const accountId = a.resultId
    const reserve = (await write({ ...account, name: 'Reserve', opening: { currency: 'GBP', amount: '0' } })).resultId
    const supplier = await write({ action: 'supplier', name: 'Paper shop', reference: 'SUP-5' })
    const original = Buffer.from('%PDF-1.4\nexample original')
    const receipt = await write({ action: 'receipt', label: 'Paper', date: '2024-01-15',
      money: { currency: 'GBP', amount: '1.05' }, supplierId: supplier.resultId, filename: 'paper.pdf',
      mime: 'application/pdf', original: original.toString('base64') })
    const entry = { action: 'entry', accountId, description: 'Paper', date: '2024-01-15',
      amount: '-1.05', supplierId: null, receiptId: receipt.resultId } as const
    await assert.rejects(saveFinanceCash(db, other, randomUUID(), entry), { code: 'not_found' })
    const movement = await write(entry)
    await assert.rejects(write(entry), { code: 'conflict' })
    await assert.rejects(write({ action: 'reverseEntry', entryId: movement.resultId, date: entry.date,
      description: 'Receipt-linked expense' }), { code: 'conflict' })
    const scope = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }
    const savedReceipt = await db.financeCashReceipt.findUniqueOrThrow({ where: { id: receipt.resultId } })
    assert.equal(savedReceipt.original, null)
    assert.ok(savedReceipt.originalAttachmentId)
    const kept = await readCashReceiptOriginal(db, scope, receipt.resultId, receiptFiles.files)
    assert.deepEqual(kept.original, original)
    const transfer = await write({ action: 'transfer', accountId, destinationId: reserve, date: entry.date,
      description: 'Float', amount: '2.00' })
    const statement = { action: 'import', accountId, lines: [{ externalId: 'EXT-1', date: entry.date,
      description: 'Paper', amount: '-1.05' }] } as const
    await write({ ...statement, lines: [...statement.lines] })
    await write({ ...statement, lines: [...statement.lines] })
    const lines = await inventory('reconciliation')
    assert.equal(lines.total, 1)
    const match = { action: 'match' as const, lineId: lines.rows[0]!.id, entryId: movement.resultId, expectedEntryId: null }
    await write(match)
    await assert.rejects(write(match), { code: 'conflict' })
    assert.equal((await inventory('reconciliation')).rows[0]?.matched, true)
    const rule = { action: 'schedule', accountId, description: 'Monthly fee', amount: '-1',
      date: '2024-01-31', interval: 1, unit: 'month', count: 2, endsOn: null } as const
    const schedule = await write(rule)
    await write({ action: 'postScheduled', scheduleId: schedule.resultId, expectedDate: '2024-01-31' })
    assert.equal((await inventory('schedules')).rows[0]?.nextDate, '2024-02-29')
    assert.equal((await inventory('accounts')).rows.find(r => r.id === accountId)?.amount, '15.95')
    assert.deepEqual((await inventory('reports')).rows.map(r => [r.currency, r.incoming, r.outgoing]), [['GBP', '0.00', '2.05']])
    assert.deepEqual((await inventory('transactions', other)).rows, [])

    const ledger = await inventory('transactions', actor, { accountId, until: '2024-01-15' })
    assert.equal(ledger.selectedAccount?.amount, '16.95')
    assert.equal(ledger.selectedAccount?.opening, '20.00')
    assert.equal(ledger.total, 2)
    const readEntry = async (entryId: string) => {
      const item = (await inventory('transactions', actor, { entryId })).selectedEntry
      assert.ok(item)
      return item
    }
    const firstLeg = await readEntry(transfer.resultId)
    const secondId = firstLeg.transferEntryId
    assert.ok(secondId)
    const secondLeg = await readEntry(secondId)
    assert.equal(secondLeg.transferEntryId, firstLeg.id)
    assert.equal(secondLeg.accountId, reserve)
    assert.equal(secondLeg.amount, '2.00')
    await assert.rejects(inventory('transactions', actor, { accountId: reserve, entryId: firstLeg.id }), { code: 'not_found' })
    await assert.rejects(inventory('transactions', other, { accountId }), { code: 'not_found' })

    await write({ action: 'import', accountId: reserve, lines: [{ externalId: 'EXT-2', date: entry.date,
      description: 'Float', amount: '2.00' }] })
    const transferLine = (await inventory('reconciliation', actor, { accountId: reserve })).rows[0]!
    await write({ action: 'match', lineId: transferLine.id, entryId: secondId, expectedEntryId: null })
    const reverse = { action: 'reverseEntry', entryId: firstLeg.id, date: '2024-02-01', description: 'Wrong account' } as const
    assert.equal((await readEntry(firstLeg.id)).canReverse, false)
    await assert.rejects(write(reverse), { code: 'matched_entry' })
    assert.equal((await readEntry(firstLeg.id)).reversedById, undefined)
    await write({ action: 'match', lineId: transferLine.id, entryId: null, expectedEntryId: secondId })
    await assert.rejects(write({ ...reverse, date: '2024-01-01' }), { code: 'invalid' })

    // Competing requests from the two sides can post only one paired reversal.
    const reverseKey = randomUUID(), secondKey = randomUUID()
    const commands = [reverse, { ...reverse, entryId: secondId }] as const
    const keys = [reverseKey, secondKey] as const
    const attempts = await Promise.allSettled(commands.map((command, index) => write(command, keys[index])))
    assert.equal(attempts.filter(item => item.status === 'fulfilled').length, 1)
    const successfulIndex = attempts.findIndex(item => item.status === 'fulfilled')
    const completed = attempts[successfulIndex]
    const command = commands[successfulIndex]
    assert.ok(completed?.status === 'fulfilled' && command)
    assert.equal((await write(command, keys[successfulIndex])).resultId, completed.value.resultId)
    const refused = attempts.find(item => item.status === 'rejected')
    assert.equal(refused?.reason.code, 'reversed_entry')

    const originalLeg = await readEntry(firstLeg.id)
    const offset = await readEntry(originalLeg.reversedById!)
    const offsetInReserve = await readEntry(offset.transferEntryId!)
    assert.equal(offset.reversesId, originalLeg.id)
    assert.equal(offsetInReserve.reversesId, secondId)
    assert.equal(offset.amount, '2.00')
    assert.equal(offsetInReserve.amount, '-2.00')
    await assert.rejects(write({ ...reverse, entryId: offset.id }), { code: 'reversed_entry' })
    await assert.rejects(write({ action: 'match', lineId: transferLine.id, entryId: secondId, expectedEntryId: null }),
      { code: 'reversed_entry' })
    assert.equal((await inventory('accounts')).rows.find(r => r.id === accountId)?.amount, '17.95')
    assert.equal((await inventory('accounts')).rows.find(r => r.id === reserve)?.amount, '0.00')
    assert.equal((await inventory('transactions', actor, { accountId, until: '2024-01-15' })).selectedAccount?.amount, '16.95')

    const mistakenEntry = (await write({ ...entry, date: '2024-02-02', description: 'Mistaken income', amount: '4.25', receiptId: null })).resultId
    await write({ ...reverse, entryId: mistakenEntry, date: '2024-03-01' })
    assert.deepEqual((await inventory('reports', actor, { until: '2024-02-29' })).rows.map(r => [r.incoming, r.outgoing]),
      [['4.25', '2.05']])
    assert.deepEqual((await inventory('reports')).rows.map(r => [r.incoming, r.outgoing]), [['0.00', '2.05']])

    const rename = { action: 'renameAccount', accountId, expectedName: 'Till', name: 'Shop till' } as const
    await assert.rejects(saveFinanceCash(db, other, randomUUID(), rename), { code: 'not_found' })
    await write(rename)
    await assert.rejects(write({ action: 'renameAccount', accountId, expectedName: 'Till', name: 'Stale name' }), { code: 'conflict' })
    await assert.rejects(write({ action: 'archiveAccount', accountId }), { code: 'account_has_schedules' })
    await write({ action: 'stopSchedule', scheduleId: schedule.resultId,
      expectedDate: '2024-02-29', expectedRevision: 1 })
    await write({ action: 'archiveAccount', accountId })
    assert.equal((await inventory('accounts', actor, { activeOnly: 'true' })).rows.some(r => r.id === accountId), false)
    const archived = (await inventory('transactions', actor, { accountId })).selectedAccount
    assert.deepEqual([archived?.title, archived?.archived, archived?.amount], ['Shop till', true, '17.95'])
    await assert.rejects(write({ ...entry, receiptId: null }), { code: 'account_archived' })
    await assert.rejects(write({ action: 'transfer', accountId: reserve, destinationId: accountId, date: entry.date,
      description: 'Archived destination', amount: '1.00' }), { code: 'account_archived' })
    await write({ action: 'reactivateAccount', accountId })
    assert.equal((await inventory('accounts', actor, { activeOnly: 'true' })).rows.some(r => r.id === accountId), true)
    await write({ ...entry, receiptId: null, date: '2024-04-01' })
    const yen = (await write({ ...account, name: 'Yen account', opening: {
      amount: '100', currency: 'JPY',
    } })).resultId
    const yenBook = await db.financeCashAccount.findUniqueOrThrow({ where: { id: yen }, select: { bookId: true } })
    const yenEntry = { action: 'entry', accountId: yen, description: 'Printing', date: '2024-02-15',
      amount: '-5', supplierId: null, receiptId: null } as const
    const eligible = await write(yenEntry)
    await write({ ...yenEntry, date: '2024-03-01', description: 'Too late' })
    await write({ ...yenEntry, accountId: reserve, description: 'Different currency and account' })
    const raw = (lines: string) => Buffer.from('date,reference,description,amount\r\n' + lines).toString('base64')
    const originalStatement = raw('2024-02-15,J-1,"Printing, January",-5\r\n')
    const source = { accountId: yen, endDate: '2024-02-29', closingAmount: '96', filename: 'february.csv',
      original: originalStatement }
    const invalid = { ...source, original: raw('2024-02-15,J-1,"Printing, January",-5\r\n2024-02-16,J-2,Fraction,-1.5') }
    const review = (input: typeof source) => inspectBankSource(db, yenBook.bookId, input)
    assert.deepEqual((await review(invalid)).review.issues, [{ code: 'rowAmount', row: 3 }])
    await assert.rejects(write({ action: 'statementImport', source: invalid }), { code: 'invalid' })
    const yenLines = await inventory('reconciliation', actor, { accountId: yen })
    assert.equal(yenLines.total, 0, 'The valid prefix of a bad CSV is never committed')
    assert.deepEqual(yenLines.selectedAccount, { id: yen, title: 'Yen account', archived: false })
    await assert.rejects(inventory('reconciliation', other, { accountId: yen }), { code: 'not_found' })
    assert.deepEqual((await review({ ...source,
      original: raw('2024-02-15,J-1,"Unfinished quote,-5'),
    })).review.issues, [{ code: 'syntax' }])
    await assert.rejects(saveFinanceCash(db, other, randomUUID(), { action: 'statementImport', source }), { code: 'not_found' })
    const [statementA, statementB] = await Promise.all([
      write({ action: 'statementImport', source }), write({ action: 'statementImport', source }),
    ])
    assert.equal(statementA.resultId, statementB.resultId, 'Independently retried files reuse the original statement')
    const statementId = statementA.resultId
    const stored = await db.financeCashStatement.findUniqueOrThrow({ where: { id: statementId } })
    assert.equal(stored.original, null)
    assert.ok(stored.originalAttachmentId)
    const bankOriginal = await readBankStatementOriginal(db, scope, statementId, receiptFiles.files)
    const statementBytes = Buffer.from(originalStatement, 'base64')
    assert.deepEqual(Buffer.from(bankOriginal.original), statementBytes)
    assert.equal(await receiptFiles.files.usageForScope(scope), BigInt(original.length + statementBytes.length))
    const collision = { ...source, original: raw('2024-02-15,J-1,Altered,-5') }
    assert.deepEqual((await review(collision)).review.issues, [{ code: 'referenceConflict', row: 2 }])
    const read = (filters: object, viewer = actor) => readFinanceCash(db, viewer,
      FinanceCashQuerySchema.parse({ area: 'reconciliation', ...filters }))
    const openLines = await read({ statementView: 'unmatched', statementId })
    assert.equal(openLines.total, 1)
    const line = openLines.rows[0]!
    assert.equal(line.currency, 'JPY')
    assert.equal(line.amount, '-5')
    assert.deepEqual(line.source, { statementId, filename: source.filename, endDate: source.endDate, row: 2 })
    const choices = await read({ candidateFor: line.id })
    assert.deepEqual(choices.rows.map(row => row.id), [eligible.resultId])
    assert.deepEqual((await read({ statementView: 'statements', statementId }, other)).rows, [])
    const close = { action: 'statementClose', statementId, expectedRevision: 1 } as const
    await assert.rejects(write(close), { code: 'conflict' })
    const yenMatch = { action: 'match', lineId: line.id, entryId: eligible.resultId, expectedEntryId: null } as const
    const matchKey = randomUUID()
    const [matched, replay] = await Promise.all([write(yenMatch, matchKey), write(yenMatch, matchKey)])
    assert.deepEqual(matched, replay)
    assert.equal((await read({ statementView: 'matched', statementId })).rows[0]?.matchedEntries?.[0]?.description, 'Printing')
    await assert.rejects(write(close), { code: 'conflict' })
    const statementView = async () => (await read({ statementView: 'statements', statementId })).rows[0]?.statement
    assert.equal((await statementView())?.difference, '-1')
    await write({ action: 'statementCorrect', statementId, expectedRevision: 1, endDate: source.endDate,
      closingAmount: '95', reason: 'Confirmed bank balance' })
    const neutral = await write({ ...yenEntry, amount: '-6', description: 'Entered in error' })
    await write({ action: 'reverseEntry', entryId: neutral.resultId, date: '2024-02-20', description: 'Cancelled entry' })
    assert.equal((await statementView())?.unmatchedEntries, 0, 'Both sides of an unbanked correction precede closing')
    assert.equal((await statementView())?.canClose, true)
    await write({ ...close, expectedRevision: 2 })
    assert.equal((await statementView())?.closed, true)
    const undoMatch = { ...yenMatch, entryId: null, expectedEntryId: eligible.resultId }
    await assert.rejects(write(undoMatch), { code: 'closed_period' })
    await assert.rejects(write(yenEntry), { code: 'closed_period' })
    const due = await write({ action: 'schedule', accountId: yen, description: 'Historical due item', amount: '-2',
      date: '2024-02-28', interval: 1, unit: 'month', count: 1, endsOn: null })
    await assert.rejects(write({ action: 'postScheduled', scheduleId: due.resultId, expectedDate: '2024-02-28' }),
      { code: 'closed_period' })
    assert.equal((await inventory('schedules', actor, { scheduleId: due.resultId })).rows[0]?.nextDate, '2024-02-28')
    await assert.rejects(write({ ...close, expectedRevision: 3 }), { code: 'conflict' })
    await checkTemplatesAndTransfers(db, actor, other, accountId, yen, source.endDate)
    await write({ action: 'statementReopen', statementId, expectedRevision: 3, reason: 'Review the payment' })
    assert.equal((await statementView())?.closed, false)
    const history = (await statementView())?.history
    assert.deepEqual(history?.map(event => [event.action, event.recordedBalance, event.reason]), [
      ['reopened', '95', 'Review the payment'], ['closed', '95', null], ['corrected', '95', 'Confirmed bank balance'],
    ])
    const undoKey = randomUUID()
    assert.equal((await write(undoMatch, undoKey)).resultId, line.id)
    assert.equal((await read({ statementView: 'unmatched', statementId })).total, 1)
    const reconnected = new PrismaClient()
    try {
      const retryActor = await admitLocalFinanceHuman(reconnected, AuthorizedActionContextSchema.parse({
        actor: { actorType: 'user', actorId: user.id }, tenant: actor.tenant,
        actionContext: { requestId: randomUUID() },
      }))
      const query = FinanceCashQuerySchema.parse({ area: 'reconciliation', lineId: line.id, lineHistoryPage: 1 })
      const retried = await saveFinanceCash(reconnected, retryActor, undoKey, undoMatch)
      assert.deepEqual(retried, { key: undoKey, resultId: line.id })
      const detail = (await readFinanceCash(reconnected, retryActor, query)).rows[0]
      const posting = { id: eligible.resultId, description: 'Printing', date: yenEntry.date, currency: 'JPY', amount: '-5' }
      assert.equal(detail?.matched, false)
      assert.equal(detail?.matchHistory?.total, 2)
      assert.deepEqual(detail?.matchHistory?.rows.map(({ at: _at, ...event }) => event), [
        { key: undoKey, actorId: user.id, previousEntries: [posting], entries: [] },
        { key: matchKey, actorId: user.id, previousEntries: [], entries: [posting] },
      ])
      assert.ok(detail!.matchHistory!.rows.every(event => Number.isFinite(Date.parse(event.at))))
      assert.deepEqual((await readFinanceCash(reconnected, other, query)).rows, [])
    } finally { await reconnected.$disconnect() }
    await assert.rejects(db.financeCashBankMatchEvent.updateMany({
      where: { lineId: line.id }, data: { actorId: randomUUID() },
    }))
    await assert.rejects(db.financeCashBankMatchEvent.deleteMany({ where: { lineId: line.id } }))
    const secondSchedule = await write({ action: 'schedule', accountId: reserve, description: 'Reserve fees', amount: '-1',
      date: '2024-01-31', interval: 1, unit: 'month', count: 2, endsOn: null })
    await write({ action: 'postScheduled', scheduleId: secondSchedule.resultId, expectedDate: '2024-01-31' })
    await checkScheduleLifecycle(db, actor, other, reserve, secondSchedule.resultId)
    await checkCashBalancePrecision(db, actor)
    await checkCashWritePolicyFence(db, actor, accountId)
    await db.teamMember.deleteMany({ where: { teamId: actor.tenant.teamId, userId: user.id } })
    await assert.rejects(inventory('receipts'), { statusCode: 404 })
  } finally {
    // Match evidence is append-only and belongs to this test's synthetic organisation.
    await db.$disconnect()
  }
})

async function checkCashBalancePrecision(db: PrismaClient, actor: Parameters<typeof saveFinanceCash>[1]) {
  const write = (command: FinanceCashCommand) => saveFinanceCash(db, actor, randomUUID(), command)
  const { resultId: accountId } = await write({ action: 'account', name: 'Kuwaiti dinar account',
    date: '2024-01-01', opening: { amount: '0.001', currency: 'KWD' } })
  const entry = { action: 'entry', accountId, date: '2024-01-10', description: 'Deposit',
    amount: '499999999999999999.999', receiptId: null, supplierId: null } as const
  await write(entry)
  await write(entry)
  await write({ ...entry, date: '2024-01-11', amount: '-0.001', description: 'Fee' })

  const read = (area: FinanceCashArea, until: string) => readFinanceCash(db, actor,
    FinanceCashQuerySchema.parse({ area, accountId, until }))
  assert.equal((await read('accounts', '2023-12-31')).rows[0]?.amount, '0.000')
  assert.equal((await read('accounts', '2024-01-09')).rows[0]?.amount, '0.001')
  assert.equal((await read('accounts', '2024-01-10')).rows[0]?.amount, '999999999999999999.999')
  assert.equal((await read('transactions', '2024-01-11')).selectedAccount?.amount, '999999999999999999.998')
  assert.deepEqual((await read('reports', '2024-01-11')).rows.map(row => [row.incoming, row.outgoing, row.amount]),
    [['999999999999999999.998', '0.001', '999999999999999999.997']])
}

async function checkScheduleLifecycle(db: PrismaClient, actor: Parameters<typeof saveFinanceCash>[1],
  other: Parameters<typeof saveFinanceCash>[1], accountId: string, scheduleId: string) {
  const read = (target = scheduleId, viewer = actor) => readFinanceCash(db, viewer,
    FinanceCashQuerySchema.parse({ area: 'schedules', scheduleId: target }))
  const write = (command: FinanceCashCommand, key = randomUUID()) => saveFinanceCash(db, actor, key, command)
  const pending = { scheduleId, expectedDate: '2024-02-29', expectedRevision: 1 }
  assert.deepEqual((await read()).rows[0]?.schedule?.nextDates, ['2024-02-29'])
  assert.deepEqual((await read()).scheduleHistory?.rows.map(row => [row.date, row.status]), [['2024-01-31', 'posted']])
  await assert.rejects(read(scheduleId, other), { code: 'not_found' })
  await assert.rejects(saveFinanceCash(db, other, randomUUID(), { action: 'pauseSchedule', ...pending }), { code: 'not_found' })

  await write({ action: 'pauseSchedule', ...pending })
  assert.equal((await read()).rows[0]?.schedule?.state, 'paused')
  await assert.rejects(write({ action: 'postScheduled', ...pending, expectedRevision: 2 }), { code: 'conflict' })
  await write({ action: 'resumeSchedule', ...pending, expectedRevision: 2, missed: 'review' })
  await assert.rejects(write({ action: 'postScheduled', ...pending }), { code: 'conflict' })

  const post = { action: 'postScheduled', ...pending, expectedRevision: 3,
    correction: { amount: '-2.35', description: 'February fee correction' } } as const
  const key = randomUUID()
  const [first, replay] = await Promise.all([write(post, key), write(post, key)])
  assert.equal(first.resultId, replay.resultId)
  await assert.rejects(write(post), { code: 'conflict' })
  const completed = await read()
  assert.equal(completed.rows[0]?.schedule?.state, 'completed')
  assert.equal(completed.rows[0]?.nextDate, null)
  assert.deepEqual(completed.scheduleHistory?.rows[0], { date: '2024-02-29', status: 'posted',
    title: 'February fee correction', amount: '-2.35', currency: 'GBP', entryId: first.resultId })
  const transactions = await readFinanceCash(db, actor, FinanceCashQuerySchema.parse({ area: 'transactions', scheduleId }))
  assert.deepEqual(transactions.rows.map(row => [row.scheduleId, row.amount]), [[scheduleId, '-2.35'], [scheduleId, '-1.00']])

  const rule = { action: 'schedule', accountId, description: 'Future fee', amount: '-3.00',
    date: '2999-01-31', unit: 'month', interval: 1, count: null, endsOn: '2999-05-31', timeZone: 'Europe/Prague' } as const
  const future = (await write(rule)).resultId
  const fence = { scheduleId: future, expectedDate: rule.date, expectedRevision: 0 }
  await assert.rejects(write({ action: 'postScheduled', ...fence }), { code: 'invalid' })
  const edit = { date: rule.date, description: rule.description, amount: rule.amount, unit: rule.unit,
    interval: rule.interval, endsOn: rule.endsOn, count: rule.count, timeZone: rule.timeZone }
  await write({ ...edit, ...fence, action: 'editSchedule', shortMonth: 'skip' })
  assert.deepEqual((await read(future)).rows[0]?.schedule?.nextDates, ['2999-01-31', '2999-03-31', '2999-05-31'])
  await assert.rejects(write({ action: 'pauseSchedule', ...fence }), { code: 'conflict' })
  await write({ action: 'skipSchedule', ...fence, expectedRevision: 1 })
  assert.equal((await read(future)).scheduleHistory?.rows[0]?.status, 'skipped')
  await assert.rejects(write({ ...edit, action: 'editSchedule', scheduleId: future, expectedDate: '2999-03-31',
    expectedRevision: 2 }), { code: 'conflict' })
  await write({ action: 'stopSchedule', scheduleId: future, expectedDate: '2999-03-31', expectedRevision: 2 })
  assert.equal((await read(future)).rows[0]?.schedule?.state, 'cancelled')

  const missed = (await write({ ...rule, date: '2024-03-01', count: 2, endsOn: null })).resultId
  await write({ action: 'pauseSchedule', scheduleId: missed, expectedDate: '2024-03-01', expectedRevision: 0 })
  await write({ action: 'resumeSchedule', scheduleId: missed, expectedDate: '2024-03-01', expectedRevision: 1, missed: 'skip' })
  const skipped = await read(missed)
  assert.equal(skipped.rows[0]?.schedule?.state, 'completed')
  assert.deepEqual(skipped.scheduleHistory?.rows.map(row => [row.date, row.status, row.entryId]),
    [['2024-04-01', 'skipped', null], ['2024-03-01', 'skipped', null]])
}

async function checkTemplatesAndTransfers(db: PrismaClient, actor: Parameters<typeof saveFinanceCash>[1],
  other: Parameters<typeof saveFinanceCash>[1], accountId: string, destinationId: string, closedDate: string) {
  const write = (command: FinanceCashCommand, key = randomUUID()) => saveFinanceCash(db, actor, key, command)
  const read = (area: FinanceCashArea, filters = {}, viewer = actor) =>
    readFinanceCash(db, viewer, FinanceCashQuerySchema.parse({ area, ...filters }))
  const draft = { name: 'Yen transfer', description: 'Monthly allocation', kind: 'transfer' as const,
    accountId, destinationId }
  const created = await write({ action: 'createTemplate', ...draft })
  const templateId = created.resultId
  const [saved] = (await read('templates', { templateId })).rows
  assert.equal(saved?.amount, undefined)
  assert.equal(saved?.destinationCurrency, 'JPY')
  await assert.rejects(read('templates', { templateId }, other), { code: 'not_found' })
  await write({ action: 'editTemplate', ...draft, name: 'Account top-up', amount: '10', templateId, expectedRevision: 1 })
  await assert.rejects(write({ action: 'archiveTemplate', templateId, expectedRevision: 1 }), { code: 'conflict' })
  assert.deepEqual((await read('templates', { search: 'top-up' })).rows.map(row => row.title), ['Account top-up'])

  // A destination's closed period blocks every leg and leaves the occurrence due.
  const recurring = { action: 'schedule' as const, accountId, destinationId, description: draft.description,
    amount: '10', receivedAmount: '1500', feeAmount: '1.25', interval: 1, unit: 'day' as const, count: 1, endsOn: null }
  await assert.rejects(write({ ...recurring, receivedAmount: undefined, date: closedDate }), { code: 'invalid' })
  const blocked = await write({ ...recurring, date: closedDate })
  await assert.rejects(write({ action: 'postScheduled', scheduleId: blocked.resultId, expectedDate: closedDate }),
    { code: 'closed_period' })
  const due = await read('schedules', { scheduleId: blocked.resultId })
  assert.equal(due.scheduleHistory?.total, 0)
  assert.equal(due.rows[0]?.nextDate, closedDate)
  await write({ action: 'stopSchedule', scheduleId: blocked.resultId, expectedDate: closedDate })

  const date = '2024-08-15'
  const scheduleId = (await write({ ...recurring, date })).resultId
  await assert.rejects(write({ action: 'archiveAccount', accountId: destinationId }), { code: 'account_has_schedules' })
  const post = { action: 'postScheduled' as const, scheduleId, expectedDate: date,
    correction: { amount: '10.50', receivedAmount: '1600', feeAmount: '1.50', description: draft.description } }
  const key = randomUUID()
  const [first, again] = await Promise.all([write(post, key), write(post, key)])
  assert.equal(first.resultId, again.resultId)
  const readMovement = async (entryId: string) => (await read('transactions', { entryId })).selectedEntry!
  const source = await readMovement(first.resultId)
  const target = await readMovement(source.transferEntryId!)
  const fee = await readMovement(source.transferFeeId!)
  assert.deepEqual([source.amount, target.amount, fee.amount], ['-10.50', '1600', '-1.50'])
  assert.deepEqual([source.scheduleId, target.scheduleId, fee.scheduleId], [scheduleId, scheduleId, scheduleId])
  const detail = await read('schedules', { scheduleId })
  assert.equal(detail.scheduleHistory?.total, 1)
  assert.equal(detail.scheduleHistory?.rows[0]?.entryId, source.id)
  assert.equal(fee.transferFeeForId, source.id)
  const report = async () => (await read('reports', { since: date })).rows.find(row => row.currency === 'GBP')
  assert.equal((await report())?.outgoing, '1.50')
  const undo = await write({ action: 'reverseEntry', entryId: target.id, date, description: 'Wrong transfer' })
  assert.equal((await readMovement(undo.resultId)).amount, '-1600')
  assert.equal((await readMovement((await readMovement(fee.id)).reversedById!)).amount, '1.50')
  assert.equal((await report())?.outgoing, '0.00')
  await write({ action: 'archiveTemplate', templateId, expectedRevision: 2 })
  assert.deepEqual((await read('templates')).rows, [])
  assert.equal((await read('templates', { templateId })).rows[0]?.archived, true)
}

async function checkCashWritePolicyFence(db: PrismaClient, actor: Parameters<typeof saveFinanceCash>[1],
  accountId: string) {
  const { organizationId, teamId } = actor.tenant
  assert.ok(teamId)
  const key = randomUUID()
  const ready = fenceGate(), resume = fenceGate(), changed = fenceGate()
  let pid = 0
  const fenced = fenceTransactionBoundary(db, {
    afterRead: async tx => {
      pid = await backendPid(tx)
      ready.release()
      await resume.promise
    },
    afterCommit: async () => { await changed.promise },
  })
  const pending = saveFinanceCash(fenced, actor, key, { action: 'createTemplate', name: 'Cash policy fence',
    kind: 'expense', accountId, description: 'Test policy revocation' })
  const refused = assert.rejects(pending, { reason: 'policy_denied' })
  await waitForFenceEntry(ready, pending)
  const actorId = actor.actor.actorId
  const deny = createPolicyRule(db, {
    organizationId, scope: 'team', scopeId: teamId, action: 'create', resourceType: 'finance_cash',
    effect: 'deny', createdBy: actorId, bindings: [{ actorType: 'user', actorId }],
  }).finally(changed.release)
  try { await waitForFenceBlocker(db, pid) } finally { resume.release() }
  await deny
  await refused
  const book = await db.financeCashBook.findUniqueOrThrow({
    where: { organizationId_teamId: { organizationId, teamId } },
  })
  assert.equal(await db.financeCashMutation.count({ where: { bookId: book.id, key } }), 1)
}
