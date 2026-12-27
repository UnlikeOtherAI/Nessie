import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Prisma } from '@prisma/client'
import { registerFinanceCashRoutes } from '../src/routes/finance-cash.js'
import { registerGeneralLedgerRoutes } from '../src/routes/finance-general-ledger.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createBankStatementProposals } from '../src/services/finance-bank-proposals.js'
import { cashEffectProposals } from '../src/services/finance-cash-effects.js'
import { generalLedgerProposals } from '../src/services/finance-general-ledger/proposals.js'
import { issuerConfigurationProposals } from '../src/services/finance-native-proposals/issuer.js'
import { financePayableProposalServices } from '../src/services/finance-payables/proposals.js'
import { schedulePostingProposals } from '../src/services/finance-schedule-proposals.js'
import { dbTest } from './finance-cash-book.fixture.js'
import { issuerSetup, twoBusinesses } from './finance-two-businesses.fixture.js'

const date = '2026-01-02'
const accounts = '/cash/effect-proposals?kind=accounts'
const till = { action: 'account', name: 'Till', date, opening: { currency: 'GBP', amount: '20.00' } } as const
// The decision route checks the program's own connection. These tests decide through the service.
const programStillConnected = async () => {}
const notFound = { message: 'finance_entity_not_found' }

const cashAndLedger = (app: FastifyInstance, deps: RouteDeps) => {
  registerFinanceCashRoutes(app, deps)
  registerGeneralLedgerRoutes(app, deps)
}

type World = Awaited<ReturnType<typeof twoBusinesses>>
const feedOf = ({ read }: World) => async (path: string, business?: { id: string }) => {
  const response = await read(path, business?.id)
  assert.equal(response.statusCode, 200, response.body)
  return (response.json().data as Array<{ id: string }>).map(row => row.id)
}
const storedKey = async ({ db }: World, id: string) => {
  const row = await db.approvalRequest.findUniqueOrThrow({ where: { id }, select: { resumeState: true } })
  return (row.resumeState as { entityKey?: string }).entityKey
}

dbTest('an account a program asked for opens in the business it was asked for, not in a later default', async t => {
  const world = await twoBusinesses(t)
  const { db, scope, actor, usual, second, makeDefault, program } = world
  const feed = feedOf(world)
  const asked = await cashEffectProposals.account.open(db, await program(), randomUUID(), till)
  assert.deepEqual(await feed(accounts, usual), [asked.id])
  assert.deepEqual(await feed(accounts, second), [])

  await makeDefault(second)
  assert.deepEqual(await feed(accounts, usual), [asked.id])
  assert.deepEqual(await feed(accounts, second), [])
  assert.deepEqual(await feed(accounts), [], 'no business means the default one, which nothing was asked for')

  const decided = await cashEffectProposals.account.decide(db, actor, asked.id, 'approved', asked.intentHash,
    programStillConnected)
  assert.equal(decided.status, 'completed')
  const opened = await db.financeCashAccount.findMany({ where: { name: till.name, book: scope },
    select: { book: { select: { entityKey: true } } } })
  assert.deepEqual(opened, [{ book: { entityKey: usual.bookKey } }])
  assert.equal(await storedKey(world, asked.id), usual.bookKey, 'the finished request still names its business')
})

dbTest('a program asking after the default changed asks for the new default business', async t => {
  const world = await twoBusinesses(t)
  const { db, second, usual, makeDefault, program } = world
  const feed = feedOf(world)
  await makeDefault(second)
  const asked = await cashEffectProposals.account.open(db, await program(), randomUUID(), till)
  assert.deepEqual(await feed(accounts, second), [asked.id])
  assert.deepEqual(await feed(accounts, usual), [])
  assert.deepEqual(await feed(accounts), [asked.id])
})

dbTest('a ledger, a bill, a scheduled entry and a statement all land where they were asked for', async t => {
  const world = await twoBusinesses(t, cashAndLedger)
  const { db, scope, actor, usual, second, makeDefault, program, saved, receiptFiles } = world
  const feed = feedOf(world)
  const accountId = await saved('/cash', till, usual.id)
  const supplierId = await saved('/cash', { action: 'supplier', name: 'Paper', reference: 'PAPER' }, usual.id)
  const scheduleId = await saved('/cash', { action: 'schedule', accountId, date, description: 'Hosting',
    amount: '-5.00', unit: 'month', interval: 1, endsOn: null, count: null }, usual.id)
  const caller = await program()
  const statements = createBankStatementProposals(receiptFiles.files)
  const ledger = await generalLedgerProposals.setup.open(db, caller, randomUUID(),
    { action: 'setup', currency: 'GBP', opensOn: '2026-01-01' })
  const bill = await financePayableProposalServices.bill.open(db, caller, randomUUID(), { action: 'bill', supplierId,
    reference: 'F1', issuedOn: date, dueOn: '2026-02-02', money: { currency: 'GBP', amount: '100.00' } })
  const entry = await schedulePostingProposals.open(db, caller, randomUUID(),
    { action: 'postScheduled', scheduleId, expectedDate: date, expectedRevision: 0 })
  const statement = await statements.open(db, caller, randomUUID(), { action: 'statementImport',
    source: { accountId, filename: 'quiet.csv', endDate: '2026-01-31', closingAmount: '20.00',
      original: Buffer.from('date,reference,description,amount\n').toString('base64') } })

  await makeDefault(second)
  for (const [path, id] of [['/general-ledger/proposals', ledger.id],
    ['/cash/payables/proposals?supplierId=' + supplierId, bill.id],
    ['/cash/schedules/' + scheduleId + '/proposals', entry.id],
    ['/cash/statement-import-proposals', statement.id]] as const) {
    assert.deepEqual(await feed(path, usual), [id], path)
    assert.deepEqual(await feed(path, second), [], path)
  }

  const decided = [
    await statements.decide(db, actor, statement.id, 'approved', statement.intentHash, programStillConnected),
    await generalLedgerProposals.setup.decide(db, actor, ledger.id, 'approved', ledger.intentHash,
      programStillConnected),
    await financePayableProposalServices.bill.decide(db, actor, bill.id, 'approved', bill.intentHash,
      programStillConnected),
    await schedulePostingProposals.decide(db, actor, entry.id, 'approved', entry.intentHash, programStillConnected),
  ]
  assert.deepEqual(decided.map(row => row.status), ['completed', 'completed', 'completed', 'completed'])
  const ledgers = await db.financeGeneralLedgerBook.findMany({ where: scope, select: { entityKey: true } })
  assert.deepEqual(ledgers, [{ entityKey: usual.bookKey }])
})

