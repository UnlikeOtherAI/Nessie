import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { FINANCE_CASH_RECOVERY_RESOURCE } from '@nessie/schemas/finance-cash-recovery'
import { registerFinanceCashRoutes } from '../src/routes/finance-cash.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createFinanceEntity } from '../src/services/finance-entities/service.js'
import { reviewEmployeeReceipt } from '../src/services/finance-employee/review.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { admitLocalFinanceHuman } from './finance-authority.fixture.js'
import { cashBook, dbTest } from './finance-cash-book.fixture.js'

const base = '/api/v1/finance'
const origin = 'https://finance.test'
const date = '2026-01-02'

/** One team with two businesses, reached only through the routes the pages call. */
async function twoBusinesses(t: TestContext) {
  const fixture = await cashBook(t)
  const { db, scope, user, receiptFiles } = fixture
  // Finding a saved operation by its key is a permission of its own, given to a person by name.
  await createPolicyRule(db, { organizationId: scope.organizationId, scope: 'team', scopeId: scope.teamId,
    action: 'view', resourceType: FINANCE_CASH_RECOVERY_RESOURCE, effect: 'allow', createdBy: user.id,
    bindings: [{ actorType: 'user', actorId: user.id }] })
  // The receipt queue is for a person in a browser session, so the actor has one.
  const actor = await admitLocalFinanceHuman(db, AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id }, tenant: scope,
    actionContext: { requestId: randomUUID(), sessionId: randomUUID() } }))
  const usual = await createFinanceEntity(db, scope, { name: 'London Ltd', countryCode: 'GB', currency: 'GBP',
    entityKind: 'company', isDefault: true })
  const second = await createFinanceEntity(db, scope, { name: 'Brno s.r.o.', countryCode: 'CZ', currency: 'CZK',
    entityKind: 'company', isDefault: false })
  const app = Fastify()
  t.after(() => app.close())
  app.addHook('onRequest', async request => { request.authenticatedWith = 'session' })
  registerFinanceCashRoutes(app, { prisma: db, fileService: receiptFiles.files, requireActorContext: () => actor,
    requireUserActor: () => true, config: { mode: 'hosted' }, allowedCorsOrigins: new Set([origin]),
    parseHeaderValue: (value: string) => value, isJsonContentType: () => true } as unknown as RouteDeps)
  const address = (path: string, business?: string) =>
    base + path + (business ? (path.includes('?') ? '&' : '?') + 'entityId=' + business : '')
  const read = async (path: string, business?: string) => app.inject({ url: address(path, business) })
  const send = async (path: string, command: object, business?: string, key: string = randomUUID()) => app.inject({
    method: 'POST', url: address(path, business), headers: { origin }, payload: { key, command } })
  const saved = async (path: string, command: object, business?: string, key?: string) => {
    const response = await send(path, command, business, key)
    assert.equal(response.statusCode, 200, response.body)
    return response.json().data.resultId as string
  }
  return { ...fixture, actor, usual, second, read, send, saved }
}

