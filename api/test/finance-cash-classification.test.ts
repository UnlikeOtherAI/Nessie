import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { cashDate, FinanceCashQuerySchema } from '@nessie/schemas/finance-cash'
import { FinanceCashClassificationSchema, FinanceCashLabelsSchema, financeCashSplitConserves,
  type FinanceCashClassificationCommand, type FinanceCashLabelCommand } from '@nessie/schemas/finance-cash-classification'
import { readCashClassification } from '../src/services/finance-cash/classification-read.js'
import { saveCashClassificationChange } from '../src/services/finance-cash/classification-write.js'
import { saveFinanceCash, readFinanceCash } from '../src/services/finance-cash/service.js'
import { registerFinanceCashRoutes } from '../src/routes/finance-cash.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { admitLocalFinanceHuman } from './finance-authority.fixture.js'

test('cash splits conserve signed minor units, including zero- and three-decimal currencies', () => {
  assert.equal(financeCashSplitConserves('GBP', '-0.30', ['-0.10', '-0.20']), true)
  assert.equal(financeCashSplitConserves('GBP', '999999999999999999.99', ['999999999999999999.98', '0.01']), true)
  assert.equal(financeCashSplitConserves('JPY', '9', ['4', '5']), true)
  assert.equal(financeCashSplitConserves('JPY', '9', ['4.0', '5']), false)
  assert.equal(financeCashSplitConserves('KWD', '-1.101', ['-1.100', '-0.001']), true)
  assert.equal(financeCashSplitConserves('GBP', '-2.00', ['-3.00', '1.00']), false)
  assert.equal(financeCashSplitConserves('GBP', '2.00', ['0', '2.00']), false)
  assert.equal(financeCashSplitConserves('GBP', '2.00', ['1.99']), false)
  assert.equal(financeCashSplitConserves('GBP', '2.00', []), true)
})

const dbTest = process.env.DATABASE_URL ? test : test.skip

async function classificationWorld(t: test.TestContext) {
  const db = new PrismaClient()
  t.after(() => db.$disconnect())
  const user = await db.user.create({ data: { superAdmin: true } })
  const org = await db.organization.create({ data: {} })
  const project = await db.project.create({ data: { organizationId: org.id, name: 'Cash classification' } })
  await db.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
  const teamActor = async () => {
    const team = await db.team.create({ data: { projectId: project.id } })
    await db.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    for (const action of ['view', 'create'] as const) await createPolicyRule(db, {
      organizationId: org.id, scope: 'team', scopeId: team.id, action, resourceType: 'finance_cash',
      effect: 'allow', createdBy: user.id, bindings: [{ actorType: 'user', actorId: user.id }],
    })
    return admitLocalFinanceHuman(db, AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
      tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() } }))
  }
  const [actor, other] = await Promise.all([teamActor(), teamActor()])
  const app = Fastify()
  t.after(() => app.close())
  let currentActor = actor
  const origin = 'https://finance.test'
  registerFinanceCashRoutes(app, { prisma: db, requireActorContext: () => currentActor, requireUserActor: () => true,
    config: { mode: 'hosted' }, allowedCorsOrigins: new Set([origin]), parseHeaderValue: (value: string) => value,
    isJsonContentType: () => true,
  } as unknown as RouteDeps)
  const writeLabel = (label: FinanceCashLabelCommand, key = randomUUID(), author = actor) =>
    saveCashClassificationChange(db, author, key, { label })
  const openAccount = async () => {
    const scope = { organizationId: org.id, teamId: actor.tenant.teamId! }
    const book = await db.financeCashBook.upsert({
      where: { organizationId_teamId_entityKey: { ...scope, entityKey: 'default' } },
      create: { ...scope, entityKey: 'default' }, update: {},
    })
    const { id: accountId } = await db.financeCashAccount.create({ data: {
      bookId: book.id, name: 'Yen', openedOn: cashDate('2024-01-01'), currency: 'JPY', opening: '0',
    } })
    return { book, accountId }
  }
  return { db, user, actor, other, app, origin, writeLabel, openAccount,
    selectActor: (value: typeof actor) => { currentActor = value } }
}

dbTest('cash labels are scoped and idempotent, and the original entry records its category', async t => {
  const { db, user, actor, other, app, openAccount, writeLabel } = await classificationWorld(t)
  const labelsPath = '/api/v1/finance/cash/labels'
  const initial = await app.inject({ url: labelsPath })
  assert.equal(initial.statusCode, 200)
  assert.equal(initial.headers['cache-control'], 'private, no-store')
  assert.deepEqual(initial.json().data.labels, [])
  assert.equal((await app.inject({ url: labelsPath + '?teamId=' + other.tenant.teamId })).statusCode, 400)
  const { accountId } = await openAccount()
  const create = { group: 'category', action: 'create', name: 'Paper', kind: 'expense' } as const
  const key = randomUUID()
  const part = await writeLabel(create, key)
  const repeated = await writeLabel(create, key)
  assert.equal(part.resultId, repeated.resultId)
  await assert.rejects(writeLabel({ ...create, name: 'PAPER' }), { code: 'conflict' })
  const ink = (await writeLabel({ ...create, name: 'Ink' })).resultId
  const initialEntry = (await saveFinanceCash(db, actor, randomUUID(), {
    action: 'entry', accountId, date: '2024-02-01', description: 'Ink purchase', amount: '-5',
    receiptId: null, supplierId: null, categoryId: ink,
  })).resultId
  const initialRevision = FinanceCashClassificationSchema.parse(
    await readCashClassification(db, actor, { entryId: initialEntry, attribution: true }))
  assert.equal(initialRevision.history[0]?.actorId, user.id)
  assert.deepEqual(initialRevision.history[0]?.splits.map(part => [part.name, part.amount]), [['Ink', '-5']])
})

