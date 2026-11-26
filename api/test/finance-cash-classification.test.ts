import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { FinanceCashQuerySchema } from '@nessie/schemas/finance-cash'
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

const exclusive = process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).pathname.startsWith('/clients_finance_categories_')
test('cash classification keeps team scope, archived references and immutable history across retries', {
  skip: !exclusive,
}, async t => {
  const db = new PrismaClient()
  try {
    const user = await db.user.create({ data: {} })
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
    const actor = await teamActor(), other = await teamActor()
    const app = Fastify()
    t.after(() => app.close())
    let currentActor = actor
    const origin = 'https://finance.test'
    registerFinanceCashRoutes(app, { prisma: db, requireActorContext: () => currentActor, requireUserActor: () => true,
      config: { mode: 'hosted' }, allowedCorsOrigins: [origin], parseHeaderValue: (value: string) => value,
      isJsonContentType: () => true,
    } as unknown as RouteDeps)
    const labelsPath = '/api/finance/cash/labels'
    const initial = await app.inject({ url: labelsPath })
    assert.equal(initial.statusCode, 200)
    assert.equal(initial.headers['cache-control'], 'private, no-store')
    assert.deepEqual(initial.json().data.labels, [])
    assert.equal((await app.inject({ url: labelsPath + '?teamId=' + other.tenant.teamId })).statusCode, 400)
    const writeLabel = (label: FinanceCashLabelCommand, key = randomUUID(), author = actor) =>
      saveCashClassificationChange(db, author, key, { label })
    const accountId = (await saveFinanceCash(db, actor, randomUUID(), { action: 'account', name: 'Yen',
      date: '2024-01-01', opening: { currency: 'JPY', amount: '0' } })).resultId
    const post = (amount: string) => saveFinanceCash(db, actor, randomUUID(), { action: 'entry', accountId,
      date: '2024-02-01', description: 'Materials', amount, receiptId: null, supplierId: null })
    const entryId = (await post('-90')).resultId
    const secondId = (await post('-90')).resultId
    const create = { group: 'category', action: 'create', name: 'Paper', kind: 'expense' } as const
    const key = randomUUID()
    const [part, repeated] = await Promise.all([writeLabel(create, key), writeLabel(create, key)])
    assert.equal(part.resultId, repeated.resultId)
    const paper = part.resultId
    await assert.rejects(writeLabel({ ...create, name: 'PAPER' }), { code: 'conflict' })
    const ink = (await writeLabel({ ...create, name: 'Ink' })).resultId
    const tag = (await writeLabel({ group: 'tag', action: 'create', name: 'Office' })).resultId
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
    const path = '/api/finance/cash/transactions/' + entryId + '/classification'
    const send = () => app.inject({ url: path, method: 'POST', headers: { origin }, payload: { key: receipt, command: valid } })
    const accepted = await send()
    assert.equal(accepted.statusCode, 200, accepted.body)
    assert.deepEqual((await send()).json().data, accepted.json().data)
    assert.equal((await app.inject({ url: path })).json().data.current.revision, 1)
    currentActor = other
    assert.equal((await app.inject({ url: path })).statusCode, 404)
    currentActor = actor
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
      data: { revision: 20 } }))
    assert.equal((await db.financeCashEntry.findUniqueOrThrow({ where: { id: entryId } })).amount.toString(), '-90')
    await db.teamMember.deleteMany({ where: { teamId: actor.tenant.teamId, userId: user.id } })
    await assert.rejects(read(), { statusCode: 404 })
  } finally {
    // Retain append-only evidence in the dedicated test database.
    await db.$disconnect()
  }
})
