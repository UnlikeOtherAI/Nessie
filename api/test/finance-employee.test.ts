import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { EMPLOYEE_RECEIPT_HISTORY_HEADER } from '@nessie/schemas/finance-cash'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { registerEmployeeReceiptRoutes } from '../src/routes/finance-employee.js'
import { registerOwnPayrollRoutes } from '../src/routes/finance-own-payroll.js'
import { payslipDigest } from '../src/services/finance-employee/presence.js'
import { listEmployeeReceipts } from '../src/services/finance-employee/receipts.js'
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
  const me = '/api/v1/finance/me/receipts', queue = '/api/v1/finance/expense-review', pay = '/api/v1/finance/me/payslips'
  const post = (url: string, payload: object) => app.inject({ method: 'POST', url, headers: { origin: 'https://finance.test' }, payload })
  const source = { filename: 'train.pdf', mime: 'application/pdf', original: Buffer.from('%PDF-1.4 synthetic').toString('base64') }
  const facts = { money: { currency: 'EUR', amount: '12.00' }, label: 'Train', date: '2026-10-16',
    merchant: 'Metro', vatAmount: '2.00', paidBy: 'employee' }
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
  const awaiting = (await app.inject(queue)).json().data.rows[0]
  assert.deepEqual([awaiting.id, awaiting.entityId], [id, null], 'a team without businesses has none to name')
  const returned = { revision: 1, reason: 'Which journey?' }
  for (let attempt = 0; attempt < 2; attempt++) assert.equal((await post(queue + '/' + id, returned)).statusCode, 200)
  const history = (base: string, query = '?id=' + id) => app.inject({ url: base + query,
    headers: { [EMPLOYEE_RECEIPT_HISTORY_HEADER]: '1' } })
  actor = person
  const original = (await history(me)).json().data.rows[0]
  assert.equal(original.reason, returned.reason)
  assert.equal('entityId' in original, false, 'an employee is not told about the team\'s books')
  assert.deepEqual(original.returns, [])
  const corrected = { ...facts, label: 'Client visit', date: '2026-10-17', money: { currency: 'GBP', amount: '15.30' },
    paidBy: 'company', merchant: null, vatAmount: null }
  const resend = (revision: number, changes: object) => post(me + '/' + id + '/resend', { revision, facts: changes })
  assert.equal((await resend(2, { ...corrected, vatAmount: '99.00' })).statusCode, 400)
  const attempts = await Promise.all([resend(2, corrected), resend(2, corrected)])
  assert.deepEqual(attempts.map(r => r.statusCode).sort(), [200, 409])
  assert.equal((await post(me, input)).json().data.id, id, 'the original upload still replays')
  const resent = (await history(me)).json().data.rows[0]
  assert.deepEqual(resent.facts, corrected)
  assert.equal(resent.revision, 3)
  assert.equal(resent.returns.length, 1)
  const [first] = resent.returns
  assert.deepEqual(first.facts, facts)
  assert.equal(first.revision, 2)
  assert.equal(first.submittedAt, original.submittedAt)
  assert.equal(first.reason, returned.reason)
  assert.ok(first.reviewedAt)
  assert.equal('reviewerId' in first, false)
  assert.equal('returns' in (await app.inject(me + '?id=' + id)).json().data.rows[0], false)
  actor = stranger
  assert.deepEqual((await history(me)).json().data.rows, [])
  assert.equal((await history(queue)).statusCode, 403)
  actor = accountant
  assert.equal('returns' in (await history(queue, '')).json().data.rows[0], false)
  assert.deepEqual((await history(queue)).json().data.rows[0].returns, [first])
  const second = { revision: 3, reason: 'Please confirm the amount.' }
  assert.equal((await post(queue + '/' + id, second)).statusCode, 200)
  actor = person
  assert.equal((await resend(4, { ...corrected, money: { currency: 'GBP', amount: '18.00' } })).statusCode, 200)
  actor = accountant
  const accepted = await post(queue + '/' + id, { revision: 5 })
  assert.equal(accepted.statusCode, 200, accepted.body)
  assert.equal((await post(queue + '/' + id, { revision: 5 })).json().data.receiptId, accepted.json().data.receiptId)
  const archived = (await history(queue)).json().data.rows[0].returns
  assert.equal(archived.length, 2)
  assert.deepEqual(archived[1], first)
  assert.deepEqual(archived[0].facts, corrected)
  assert.equal(archived[0].reason, second.reason)
  assert.equal(archived[0].submittedAt, resent.submittedAt)
  const sibling = await db.team.create({ data: { projectId: project.id, externalOrgId: org.externalOrgId,
    externalTeamId: randomUUID() } })
  for (const subject of [person.actionContext.uoaIdentity!.subject, undefined]) {
    const page = await listEmployeeReceipts(db, { organizationId: org.id, teamId: sibling.id }, subject, 1, id, true)
    assert.deepEqual(page.rows, [])
  }
  const reviews = await db.financeEmployeeReceiptReturn.findMany({ where: { submissionId: id } })
  assert.deepEqual(reviews.map(entry => entry.reviewerId), [accountant.actor.actorId, accountant.actor.actorId])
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
  assert.deepEqual((await history(me)).json().data.rows[0].returns, archived)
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