dbTest('cash classification keeps team scope, archived references and immutable history across retries', async t => {
  const { db, user, actor, other, app, origin, openAccount, writeLabel, selectActor } = await classificationWorld(t)
  const { book, accountId } = await openAccount()
  const entryId = randomUUID(), secondId = randomUUID()
  await db.financeCashEntry.createMany({ data: [entryId, secondId].map(id => ({
    id, bookId: book.id, accountId, bookedOn: cashDate('2024-02-01'), description: 'Materials', amount: '-90',
  })) })
  const paper = randomUUID(), ink = randomUUID(), tag = randomUUID()
  await db.financeCashLabel.createMany({ data: [
    { id: paper, bookId: book.id, group: 'category', kind: 'expense', name: 'Paper', nameKey: 'paper' },
    { id: ink, bookId: book.id, group: 'category', kind: 'expense', name: 'Ink', nameKey: 'ink' },
    { id: tag, bookId: book.id, group: 'tag', name: 'Office', nameKey: 'office' },
  ] })
  const foreignTag = (await writeLabel({ group: 'tag', action: 'create', name: 'Another team' }, randomUUID(), other)).resultId
  const foreignLabels = FinanceCashLabelsSchema.parse(await readCashClassification(db, other)).labels
  assert.deepEqual(foreignLabels.map(item => item.id), [foreignTag])
  await assert.rejects(readCashClassification(db, other, { entryId }), { code: 'not_found' })
  const classify = (classification: FinanceCashClassificationCommand, id = entryId, receipt = randomUUID()) =>
    saveCashClassificationChange(db, actor, receipt, { entryId: id, classification })
  const read = async () => FinanceCashClassificationSchema.parse(await readCashClassification(db, actor, { entryId }))
  const valid = { expectedRevision: 0, tagIds: [tag],
    splits: [{ categoryId: paper, amount: '-25' }, { categoryId: ink, amount: '-65' }] }
  await assert.rejects(classify({ ...valid, tagIds: [foreignTag] }), { code: 'not_found' })
  await assert.rejects(classify({ ...valid, splits: [{ categoryId: paper, amount: '-89' }] }), { code: 'invalid' })
  const receipt = randomUUID()
  const path = '/api/v1/finance/cash/transactions/' + entryId + '/classification'
  const send = () => app.inject({ url: path, method: 'POST', headers: { origin }, payload: { key: receipt, command: valid } })
  const accepted = await send()
  assert.equal(accepted.statusCode, 200, accepted.body)
  assert.deepEqual((await send()).json().data, accepted.json().data)
  const legacy = FinanceCashClassificationSchema.parse((await app.inject({ url: path })).json().data)
  assert.equal(legacy.current?.revision, 1)
  assert.equal(legacy.current?.actorId, undefined)
  const attributed = await app.inject({ url: path + '?attribution=true' })
  assert.equal(attributed.statusCode, 200, attributed.body)
  const attributedHistory = FinanceCashClassificationSchema.parse(attributed.json().data).history
  assert.equal(attributedHistory.length, 1, 'Retry does not create another revision')
  assert.equal(attributedHistory[0]?.actorId, user.id)
  selectActor(other)
  assert.equal((await app.inject({ url: path })).statusCode, 404)
  selectActor(actor)
  await assert.rejects(classify(valid), { code: 'conflict' })
  assert.equal((await read()).current?.revision, 1)

  await writeLabel({ action: 'rename', id: paper, expectedRevision: 1, name: 'Stationery' })
  await assert.rejects(writeLabel({ action: 'archive', id: paper, expectedRevision: 1 }), { code: 'conflict' })
  await writeLabel({ action: 'archive', id: paper, expectedRevision: 2 })
  await writeLabel({ action: 'archive', id: tag, expectedRevision: 1 })
  await assert.rejects(classify({ ...valid, tagIds: [] }, secondId), { code: 'conflict' })
  await assert.rejects(classify({ ...valid, splits: [] }, secondId), { code: 'conflict' })
  const inventory = (filter: { categoryId?: string; tagId?: string }, reader = actor) =>
    readFinanceCash(db, reader, FinanceCashQuerySchema.parse({ area: 'transactions', ...filter }))
  assert.deepEqual((await inventory({ categoryId: paper, tagId: tag })).rows.map(row => row.id), [entryId])
  assert.equal((await inventory({ categoryId: paper }, other)).total, 0)
  assert.equal((await read()).history[0]?.splits[0]?.name, 'Paper')

  await classify({ ...valid, expectedRevision: 1, tagIds: [] })
  assert.deepEqual((await read()).history.map(item => item.splits[0]?.name), ['Stationery', 'Paper'])
  assert.equal((await inventory({ tagId: tag })).total, 0)
  assert.equal((await inventory({ categoryId: paper })).total, 1)
  await writeLabel({ action: 'restore', id: paper, expectedRevision: 3 })
  await writeLabel({ action: 'restore', id: tag, expectedRevision: 2 })
  await classify(valid, secondId)
  assert.equal((await inventory({ categoryId: paper })).total, 2)
  await assert.rejects(db.financeCashClassificationRevision.updateMany({ where: { entryId },
    data: { actorId: randomUUID() } }))
  assert.equal((await db.financeCashEntry.findUniqueOrThrow({ where: { id: entryId } })).amount.toString(), '-90')
  await db.teamMember.deleteMany({ where: { teamId: actor.tenant.teamId, userId: user.id } })
  await assert.rejects(read(), { statusCode: 404 })
})
