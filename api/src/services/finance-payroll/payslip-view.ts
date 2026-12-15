import type { PrismaClient } from '@prisma/client'
import { PayrollPayslipViewSchema, type PayrollPayslip,
  type PayrollPayslipView } from '@nessie/schemas/finance-payroll-records'
import { EmployerDetailsSchema } from '@nessie/schemas/finance-payroll-setup'

export async function payslipView(db: Pick<PrismaClient, 'payrollEmployerVersion' | 'payrollSlipName'>, slip: PayrollPayslip,
  book: { organizationId: string; teamId: string }) {
  const { period, term, entry } = slip
  const [employer, worker] = await Promise.all([period.employerId ? db.payrollEmployerVersion.findFirst({
    where: { employerId: period.employerId, employer: { book },
      effectiveOn: { lte: new Date(period.payOn) } },
    orderBy: [{ effectiveOn: 'desc' }, { revision: 'desc' }],
    select: { details: true },
  }) : null, db.payrollSlipName.findFirst({
    where: { entryId: entry.id, entry: { period: { book } } },
    select: { workerName: true },
  })])
  const details = EmployerDetailsSchema.safeParse(employer?.details)
  return PayrollPayslipViewSchema.parse({
    employer: details.success ? details.data.legalName : null, workerName: worker?.workerName ?? null,
    employeeNumber: slip.employeeNumber, jobTitle: term.jobTitle, startOn: period.startOn,
    endOn: period.endOn, payOn: period.payOn, currency: period.currency, adjustment: !!period.correctsPeriodId,
    basis: slip.basis, gross: entry.gross, net: entry.net, employerLiability: entry.employerLiability,
    lines: entry.lines.map(({ kind, label, amount }) => ({ kind, label, amount })),
  })
}

export function readablePayslip(slip: PayrollPayslipView) {
  const money = (amount: string) => amount + ' ' + slip.currency
  const rows = [slip.adjustment ? 'Payroll adjustment' : 'Payslip', '', 'Pay received  ' + money(slip.net), '',
    ...(slip.employer ? ['Employer  ' + slip.employer] : []),
    ...(slip.workerName ? ['Name on payslip  ' + slip.workerName] : []), 'Pay number  ' + slip.employeeNumber,
    'Job title  ' + slip.jobTitle, 'Pay period  ' + slip.startOn + ' to ' + slip.endOn, 'Pay day  ' + slip.payOn,
    'Pay before deductions  ' + money(slip.gross)]
  for (const [kind, title] of [['earning', 'Earned'], ['deduction', 'Deducted'],
    ['employerLiability', 'Paid by the employer']] as const) {
    const lines = slip.lines.filter(line => line.kind === kind)
    if (lines.length) rows.push('', title, ...lines.map(line => line.label + '  ' + money(line.amount)))
  }
  rows.push('', { staff_entered: 'Amounts entered by payroll staff.', provider_import: 'Amounts from the payroll provider.',
    calculated: 'Amounts calculated by Nessie.' }[slip.basis], '')
  return rows.join('\n')
}