dbTest('suppliers, bills, categories and reports read and write only the chosen business', async t => {
  const { second, usual, read, send, saved } = await twoBusinesses(t)
  const supplierId = await saved('/cash', { action: 'supplier', name: 'Papir', reference: 'PAPIR' }, second.id)
  const bill = { action: 'bill', supplierId, reference: 'F1', issuedOn: date, dueOn: '2026-02-02',
    money: { currency: 'CZK', amount: '100.00' } }
  assert.equal((await send('/cash/payables', bill, usual.id)).statusCode, 404)
  const billId = await saved('/cash/payables', bill, second.id)

  const unpaid = async (business?: string) =>
    (await read('/cash/payables/unpaid', business)).json().data.bills.map((row: { id: string }) => row.id)
  assert.deepEqual(await unpaid(second.id), [billId])
  assert.deepEqual(await unpaid(usual.id), [])
  assert.deepEqual(await unpaid(), [], 'no business means the default one')
  assert.equal((await read('/cash/payables?supplierId=' + supplierId, second.id)).statusCode, 200)
  assert.equal((await read('/cash/payables?supplierId=' + supplierId, usual.id)).statusCode, 404)

  await saved('/cash/labels', { action: 'create', group: 'category', kind: 'expense', name: 'Kancelar' }, second.id)
  const labels = async (business: string) =>
    (await read('/cash/labels', business)).json().data.labels.map((row: { name: string }) => row.name)
  assert.deepEqual(await labels(second.id), ['Kancelar'])
  assert.deepEqual(await labels(usual.id), [])

  await saved('/cash', { action: 'account', name: 'Fio', date: '2026-01-01',
    opening: { currency: 'CZK', amount: '500.00' } }, second.id)
  const balances = async (business: string) =>
    (await read('/cash/reports/overview', business)).json().data.balances
      .map((row: { currency: string; amount: string }) => [row.currency, Number(row.amount)])
  assert.deepEqual(await balances(second.id), [['CZK', 500]])
  assert.deepEqual(await balances(usual.id), [])

  const period = { since: '2026-01-01', until: '2026-01-31' }
  const key = randomUUID()
  const exportId = await saved('/cash/reports/exports', period, second.id, key)
  assert.equal((await read('/cash/reports/exports/' + exportId + '/json', second.id)).statusCode, 200)
  assert.equal((await read('/cash/reports/exports/' + exportId + '/json', usual.id)).statusCode, 404)
  assert.equal((await read('/cash/operations/' + key, second.id)).statusCode, 200)
  assert.equal((await read('/cash/operations/' + key, usual.id)).statusCode, 404)
})

dbTest('a business the team does not have is refused, never replaced by the default one', async t => {
  const { read, send } = await twoBusinesses(t)
  for (const path of ['/cash/payables/unpaid', '/cash/labels', '/cash/reports/home', '/cash/reports/overview',
    '/cash/reports?since=2026-01-01&until=2026-01-31', '/cash/effect-proposals?kind=accounts',
    '/cash/statement-import-proposals', '/expense-review', '/expense-review/count']) {
    const response = await read(path, randomUUID())
    assert.equal(response.statusCode, 404, path + ' ' + response.body)
    assert.equal(response.json().error.code, 'FINANCE_ENTITY_NOT_FOUND', path)
  }
  const label = { action: 'create', group: 'category', kind: 'expense', name: 'Office' }
  assert.equal((await send('/cash/labels', label, randomUUID())).statusCode, 404)
})

dbTest('the review queue follows the business and a receipt is decided where it was sent', async t => {
  const { db, scope, actor, usual, second, read } = await twoBusinesses(t)
  const book = await db.financeCashBook.findUniqueOrThrow({
    where: { organizationId_teamId_entityKey: { ...scope, entityKey: second.bookKey } } })
  const original = await db.attachment.create({ data: { organizationId: scope.organizationId, kind: 'document',
    mime: 'application/pdf', filename: 'train.pdf', sizeBytes: 10n, storageKey: 'test/' + randomUUID() } })
  const sent = await db.financeEmployeeReceipt.create({ data: { bookId: book.id, uoaSubject: randomUUID(),
    requestKey: randomUUID(), requestHash: 'a'.repeat(64), originalSha256: 'b'.repeat(64), storedSha256: 'b'.repeat(64),
    filename: 'train.pdf', mime: 'application/pdf', originalAttachmentId: original.id,
    facts: { money: { currency: 'CZK', amount: '12.00' }, label: 'Train', date, paidBy: 'employee' } } })
  const pending = async (business?: string) =>
    (await read('/expense-review/count', business)).json().data.pending
  assert.equal(await pending(second.id), 1)
  assert.equal(await pending(usual.id), 0)
  assert.equal(await pending(), 1, 'an older app that names no business still sees every receipt')

  await reviewEmployeeReceipt(db, actor, sent.id, { revision: 1, reason: 'Add the ticket number' })
  const decided = await db.financeEmployeeReceipt.findUniqueOrThrow({ where: { id: sent.id } })
  assert.equal(decided.state, 'returned')
  assert.equal(decided.bookId, book.id)
})
