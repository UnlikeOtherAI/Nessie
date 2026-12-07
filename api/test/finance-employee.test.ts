import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { registerEmployeeReceiptRoutes } from '../src/routes/finance-employee.js'
import { registerOwnPayrollRoutes } from '../src/routes/finance-own-payroll.js'
import { payslipDigest } from '../src/services/finance-employee/presence.js'
import type { EmployeeAccess } from '../src/services/finance-employee/access.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { createFinanceHumanAuthority } from './finance-authority.fixture.js'
import { createReceiptFiles } from './finance-cash-files.fixture.js'
import { booksDbAvailable } from './finance-books-fixture.js'

test('own receipt goes to review, returns, then becomes one unposted receipt with the same original', {
  skip: !booksDbAvailable,
}, async t => {
  const db = new PrismaClient()
  t.after(() => db.$disconnect())
  const org = await db.organization.create({ data: { externalOrgId: randomUUID() } })
  const project = await db.project.create({ data: { organizationId: org.id, name: 'Employee finance fixture' } })
  const team = await db.team.create({ data: { projectId: project.id, externalOrgId: org.externalOrgId,
    externalTeamId: randomUUID() } })
  const member = async (superAdmin: boolean) => {
    const user = await db.user.create({ data: { uoaSub: randomUUID(), superAdmin } })
    const source = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
      tenant: { organizationId: org.id, teamId: team.id }, actionContext: { sessionId: randomUUID(),
        requestId: randomUUID(), uoaIdentity: { organizationId: org.externalOrgId!, teamId: team.externalTeamId!,
          subject: user.uoaSub!, tokenVersion: 1 } } })
    const human = await createFinanceHumanAuthority(db, source, [team.externalTeamId!])
    t.after(human.close)
    return await human.admit()
  }
  const person = await member(false)
  const accountant = await member(true)
  const stranger = await member(false)
  for (const action of ['edit', 'view'] as const) await createPolicyRule(db, { organizationId: org.id, resourceType: 'finance_cash',
    scope: 'team', scopeId: team.id, action, effect: 'allow', createdBy: accountant.actor.actorId,
    bindings: [{ actorType: 'user', actorId: accountant.actor.actorId }] })
  const storage = await createReceiptFiles(db)
  t.after(storage.close)
  let actor = person
  const app = Fastify()
  t.after(() => app.close())
  app.addHook('onRequest', async req => { req.authenticatedWith = 'session' })
  const deps = { prisma: db, fileService: storage.files, requireActorContext: () => actor, requireUserActor: () => true,
    config: { mode: 'local' }, allowedCorsOrigins: new Set(['https://finance.test']), parseHeaderValue: (v: unknown) => v,
    isJsonContentType: () => true } as unknown as RouteDeps
  registerEmployeeReceiptRoutes(app, deps)
  registerOwnPayrollRoutes(app, deps)
  const me = '/api/finance/me/receipts', queue = '/api/finance/expense-review', pay = '/api/finance/me/payslips'
  const post = (url: string, payload: object) => app.inject({ method: 'POST', url, headers: { origin: 'https://finance.test' }, payload })
  const source = { filename: 'train.pdf', mime: 'application/pdf', original: Buffer.from('%PDF-1.4 synthetic').toString('base64') }
  const facts = { money: { currency: 'EUR', amount: '12.00' }, label: 'Train', date: '2026-10-16', paidBy: 'employee' }
  const input = { key: randomUUID(), source, facts }
  const responses = await Promise.all([post(me, input), post(me, input)])
  for (const r of responses) assert.equal(r.statusCode, 200, r.body)
  const id: string = responses[0]!.json().data.id
  assert.equal(responses[1]!.json().data.id, id)
  assert.equal((await app.inject(queue)).statusCode, 403, 'employee cannot review the books')
  assert.equal((await app.inject(pay + '/' + randomUUID())).statusCode, 403, 'a payslip address alone cannot authorize')
  assert.equal((await app.inject(queue + '/count')).statusCode, 403)
  const lockedDetail = await app.inject(pay + '/' + randomUUID() + '/detail')
  assert.equal(lockedDetail.statusCode, 403)
  assert.equal(lockedDetail.json().error.code, 'PAYSLIP_CONFIRMATION_REQUIRED')
  actor = stranger
  assert.equal((await app.inject(me + '?id=' + id)).json().data.rows.length, 0)
  assert.equal((await app.inject(me + '/' + id + '/original')).statusCode, 404)
  assert.equal((await app.inject(me + '?subject=' + person.actionContext.uoaIdentity!.subject)).statusCode, 400)
  assert.equal((await post(me + '/' + id + '/resend', { revision: 1, facts })).statusCode, 404)
  actor = accountant
  const pending = async () => (await app.inject(queue + '/count')).json().data.pending
  assert.equal(await pending(), 1)
  assert.equal((await app.inject(queue)).json().data.rows[0].id, id)
  assert.equal((await post(queue + '/' + id, { revision: 1, reason: 'Which journey?' })).statusCode, 200)
  actor = person
  assert.equal((await app.inject(me)).json().data.rows[0].reason, 'Which journey?')
  assert.equal((await post(me + '/' + id + '/resend', { revision: 2, facts: { ...facts, label: 'Client visit' } })).statusCode, 200)
  const resent = (await app.inject(me + '?id=' + id)).json().data.rows[0]
  assert.equal(resent.facts.label, 'Client visit')
  assert.equal(resent.revision, 3)
  actor = accountant
  assert.equal((await app.inject(queue)).json().data.rows[0].facts.label, 'Client visit')
  const accepted = await post(queue + '/' + id, { revision: 3 })
  assert.equal(accepted.statusCode, 200, accepted.body)
  assert.equal((await post(queue + '/' + id, { revision: 3 })).json().data.receiptId, accepted.json().data.receiptId)
  const row = await db.financeEmployeeReceipt.findUniqueOrThrow({ where: { id },
    include: { receipt: { include: { entries: true } } } })
  assert.equal(row.receipt?.label, 'Client visit')
  assert.equal(row.originalAttachmentId, row.receipt?.originalAttachmentId)
  assert.equal(row.receipt?.entries.length, 0)
  assert.equal(await pending(), 0)
  assert.equal((await app.inject(queue + '?id=' + id)).json().data.rows[0].receiptId, accepted.json().data.receiptId)
  assert.equal((await app.inject(queue)).json().data.rows.length, 0)
  actor = person
  const employeeCopy = (await app.inject(me)).json().data.rows[0]
  assert.equal(employeeCopy.state, 'accepted')
  assert.equal('receiptId' in employeeCopy, false)
  assert.equal((await app.inject(me + '/' + id + '/original')).body, '%PDF-1.4 synthetic')
})

test('payslip presence changes with team, organization, subject, user, identity generation and session', () => {
  const scope = { organizationId: randomUUID(), teamId: randomUUID() }
  const context = { sessionId: randomUUID(), uoaIdentity: { tokenVersion: 1 } }
  const actor = { actor: { actorId: randomUUID() }, actionContext: context }
  const base = { scope, actor, uoaSubject: 'subject-a' }
  const digest = (input: unknown) => payslipDigest(input as EmployeeAccess)
  for (const other of [{ ...base, scope: { ...scope, teamId: randomUUID() } },
    { ...base, scope: { ...scope, organizationId: randomUUID() } }, { ...base, uoaSubject: 'subject-b' },
    { ...base, actor: { ...actor, actor: { actorId: randomUUID() } } },
    { ...base, actor: { ...actor, actionContext: { ...context, sessionId: randomUUID() } } },
    { ...base, actor: { ...actor, actionContext: { ...context, uoaIdentity: { tokenVersion: 2 } } } }])
    assert.notEqual(digest(base), digest(other))
})
