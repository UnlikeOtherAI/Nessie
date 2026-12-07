import type { PayrollPeriod, Prisma } from '@prisma/client'
import { defaultPayrollSettings, PayrollSettingsSchema } from '@nessie/schemas/finance-payroll-setup'
import { PayrollCurrencySchema, PAYROLL_PRECISION, type PayrollEntry, type PayrollDetail } from '@nessie/schemas/finance-payroll-records'
import { decimalUnits, formatFinanceUnits } from '../finance-money/exact.js'
import { digest, payslip, PayrollError, slipInclude } from './records.js'

function lineKinds(entry: PayrollEntry) {
  return new Map(entry.lines.map(line => {
    const label = line.time?.category ?? line.label
    return [JSON.stringify([line.kind, label]), label]
  }))
}

export async function staleTermEmployees(tx: Prisma.TransactionClient, period: PayrollPeriod,
  entries: Pick<PayrollEntry, 'employeeId' | 'termId'>[]) {
  if (period.status !== 'draft' || period.correctsPeriodId || !entries.length) return []
  const active = await tx.payrollTerm.findMany({ where: { bookId: period.bookId,
    employeeId: { in: entries.map(e => e.employeeId) }, supersededAt: null, effectiveOn: { lte: period.endOn },
  }, orderBy: [{ employeeId: 'asc' }, { effectiveOn: 'desc' }], distinct: ['employeeId'],
  select: { id: true, employeeId: true } })
  const terms = new Map(active.map(term => [term.employeeId, term.id]))
  return entries.filter(entry => entry.termId !== terms.get(entry.employeeId)).map(entry => entry.employeeId)
}

export async function payrollReview(tx: Prisma.TransactionClient, period: PayrollPeriod, entries: PayrollEntry[],
  departments: string[] | null, mayEdit: boolean) {
  const revision = period.settingsRevision
  const row = revision ? await tx.payrollSetupVersion.findUniqueOrThrow({
    where: { bookId_revision: { bookId: period.bookId, revision } },
  }) : null
  const settings = row ? PayrollSettingsSchema.parse(row.settings) : defaultPayrollSettings
  const { differencePercent } = settings
  const review = { differencePercent, regularItems: mayEdit && period.status === 'draft' && !period.correctsPeriodId
    ? settings.regularItems : [], differences: [] as PayrollDetail['differences'] }
  if (!entries.length || period.correctsPeriodId) return review
  const previous = await tx.payrollPeriod.findFirst({ where: { bookId: period.bookId, employerId: period.employerId,
    status: 'finalized', correctsPeriodId: null, currency: period.currency, endOn: { lt: period.startOn } },
    orderBy: [{ endOn: 'desc' }, { startOn: 'desc' }, { id: 'asc' }],
    include: { entries: { where: { employeeId: { in: entries.map(e => e.employeeId) },
      ...(departments !== null && { term: { departmentId: { in: departments } } }) }, include: slipInclude } } })
  if (!previous) return review
  const precision = PAYROLL_PRECISION[PayrollCurrencySchema.parse(period.currency)]
  const current = new Map(entries.map(e => [e.employeeId, e]))
  for (const stored of previous.entries) {
    const slip = payslip(stored, previous)
    if (digest(slip) !== stored.slipDigest) throw new PayrollError('integrity')
    const now = current.get(stored.employeeId)!
    const before = decimalUnits(slip.entry.net, precision)
    const change = decimalUnits(now.net, precision) - before
    const oldKinds = lineKinds(slip.entry), newKinds = lineKinds(now)
    const added = [...newKinds].filter(([key]) => !oldKinds.has(key)).map(([,label]) => label)
    const removed = [...oldKinds].filter(([key]) => !newKinds.has(key)).map(([,label]) => label)
    const magnitude = change < 0n ? -change : change
    if (!added.length && !removed.length && magnitude * 100n <= before * BigInt(differencePercent)) continue
    review.differences.push({ employeeId: stored.employeeId, previousNet: slip.entry.net,
      previousEndOn: previous.endOn.toISOString().slice(0, 10),
      difference: formatFinanceUnits(precision, change), added, removed })
  }
  return review
}
