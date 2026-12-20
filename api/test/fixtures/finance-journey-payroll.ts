import { randomUUID } from 'node:crypto'
import type { PayrollCommand } from '@nessie/schemas/finance-payroll-records'
import { createFinanceHumanAuthority } from '../finance-authority.fixture.js'
import type { createFinanceClientFixture } from '../finance-clients-fixture.js'
import { applyPayrollCommand } from '../../src/services/finance-payroll/command.js'
import { savePayrollSetup } from '../../src/services/payroll-setup/settings.js'

type Fixture = Awaited<ReturnType<typeof createFinanceClientFixture>>

export async function createJourneyEmployee(f: Fixture) {
  const user = await f.prisma.user.create({ data: { uoaSub: 'finance-fixture-employee-' + randomUUID() } })
  return { userId: user.id, human: await createJourneyEmployeeAuthority(f, user.id, user.uoaSub!) }
}

export async function createJourneyEmployeeAuthority(f: Fixture, userId: string, subject: string) {
  const original = { ...f.state.actor, actor: { ...f.state.actor.actor, actorId: userId },
    actionContext: { requestId: randomUUID(), uoaIdentity: { ...f.human.identity, subject } } }
  return createFinanceHumanAuthority(f.prisma, original, [f.team.externalTeamId!], 2 * 60 * 60)
}

export async function seedJourneyPayroll(f: Fixture, employee: Awaited<ReturnType<typeof createJourneyEmployee>>) {
  const operator = f.state.actor
  const { id: employerId } = await savePayrollSetup(f.prisma, operator, randomUUID(), {
    action: 'employer', country: 'GB', effectiveOn: '2026-01-01',
    details: { legalName: 'Harbour Works Ltd', registration: 'GB fixture', provider: '', bankFormat: '',
      frequency: 'monthly', payDay: 28, monthOffset: 0, weekend: 'previous' },
  })
  const book = await f.prisma.payrollBook.findUniqueOrThrow({
    where: { organizationId_teamId_entityKey: { organizationId: f.org.id, teamId: f.team.id, entityKey: 'default' } },
  })
  return f.prisma.$transaction(async tx => {
    const write = (command: PayrollCommand) => applyPayrollCommand(tx, book.id, operator.actor.actorId, command)
    const employeeId = await write({ action: 'employee', employerId, employeeNumber: 'DEMO-104', payslipName: 'Morgan Blake',
      uoaSubject: employee.human.identity.subject })
    await write({ action: 'terms', employeeId, effectiveOn: '2026-01-01', jobTitle: 'Studio coordinator',
      country: 'GB', currency: 'GBP', frequency: 'monthly', basePay: '2800.00' })
    const periodId = await write({ action: 'period', employerId, currency: 'GBP',
      startOn: '2026-10-01', endOn: '2026-10-31', payOn: '2026-10-28' })
    await write({ action: 'entry', periodId, employeeId, sourceReference: 'Synthetic October payroll', version: 1,
      lines: [{ kind: 'earning', label: 'Salary', amount: '2800.00' },
        { kind: 'deduction', label: 'Illustrative deduction', amount: '300.00' }] })
    await write({ action: 'approve', periodId, version: 2 })
    await write({ action: 'finalize', periodId, version: 3 })
  })
}
