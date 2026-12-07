import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { accountantPeriod } from '@nessie/schemas/finance-cash-reports'
import { PAYROLL_PRECISION, PayrollCurrencySchema } from '@nessie/schemas/finance-payroll-records'
import { FinanceNativeAccessError } from '../finance-native-access.js'
import { decimalUnits, formatFinanceUnits } from '../finance-money/exact.js'
import { readPayslip, recheckPayrollLimit } from '../finance-payroll/read.js'
import { readablePayslip } from '../finance-payroll/payslip-view.js'
import { missing, periodRecord } from '../finance-payroll/records.js'
import { approvalLimits } from '../payroll-setup/approvals.js'
import type { AddMember } from './spool.js'

export type PayrollSelection = { month: string } | { runId: string }

/** View and export are held by the caller through delivery. Each slip uses its audited download path. */
export async function stagePayrollPapers(db: PrismaClient, actor: AuthorizedActionContext, selection: PayrollSelection,
  add: AddMember) {
  const scope = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }
  const limit = await approvalLimits(db, scope, actor.actor.actorId)
  const visible = limit === null ? {} : { term: { departmentId: { in: limit } } }
  const period = 'month' in selection ? accountantPeriod(selection.month) : null
  const where = 'runId' in selection ? { id: selection.runId }
    : { endOn: { gte: new Date(period!.since), lte: new Date(period!.until) } }
  const runs = await db.payrollPeriod.findMany({ where: { ...where, book: scope, status: 'finalized',
    ...(limit !== null && { entries: { some: visible } }) }, orderBy: [{ endOn: 'asc' }, { id: 'asc' }],
    include: { entries: { where: visible, select: { id: true }, orderBy: { id: 'asc' } } } })
  if ('runId' in selection && !runs.length) return missing()
  const members: Array<{ filename: string; bytes: number; sha256: string }> = []
  const write = async (filename: string, text: string) => {
    const bytes = Buffer.from(text)
    await add(filename, bytes)
    members.push({ filename, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
  }
  const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
  const employees = new Set<string>()
  for (const run of runs) {
    const path = 'payroll/' + run.id + '/'
    const payments = []
    const totals = new Map<string, { kind: string; label: string; units: bigint }>()
    const scale = PAYROLL_PRECISION[PayrollCurrencySchema.parse(run.currency)]
    for (const { id } of run.entries) {
      const slip = await readPayslip(db, actor, id, true)
      employees.add(slip.entry.employeeId)
      payments.push({ employeeNumber: slip.employeeNumber, entryId: id, gross: slip.entry.gross,
        net: slip.entry.net, employerLiability: slip.entry.employerLiability,
        sourceReference: slip.entry.sourceReference })
      await write(path + 'payslips/' + id + '.txt', readablePayslip(slip.view))
      for (const line of slip.entry.lines) {
        const key = JSON.stringify([line.kind, line.label])
        const total = totals.get(key) ?? { kind: line.kind, label: line.label, units: 0n }
        total.units += decimalUnits(line.amount, scale)
        totals.set(key, total)
      }
    }
    const record = periodRecord(run)
    if (limit !== null) record.reason = null
    await write(path + 'payment-list.json', json({ period: record, payments }))
    const items = [...totals.values()].map(({ kind, label, units }) =>
      ({ kind, label, amount: formatFinanceUnits(scale, units) }))
    await write(path + 'totals-by-kind.json', json({ periodId: run.id, currency: run.currency, totals: items }))
  }
  const inventory = { schemaVersion: 1, purpose: 'finalized_payroll_working_papers', scope, selection,
    periodBasis: 'run_end_date', coverage: limit === null ? 'selected_team' : 'authorized_departments',
    runIds: runs.map(run => run.id), members, paymentExecution: false, statutoryFiling: false }
  await add('payroll/manifest.json', Buffer.from(json(inventory)))
  return async () => {
    await recheckPayrollLimit(db, actor, limit)
    const subject = actor.actionContext.uoaIdentity?.subject
    if (subject && employees.size && await db.payrollEmployee.findFirst({ where: { book: scope, uoaSubject: subject,
      id: { in: [...employees] } }, select: { id: true } })) throw new FinanceNativeAccessError('approval_required')
  }
}
