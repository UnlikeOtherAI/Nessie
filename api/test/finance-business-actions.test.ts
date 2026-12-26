import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { FastifyInstance } from 'fastify'
import { attributionFromActorContext } from '@nessie/runtime'
import { FINANCE_NATIVE_NUMBERING_POLICY } from '@nessie/schemas/finance-native-rules'
import { registerFinanceBankConnections } from '../src/routes/finance-bank-connections.js'
import { registerFinanceCashRoutes } from '../src/routes/finance-cash.js'
import { registerGeneralLedgerRoutes } from '../src/routes/finance-general-ledger.js'
import { registerFinanceNativeRoutes } from '../src/routes/finance-native.js'
import type { RouteDeps } from '../src/routes/types.js'
import type { FinanceBankProvider } from '../src/services/finance-bank/provider.js'
import { DEFAULT_FINANCE_ENTITY_KEY, resolveFinanceEntityKey } from '../src/services/finance-entities/scope.js'
import { cashBook, dbTest } from './finance-cash-book.fixture.js'
import { issuerSetup, twoBusinesses } from './finance-two-businesses.fixture.js'

type Answer = { statusCode: number; body: string; json: () => { error: { code: string } } }
type World = Awaited<ReturnType<typeof twoBusinesses>>
const refused = (answer: Answer, code: string) => {
  assert.equal(answer.statusCode, 404, answer.body)
  assert.equal(answer.json().error.code, code)
}
const bookId = async ({ db, scope }: World, business: { bookKey: string }) =>
  (await db.financeCashBook.findUniqueOrThrow({ select: { id: true },
    where: { organizationId_teamId_entityKey: { ...scope, entityKey: business.bookKey } } })).id

/** A receipt an employee sent to one business, with a stored original. */
async function sentReceipt(world: World, business: { bookKey: string }, label: string) {
  const { db, scope, actor, receiptFiles } = world
  const bytes = Buffer.from('%PDF-1.4 ' + label)
  const { attachment } = await receiptFiles.files.store({ organizationId: scope.organizationId, uploaderId: null,
    scope: { teamId: scope.teamId }, filename: 'train.pdf', mime: 'application/pdf',
    attribution: attributionFromActorContext(actor), body: Readable.from([bytes]), computeDigest: true })
  const digest = createHash('sha256').update(bytes).digest('hex')
  return db.financeEmployeeReceipt.create({ data: { bookId: await bookId(world, business), uoaSubject: randomUUID(),
    requestKey: randomUUID(), requestHash: 'a'.repeat(64), originalSha256: digest, storedSha256: 'sha256:' + digest,
    filename: 'train.pdf', mime: 'application/pdf', originalAttachmentId: attachment.id,
    facts: { money: { currency: 'CZK', amount: '12.00' }, label, date: '2026-01-02', paidBy: 'employee' } } })
}

dbTest('a receipt in review names its business and answers only there', async t => {
  const world = await twoBusinesses(t)
  const { db, usual, second, read, change } = world
  const sent = await sentReceipt(world, second, 'Train')
  const rows = async (path: string, business?: string) => (await read(path, business)).json().data.rows
    .map((row: { id: string; entityId: string | null }) => [row.id, row.entityId])
  assert.deepEqual(await rows('/expense-review', second.id), [[sent.id, second.id]])
  assert.deepEqual(await rows('/expense-review', usual.id), [])
  assert.deepEqual(await rows('/expense-review?id=' + sent.id, usual.id), [[sent.id, second.id]],
    'a link opens the receipt wherever it is and says where that is')

  const path = '/expense-review/' + sent.id
  refused(await read(path + '/original', usual.id), 'FINANCE_CASH_NOT_FOUND')
  refused(await read(path + '/original', randomUUID()), 'FINANCE_ENTITY_NOT_FOUND')
  assert.equal((await read(path + '/original', second.id)).statusCode, 200)
  assert.equal((await read(path + '/original')).statusCode, 200, 'an older app names no business')

  refused(await change(path, { revision: 1 }, usual.id), 'FINANCE_CASH_NOT_FOUND')
  refused(await change(path, { revision: 1 }, randomUUID()), 'FINANCE_ENTITY_NOT_FOUND')
  assert.equal((await db.financeEmployeeReceipt.findUniqueOrThrow({ where: { id: sent.id } })).state, 'sent')
  const accepted = await change(path, { revision: 1 }, second.id)
  assert.equal(accepted.statusCode, 200, accepted.body)
  const kept = await db.financeCashReceipt.findFirstOrThrow({ where: { id: accepted.json().data.receiptId } })
  assert.equal(kept.bookId, await bookId(world, second))
})

