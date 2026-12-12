import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import type { PayrollCommand } from '@nessie/schemas/finance-payroll-records'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { payrollRules } from '../src/services/finance-payroll/access.js'
import { applyPayrollCommand } from '../src/services/finance-payroll/command.js'
import { registerFinanceCashReportRoutes } from '../src/routes/finance-cash-reports.js'
import { registerPayrollRoutes } from '../src/routes/finance-payroll.js'
import type { RouteDeps } from '../src/routes/types.js'
import { admitLocalFinanceHuman, createFinanceHumanAuthority } from './finance-authority.fixture.js'

export const base = '/api/v1/finance/payroll'
const sourceReference = 'Payroll provider statement 24'
export const lines = [{ kind: 'earning', label: 'Base pay', amount: '9007199254740993.15' },
  { kind: 'deduction', label: 'Withholding', amount: '0.10' }, { kind: 'employerLiability', label: 'Insurance',
    amount: '0.25' }] as const
export const dates = { startOn: '2027-01-01', endOn: '2027-01-31', payOn: '2027-02-05', taxPayOn: '2027-02-06', currency: 'GBP' } as const
export const requireDb = process.env.DATABASE_URL ? test : test.skip
type PayrollFixtureOptions = { signed?: boolean; workingPapers?: boolean }
export async function setup(t: TestContext, { signed = false, workingPapers = false }: PayrollFixtureOptions = {}) {
  const db = new PrismaClient()
  const org = await db.organization.create({ data: signed ? {externalOrgId: randomUUID()} : {} })
  const project = await db.project.create({ data: { organizationId: org.id, name: 'Payroll verification' } })
  const addTeam = () => db.team.create({ data: { projectId: project.id,
    ...(signed && {externalOrgId:org.externalOrgId,externalTeamId:randomUUID()}) } })
  const team = await addTeam()
  const authorities: Awaited<ReturnType<typeof createFinanceHumanAuthority>>[] = []
  t.after(async () => {
    try { await Promise.all(authorities.map(authority => authority.close())) } finally { await db.$disconnect() }
  })
  const addActor = async (keys: (keyof typeof payrollRules)[], teamId = team.id) => {
    const person = await db.user.create({ data: { superAdmin: true, ...(signed && {uoaSub:randomUUID()}) } })
    await db.teamMember.create({ data: { teamId, userId: person.id } })
    await db.organizationMember.create({ data: { organizationId: org.id, userId: person.id, role: 'owner' } })
    for (const key of keys) await createPolicyRule(db, { ...payrollRules[key], organizationId: org.id,
      scope: 'team', scopeId: teamId, effect: 'allow', createdBy: person.id, bindings: [{ actorType: 'user',
        actorId: person.id }] })
    const selected = signed && teamId !== team.id
      ? await db.team.findUniqueOrThrow({ where: { id: teamId } }) : team
    const source = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user',
      actorId: person.id },
      tenant: { organizationId: org.id, teamId }, actionContext: { requestId: randomUUID(),
        ...(signed && {sessionId: randomUUID(), uoaIdentity:{ subject:person.uoaSub!, organizationId:org.externalOrgId!,
          teamId:selected.externalTeamId!, tokenVersion:1 }}) } })
    if (!signed) return admitLocalFinanceHuman(db, source)
    const authority = await createFinanceHumanAuthority(db, source, [selected.externalTeamId!])
    authorities.push(authority)
    return authority.admit()
  }
  const manager = await addActor(workingPapers ? ['runView', 'runExport']
    : Object.keys(payrollRules) as (keyof typeof payrollRules)[])
  const book = await db.payrollBook.create({ data: { organizationId: org.id, teamId: team.id } })
  const { id: employerId } = await db.payrollEmployer.create({ data: { bookId: book.id, country: 'GB', versions: {
    create: { revision: 1, effectiveOn: new Date('2026-01-01'), details: { legalName: 'Test employer', registration: '',
      provider: '', bankFormat: '', frequency: 'monthly', payDay: 31, monthOffset: 0, weekend: 'previous' } },
  } } })
  const session = { actor: manager }
  const app = Fastify()
  t.after(() => app.close())
  const deps = { prisma: db, requireActorContext: () => session.actor, requireUserActor: () => true,
    parseHeaderValue: (value: string) => value, isJsonContentType: () => true,
      allowedCorsOrigins: new Set(['https://test.nessie.test']),
    config: { mode: 'local' } } as unknown as RouteDeps
  registerPayrollRoutes(app, deps)
  if (workingPapers) registerFinanceCashReportRoutes(app, deps)
  const post = (command: PayrollCommand, key = randomUUID()) => app.inject({ method: 'POST', url: base + '/commands',
    payload: { key, command }, headers: { origin: 'https://test.nessie.test' } })
  const write = async (command: PayrollCommand, key = randomUUID()) => {
    const response = await post(command, key)
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().data.key, key)
    return response.json().data.id as string
  }
  const seed = (command: PayrollCommand) => db.$transaction(tx =>
    applyPayrollCommand(tx, book.id, manager.actor.actorId, command))
  const draft = async (departmentId: string | null = null,
    create: (command: PayrollCommand) => Promise<string> = write) => {
    const employeeId = await create({ action: 'employee', employerId, employeeNumber: 'EMP-42', payslipName: 'Rowan Reed' })
    const termId = await create({ action: 'terms', employeeId, departmentId, effectiveOn: dates.startOn, jobTitle: 'Welder',
      country: 'GB', currency: 'GBP', frequency: 'monthly', basePay: '5123.12' })
    const periodId = await create({ action: 'period', employerId, ...dates })
    const entry = { action: 'entry' as const, periodId, employeeId, lines: [...lines], sourceReference, version: 1 }
    return { employeeId, periodId, termId, entry }
  }
  return { db, org, team, manager, authorities, book, employerId, app, addTeam, addActor,
    session, post, write, draft, seed }
}