dbTest('a request filed before its business was kept follows the default business, as it did then', async t => {
  const world = await twoBusinesses(t)
  const { db, usual, second, makeDefault, program } = world
  const feed = feedOf(world)
  const asked = await cashEffectProposals.account.open(db, await program(), randomUUID(), till)
  const row = await db.approvalRequest.findUniqueOrThrow({ where: { id: asked.id } })
  const { entityKey, ...before } = row.resumeState as Prisma.JsonObject
  assert.equal(entityKey, usual.bookKey)
  await db.approvalRequest.update({ where: { id: asked.id }, data: {
    resumeState: before as Prisma.InputJsonObject } })
  assert.deepEqual(await feed(accounts, usual), [asked.id])
  await makeDefault(second)
  assert.deepEqual(await feed(accounts, usual), [])
  assert.deepEqual(await feed(accounts, second), [asked.id])
})

dbTest('a request for an archived business cannot be approved, only declined or withdrawn', async t => {
  const world = await twoBusinesses(t)
  const { db, actor, usual, archive, program } = world
  const caller = await program()
  const [first, other] = [
    await cashEffectProposals.account.open(db, caller, randomUUID(), till),
    await cashEffectProposals.account.open(db, caller, randomUUID(), { ...till, name: 'Safe' }),
  ]
  await archive(usual)
  await assert.rejects(cashEffectProposals.account.decide(db, actor, first.id, 'approved', first.intentHash,
    programStillConnected), notFound)
  assert.equal((await cashEffectProposals.account.read(db, actor, first.id)).status, 'pending')
  assert.equal(await db.financeCashAccount.count({ where: { book: world.scope } }), 0)
  assert.equal((await cashEffectProposals.account.decide(db, actor, first.id, 'declined', first.intentHash,
    programStillConnected)).status, 'declined')
  assert.equal((await cashEffectProposals.account.cancel(db, caller, other.id)).status, 'cancelled')
})

dbTest('someone without Finance access gets one answer, whether or not the business exists', async t => {
  const { db, scope, second, read } = await twoBusinesses(t, cashAndLedger)
  await db.policyRule.deleteMany({ where: { organizationId: scope.organizationId, resourceType: 'finance_cash',
    action: 'view' } })
  const id = randomUUID()
  for (const path of [accounts, '/cash/statement-import-proposals', '/cash/statements/' + id + '/proposals',
    '/cash/bank-lines/' + id + '/proposals', '/cash/receipts/' + id + '/proposals',
    '/cash/schedules/' + id + '/proposals', '/cash/payables/proposals?supplierId=' + id,
    '/general-ledger/proposals']) {
    const answers = []
    for (const business of [undefined, second.id, randomUUID()]) {
      const response = await read(path, business)
      answers.push([response.statusCode, response.json().error?.code])
    }
    assert.equal(answers[0]![0], 403, path)
    assert.deepEqual(answers[1], answers[0], path)
    assert.deepEqual(answers[2], answers[0], path)
  }
})

dbTest('the first invoicing setup a program asks for belongs to the business it was asked for', async t => {
  const { db, scope, actor, usual, second, grant, makeDefault, program } = await twoBusinesses(t)
  await grant({ resourceType: 'finance_issuer', action: 'view' })
  await grant({ resourceType: 'finance_issuer', action: 'admin' })
  const command = issuerSetup(scope)
  const asked = await issuerConfigurationProposals.open(db, await program(), command.key, command)
  await makeDefault(second)
  const decided = await issuerConfigurationProposals.decide(db, actor, asked.id, 'approved', asked.intentHash,
    programStillConnected)
  assert.equal(decided.status, 'completed')
  assert.deepEqual(await db.financeNativeLedger.findMany({ where: scope, select: { id: true, entityKey: true } }),
    [{ id: command.ledgerId, entityKey: usual.bookKey }])
})