test('payroll details and correction history require current employee proof or staff grants', {
  skip: !booksDbAvailable,
}, async t => {
  const db = new PrismaClient()
  t.after(() => db.$disconnect())
  const org = await db.organization.create({ data: { externalOrgId: randomUUID() } })
  const project = await db.project.create({ data: { organizationId: org.id, name: 'Payroll details fixture' } })
  const team = await db.team.create({
    data: { projectId: project.id, externalOrgId: org.externalOrgId, externalTeamId: randomUUID() },
  })
  const scope = { organizationId: org.id, teamId: team.id }
  const book = await db.payrollBook.create({ data: scope })
  const member = async () => {
    const user = await db.user.create({ data: { uoaSub: randomUUID() } })
    const identity = { organizationId: org.externalOrgId!, teamId: team.externalTeamId!, subject: user.uoaSub!,
      tokenVersion: 1 }
    const source = AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: user.id, roles: ['member'] }, tenant: scope,
      actionContext: { sessionId: randomUUID(), requestId: randomUUID(), uoaIdentity: identity },
    })
    const authority = await createFinanceHumanAuthority(db, source, [team.externalTeamId!])
    t.after(authority.close)
    return { authority, subject: identity.subject, context: await authority.admit() }
  }
  const [person, stranger, manager] = await Promise.all([member(), member(), member()])
  const employment = async (subject: string, employeeNumber: string) => db.payrollEmployee.create({
    data: { bookId: book.id, employeeNumber, uoaSubject: subject },
  })
  const [worker, other] = await Promise.all([employment(person.subject, '101'), employment(stranger.subject, '102')])
  await db.payrollTerm.create({ data: { bookId: book.id, employeeId: worker.id, effectiveOn: new Date('2020-01-01'),
    jobTitle: 'Current title', country: 'GB', currency: 'GBP', frequency: 'monthly', basePay: 3000 } })
  await db.payrollTerm.create({ data: { bookId: book.id, employeeId: worker.id, effectiveOn: new Date('2999-01-01'),
    jobTitle: 'Future title', country: 'GB', currency: 'GBP', frequency: 'monthly', basePay: 4000 } })
  for (const action of ['edit', 'view'] as const) await createPolicyRule(db, {
    organizationId: org.id, resourceType: 'finance_payroll_people', scope: 'team', scopeId: team.id, action,
    effect: 'allow', createdBy: manager.context.actor.actorId,
    bindings: [{ actorType: 'user', actorId: manager.context.actor.actorId }],
  })
  let actor = person.context
  const app = Fastify()
  t.after(() => app.close())
  app.addHook('onRequest', async req => { req.authenticatedWith = 'session' })
  registerOwnPayrollRoutes(app, { prisma: db, requireActorContext: () => actor, requireUserActor: () => true,
    config: { mode: 'local' }, allowedCorsOrigins: new Set(['https://finance.test']), parseHeaderValue: (value: unknown) => value,
    isJsonContentType: () => true } as unknown as RouteDeps)
  const own = '/api/v1/finance/me/details', inbox = '/api/v1/finance/payroll/detail-requests'
  const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload, headers: { origin: 'https://finance.test' } })
  const request = { key: randomUUID(), employeeId: worker.id, category: 'name', correction: 'Correct the spelling used on my payslip', effectiveOn: '2026-12-01' }
  const masked = await app.inject(own)
  assert.equal(masked.headers['cache-control'], 'private, no-store')
  assert.equal(masked.json().data.available, true)
  assert.deepEqual(masked.json().data.employments, [])
  assert.equal((await post(own + '/requests', request)).statusCode, 403)

  const sessionId = person.context.actionContext.sessionId!
  await db.financePayslipVerification.create({ data: { sessionId,
    scopeHash: payslipDigest({ actor: person.context, scope, uoaSubject: person.subject } as EmployeeAccess),
    expiresAt: new Date(Date.now() + 60_000) } })
  const revealed = (await app.inject(own)).json().data.employments
  assert.equal(revealed.length, 1)
  assert.equal(revealed[0].term.jobTitle, 'Current title')
  assert.equal((await post(own + '/requests', { ...request, employeeId: other.id })).statusCode, 404)
  assert.equal((await post(own + '/requests', { ...request, value: 'private data' })).statusCode, 400)
  const attempts = await Promise.all([post(own + '/requests', request), post(own + '/requests', request)])
  for (const result of attempts) assert.equal(result.json().data.id, request.key)
  assert.equal((await post(own + '/requests', { ...request, key: randomUUID() })).statusCode, 409)
  assert.equal((await app.inject(inbox)).statusCode, 403)
  actor = stranger.context
  assert.deepEqual((await app.inject(own)).json().data.employments, [])

  actor = manager.context
  const queue = await app.inject(inbox)
  assert.equal(queue.statusCode, 200, queue.body)
  assert.equal(queue.json().data.requests[0].id, request.key)
  assert.equal((await post(inbox + '/' + other.id + '/' + request.key, { decision: 'resolved' })).statusCode, 404)
  const resolveUrl = inbox + '/' + worker.id + '/' + request.key
  const declined = await post(resolveUrl, { decision: 'declined', reason: 'The spelling already matches the verified record.' })
  assert.equal(declined.statusCode, 200, declined.body)
  assert.deepEqual((await post(resolveUrl, { decision: 'declined', reason: 'The spelling already matches the verified record.' })).json().data, declined.json().data)
  assert.equal((await post(resolveUrl, { decision: 'resolved' })).statusCode, 409)
  assert.equal((await app.inject(inbox)).json().data.requests.length, 0)
  assert.equal(await db.payrollTerm.count({ where: { employeeId: worker.id } }), 2)

  actor = person.context
  assert.equal((await app.inject(own)).json().data.employments[0].requests[0].decision, 'declined')
  assert.equal((await post(own + '/requests', request)).json().data.id, request.key)
  const nextRequest = { ...request, key: randomUUID(), category: 'tax' }
  assert.equal((await post(own + '/requests', nextRequest)).statusCode, 200)
  const withdrawUrl = own + '/requests/' + worker.id + '/' + nextRequest.key + '/withdraw'
  assert.equal((await post(withdrawUrl, { employeeId: other.id })).statusCode, 400)
  const withdrawn = await post(withdrawUrl, {})
  assert.equal(withdrawn.statusCode, 200, withdrawn.body)
  assert.equal((await post(withdrawUrl, {})).statusCode, 200)
  assert.equal((await app.inject(own)).json().data.employments[0].requests[0].decision, 'withdrawn')
  await db.financePayslipVerification.update({ where: { sessionId }, data: { expiresAt: new Date(0) } })
  assert.deepEqual((await app.inject(own)).json().data.employments, [])
  person.authority.state.teamIds = []
  assert.equal((await app.inject(own)).statusCode, 403)
})