dbTest('a receipt is still decided after its business is archived', async t => {
  const world = await twoBusinesses(t)
  const { db, second, archive, read, change } = world
  const named = await sentReceipt(world, second, 'Train')
  const unnamed = await sentReceipt(world, second, 'Taxi')
  await archive(second)
  refused(await read('/expense-review', second.id), 'FINANCE_ENTITY_NOT_FOUND')
  assert.equal((await read('/expense-review/' + named.id + '/original', second.id)).statusCode, 200)
  for (const [receipt, business] of [[named, second.id], [unnamed, undefined]] as const) {
    const accepted = await change('/expense-review/' + receipt.id, { revision: 1 }, business)
    assert.equal(accepted.statusCode, 200, accepted.body)
    const kept = await db.financeCashReceipt.findFirstOrThrow({ where: { id: accepted.json().data.receiptId } })
    assert.equal(kept.bookId, await bookId(world, second))
  }
})

/** Consent links and bank access from a stand-in bank service, with every return address it was given. */
function bankService() {
  const returns: URL[] = []
  let disconnected = 0
  const provider: FinanceBankProvider = {
    id: 'finapi', environment: 'sandbox',
    async start({ returnUrl }) {
      returns.push(new URL(returnUrl))
      return { link_token: 'link', hosted_link_url: 'https://webform-sandbox.finapi.io/wf/' + randomUUID(),
        expiration: new Date(Date.now() + 1_800_000).toISOString() }
    },
    async result() {
      return { item: { public_token: 'proof', institution: { name: 'Test Bank' } }, exited: false }
    },
    async exchange() { return { access_token: 'bank' } },
    async snapshot() {
      return { transactionsReady: true, transactions: [],
        accounts: [{ name: 'CZK', mask: '1234', current: '10.00', currency: 'CZK' }] }
    },
    async disconnect() { disconnected++ },
  }
  return { returns, disconnected: () => disconnected,
    register: (app: FastifyInstance, deps: RouteDeps) =>
      registerFinanceBankConnections(app, deps, { finapi: provider }) }
}

dbTest('a bank connection is started, finished, refreshed and removed only in its own business', async t => {
  const bank = bankService()
  const world = await twoBusinesses(t, bank.register)
  const { db, usual, second, grant, read, change } = world
  await grant({ resourceType: 'finance_cash', action: 'revoke' })
  const id = randomUUID()
  const start = (business?: string) =>
    change('/bank-connections', { id, provider: 'finapi', bankId: '42' }, business)
  refused(await start(randomUUID()), 'FINANCE_ENTITY_NOT_FOUND')
  assert.equal(bank.returns.length, 0, 'the bank service is not asked for a link nobody can use')

  const started = await start(second.id)
  assert.equal(started.statusCode, 200, started.body)
  assert.deepEqual([...bank.returns[0]!.searchParams], [['entityId', second.id], ['bankReturn', id]])
  refused(await start(usual.id), 'FINANCE_CASH_NOT_FOUND')
  assert.deepEqual((await start(second.id)).json().data, started.json().data)
  assert.equal(bank.returns.length, 1)

  const listed = async (business: string) => (await read('/bank-connections', business)).json().data.connections
    .map((row: { id: string }) => row.id)
  assert.deepEqual(await listed(second.id), [id])
  assert.deepEqual(await listed(usual.id), [])
  refused(await read('/bank-connections', randomUUID()), 'FINANCE_ENTITY_NOT_FOUND')
  for (const [action, status] of [['finish', 'connected'], ['refresh', 'connected'],
    ['disconnect', 'disconnected']] as const) {
    const act = (business?: string) => change('/bank-connections/' + id + '/' + action, {}, business)
    refused(await act(usual.id), 'FINANCE_CASH_NOT_FOUND')
    refused(await act(), 'FINANCE_CASH_NOT_FOUND')
    refused(await act(randomUUID()), 'FINANCE_ENTITY_NOT_FOUND')
    assert.equal(bank.disconnected(), 0)
    const done = await act(second.id)
    assert.equal(done.statusCode, 200, done.body)
    assert.equal(done.json().data.status, status)
  }
  assert.equal(bank.disconnected(), 1)
  assert.equal((await db.financeBankConnection.findUniqueOrThrow({ where: { id } })).bookId,
    await bookId(world, second))
})

