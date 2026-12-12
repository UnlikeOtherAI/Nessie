import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { FinanceCashQuerySchema, type FinanceCashArea, type FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { saveFinanceCash, readFinanceCash } from '../src/services/finance-cash/service.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { admitLocalFinanceHuman } from './finance-authority.fixture.js'
import { createReceiptFiles } from './finance-cash-files.fixture.js'

export const dbTest = process.env.DATABASE_URL ? test : test.skip
export const account = { action: 'account', name: 'Till', date: '2024-01-01', opening: { amount: '20', currency: 'GBP' } } as const

export async function cashBook(t: TestContext, actions: readonly ('view' | 'create' | 'edit' | 'link')[] = ['view', 'create', 'edit', 'link']) {
  const db = new PrismaClient()
  t.after(() => db.$disconnect())
  const [user, org] = await Promise.all([
    db.user.create({ data: { superAdmin: true } }), db.organization.create({ data: {} }),
  ])
  const project = await db.project.create({ data: { organizationId: org.id, name: 'Cash book check' } })
  await db.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
  const teamActor = async () => {
    const team = await db.team.create({ data: { projectId: project.id, members: { create: { userId: user.id } } } })
    await Promise.all(actions.map(action => createPolicyRule(db, {
      organizationId: org.id, scope: 'team', scopeId: team.id, action, resourceType: 'finance_cash',
      effect: 'allow', createdBy: user.id, bindings: [{ actorType: 'user', actorId: user.id }] })))
    return admitLocalFinanceHuman(db, AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
      tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() } }))
  }
  const actor = await teamActor()
  const receiptFiles = await createReceiptFiles(db)
  t.after(receiptFiles.close)
  const write = (cmd: FinanceCashCommand, key = randomUUID()) =>
    saveFinanceCash(db, actor, key, cmd, receiptFiles.files)
  const inventory = (area: FinanceCashArea, viewer = actor, filters: Record<string, string | number> = {}) =>
    readFinanceCash(db, viewer, FinanceCashQuerySchema.parse({ ...filters, area }))
  const scope = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }
  return { db, user, actor, teamActor, receiptFiles, write, inventory, scope }
}

export async function closeQuietAccount(write: Awaited<ReturnType<typeof cashBook>>['write']) {
  const accountId = (await write({ ...account, name: 'Yen account', opening: { amount: '100', currency: 'JPY' } })).resultId
  const closedDate = '2024-02-29'
  const statement = await write({ action: 'statementImport', source: { accountId, filename: 'quiet.csv',
    endDate: closedDate, closingAmount: '100', original: Buffer.from('date,reference,description,amount\n').toString('base64') } })
  await write({ action: 'statementClose', statementId: statement.resultId, expectedRevision: 1 })
  return { accountId, closedDate }
}