const ledger = (app: FastifyInstance, deps: RouteDeps) => {
  registerFinanceCashRoutes(app, deps)
  registerGeneralLedgerRoutes(app, deps)
}

dbTest('ledger pages show and change only the chosen business', async t => {
  const { usual, second, grant, read, send, saved } = await twoBusinesses(t, ledger)
  for (const resourceType of ['finance_invoice', 'finance_credit', 'finance_settlement'] as const)
    await grant({ resourceType, action: 'view' })
  const setup = await send('/general-ledger', { action: 'setup', currency: 'CZK', opensOn: '2026-01-01' }, second.id)
  assert.equal(setup.statusCode, 200, setup.body)
  const posted = async (command: object) => {
    const response = await send('/general-ledger', command, second.id)
    assert.equal(response.statusCode, 200, response.body)
    return response.json().data as { id: string }
  }
  const cash = { action: 'account', code: '221', name: 'Bank', kind: 'asset' }
  const bank = await posted(cash)
  refused(await send('/general-ledger', cash, usual.id), 'FINANCE_GL_NOT_FOUND')

  const workspace = async (business?: string) => {
    const { book, accounts } = (await read('/general-ledger', business)).json().data
    return [book?.currency ?? null, accounts.map((row: { code: string }) => row.code)]
  }
  assert.deepEqual(await workspace(second.id), ['CZK', ['221']])
  assert.deepEqual(await workspace(usual.id), [null, []])
  assert.deepEqual(await workspace(), [null, []], 'no business means the default one')

  const accountId = await saved('/cash', { action: 'account', name: 'Fio', date: '2026-01-01',
    opening: { currency: 'CZK', amount: '500.00' } }, second.id)
  await saved('/cash', { action: 'entry', accountId, date: '2026-01-05', description: 'Paper', amount: '-20.00',
    receiptId: null, supplierId: null }, second.id)
  const sources = await read('/general-ledger/sources?kind=cash_entry', second.id)
  assert.deepEqual(sources.json().data.rows.map((row: { label: string }) => row.label), ['Paper'], sources.body)
  const equity = { action: 'account', code: '411', name: 'Capital', kind: 'equity' }
  const [debit, credit] = [bank.id, (await posted(equity)).id]
  const journal = await posted({ action: 'post', kind: 'manual', date: '2026-01-05', memo: 'Capital paid in',
    lines: [{ accountId: debit, side: 'debit', amount: '10.00' },
      { accountId: credit, side: 'credit', amount: '10.00' }] })

  const booked = ['/general-ledger/history', '/general-ledger/close-review?until=2026-01-31',
    '/general-ledger/sources?kind=cash_entry', '/general-ledger/journals/' + journal.id]
  for (const path of booked) {
    const answer = await read(path, second.id)
    assert.equal(answer.statusCode, 200, path + ' ' + answer.body)
    refused(await read(path, usual.id), 'FINANCE_GL_NOT_FOUND')
  }
  for (const path of ['/general-ledger', '/general-ledger/proposals', ...booked])
    refused(await read(path, randomUUID()), 'FINANCE_ENTITY_NOT_FOUND')
  refused(await send('/general-ledger', equity, randomUUID()), 'FINANCE_ENTITY_NOT_FOUND')
})

const invoicing = (app: FastifyInstance, deps: RouteDeps) => registerFinanceNativeRoutes(app, deps)

dbTest('invoicing setup is saved only under the business the request names', async t => {
  const { db, scope, usual, second, grant, change } = await twoBusinesses(t, invoicing)
  await grant({ resourceType: 'finance_issuer', action: 'admin' })
  await grant({ resourceType: 'finance_settlement', action: 'revoke' })
  const setup = issuerSetup(scope)
  const issuer = (business?: string) => change('/native/issuer', setup, business, 'PUT')
  refused(await issuer(randomUUID()), 'FINANCE_ENTITY_NOT_FOUND')
  assert.equal(await db.financeNativeLedger.count({ where: scope }), 0)
  const configured = await issuer(usual.id)
  assert.equal(configured.statusCode, 200, configured.body)
  assert.deepEqual(await db.financeNativeLedger.findMany({ where: scope, select: { id: true, entityKey: true } }),
    [{ id: setup.ledgerId, entityKey: usual.bookKey }])
  assert.equal((await issuer(second.id)).statusCode, 404)

  const command = { contractVersion: 1, key: randomUUID(), ledgerId: setup.ledgerId }
  const series = (business?: string) => change('/native/series', { ...command, seriesId: randomUUID(),
    issuer: setup.configuration.reference, kind: 'invoice', prefix: 'I/', firstNumber: '1',
    numberingPolicy: FINANCE_NATIVE_NUMBERING_POLICY }, business)
  refused(await series(randomUUID()), 'FINANCE_ENTITY_NOT_FOUND')
  assert.equal((await series(second.id)).statusCode, 404)
  assert.equal(await db.financeNativeSeries.count({ where: { ledgerId: setup.ledgerId } }), 0)
  const created = await series(usual.id)
  assert.equal(created.statusCode, 200, created.body)

  const reversal = { ...command, key: randomUUID(), reversalId: randomUUID(), allocationId: randomUUID(),
    expectedThroughSequence: '1', effectiveDate: '2026-01-31', reason: 'Matched to the wrong invoice' }
  for (const business of [second.id, randomUUID()])
    refused(await change('/native/allocations/reverse', reversal, business), 'FINANCE_ENTITY_NOT_FOUND')
})

dbTest('a transaction is classified only in its own business', async t => {
  const { usual, second, read, send, saved } = await twoBusinesses(t)
  const accountId = await saved('/cash', { action: 'account', name: 'Fio', date: '2026-01-01',
    opening: { currency: 'CZK', amount: '500.00' } }, second.id)
  const entryId = await saved('/cash', { action: 'entry', accountId, date: '2026-01-05', description: 'Paper',
    amount: '-20.00', receiptId: null, supplierId: null }, second.id)
  const path = '/cash/transactions/' + entryId + '/classification'
  assert.equal((await read(path, second.id)).statusCode, 200)
  refused(await read(path, usual.id), 'FINANCE_CASH_NOT_FOUND')
  refused(await read(path, randomUUID()), 'FINANCE_ENTITY_NOT_FOUND')
  refused(await send('/cash/labels', { action: 'create', group: 'category', kind: 'expense', name: 'Paper' },
    randomUUID()), 'FINANCE_ENTITY_NOT_FOUND')
})

dbTest('the key of an archived business never opens another one that uses the word as its slug', async t => {
  const { db, scope } = await cashBook(t)
  const business = { ...scope, countryCode: 'GB', currency: 'GBP', entityKind: 'company', legalName: 'Fixture Ltd' }
  const archived = await db.financeEntity.create({ data: { ...business, name: 'First', slug: 'first',
    bookKey: DEFAULT_FINANCE_ENTITY_KEY, archivedAt: new Date() } })
  const active = await db.financeEntity.create({ data: { ...business, name: 'Default', slug: 'default',
    bookKey: randomUUID(), isDefault: true } })
  await assert.rejects(resolveFinanceEntityKey(db, scope, DEFAULT_FINANCE_ENTITY_KEY),
    { message: 'finance_entity_not_found' })
  assert.deepEqual(await resolveFinanceEntityKey(db, scope, DEFAULT_FINANCE_ENTITY_KEY, { includeArchived: true }),
    { entityKey: DEFAULT_FINANCE_ENTITY_KEY, entityId: archived.id })
  assert.deepEqual(await resolveFinanceEntityKey(db, scope), { entityKey: active.bookKey, entityId: active.id })
})
