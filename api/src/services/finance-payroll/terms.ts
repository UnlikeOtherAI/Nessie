import type { PayrollPeriod, PayrollTerm, Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { PayrollDatedTermsImpactSchema, PayrollTermImpactSchema,
  type PayrollCommand } from '@nessie/schemas/finance-payroll-records'
import { FinanceNativeAccessError, protectFinanceNativeAction } from '../finance-native-access.js'
import { payrollVisibilityLimit } from '../payroll-setup/approvals.js'
import { datedPayrollSettings } from '../payroll-setup/settings.js'
import { reviseDraftRoster } from './roster-revisions.js'
import { draftReader, payrollPermissions, payrollRules } from './access.js'
import { conflict, digest, invalid, missing, normalizePay, payslip, periodRecord, slipInclude } from './records.js'
import { dayTerm, latestDays, nextDay } from '../payroll-time/days.js'

type Tx = Prisma.TransactionClient
type TermCommand = Extract<PayrollCommand, { action: 'terms' }>
type CorrectionCommand = Extract<PayrollCommand, { action: 'prepareTermCorrection' }>

export async function saveTerms(tx: Tx, bookId: string, actorId: string, command: TermCommand) {
  const { employeeId, currency, jobTitle, country, frequency, replacesTermId, reason } = command
  const person = await tx.payrollEmployee.findFirst({ where: { bookId, id: employeeId }, include: { employer: true } })
  if (!person || (person.employer && person.employer.country !== country)) return invalid()
  const effectiveOn = new Date(command.effectiveOn)
  const active = { bookId, employeeId, supersededAt: null }
  const previous = await tx.payrollTerm.findFirst({ where: { ...active,
    ...(replacesTermId ? { id: replacesTermId } : { effectiveOn: { lte: effectiveOn } }),
  }, orderBy: { effectiveOn: 'desc' }, include: { timeRates: true } })
  if (replacesTermId && (!previous || !reason || previous.currency !== currency || previous.country !== country))
    return conflict()
  if (!replacesTermId && previous?.effectiveOn.getTime() === effectiveOn.getTime()) return conflict()
  const correction = replacesTermId && previous
    ? await correctionImpact(tx, previous, effectiveOn, ['approved', 'finalized']) : []
  if (correction.some(p => p.status === 'approved')) return conflict()
  const departmentId = command.departmentId === undefined ? previous?.departmentId : command.departmentId
  if (departmentId && (!person.employer || !await tx.payrollDepartment.findFirst({ where: {
    id: departmentId, bookId, employerId: person.employer.id,
    ...(departmentId !== previous?.departmentId && { archived: false }),
  } }))) return missing()
  const firstAffectedDay = previous && replacesTermId && previous.effectiveOn < effectiveOn
    ? previous.effectiveOn : effectiveOn
  const { where, workedOn } = await termsInterval(tx, bookId, employeeId, firstAffectedDay, replacesTermId)
  if (!replacesTermId && await tx.payrollPeriod.findFirst({ where: { ...where,
    status: { in: ['approved', 'finalized'] } }, select: { id: true } })) return conflict()

  const basePay = normalizePay(currency, command.basePay)
  if (replacesTermId) await tx.payrollTerm.update({ where: { id: replacesTermId }, data: { supersededAt: new Date() } })
  const term = await tx.payrollTerm.create({ data: { bookId, employeeId, departmentId, effectiveOn,
    currency, jobTitle, country, frequency, basePay, replacesTermId, reason,
    affectedPeriodIds: correction.map(p => p.id) } })
  const rates = previous?.timeRates[0]
  if (replacesTermId && rates && previous?.currency === currency) await tx.payrollTimeRate.create({
    data: { termId: term.id, bookId, employeeId, rates: rates.rates as Prisma.InputJsonValue },
  })

  // Preserve the original day revisions while invalidating draft approvals and entries.
  const drafts = await tx.payrollPeriod.findMany({ where: { ...where, status: 'draft' } })
  for (const draft of drafts) {
    const days = await latestDays(tx, { bookId, periodId: draft.id, employeeId, workedOn })
    const former = await tx.payrollTerm.findMany({
      where: { bookId, employeeId, id: { in: days.map(day => day.termId) } },
      select: { id: true, departmentId: true } })
    const departments = new Map(former.map(t => [t.id, t.departmentId]))
    for (const day of days) {
      const replacement = await dayTerm(tx, draft, employeeId, day.workedOn)
      if (replacement.departmentId !== departments.get(day.termId)) return conflict()
      if (replacement.id !== day.termId) await nextDay(tx, day, 'entered', actorId, replacement.id)
    }
  }
  await reviseDraftRoster(tx, actorId, term, person.employerId, firstAffectedDay)
  return term.id
}

async function termsInterval(tx: Tx, bookId: string, employeeId: string, effectiveOn: Date, excludes?: string) {
  const next = await tx.payrollTerm.findFirst({ where: { bookId, employeeId, supersededAt: null,
    effectiveOn: { gt: effectiveOn }, ...(excludes && { id: { not: excludes } }) },
    orderBy: { effectiveOn: 'asc' }, select: { effectiveOn: true } })
  const workedOn = { gte: effectiveOn, ...(next && { lt: next.effectiveOn }) }
  const where = { bookId, correctsPeriodId: null, endOn: { gte: effectiveOn },
    ...(next && { startOn: { lt: next.effectiveOn } }), OR: [
      { entries: { some: { employeeId } } }, { days: { some: { employeeId, workedOn } } },
    ] } satisfies Prisma.PayrollPeriodWhereInput
  return { where, workedOn }
}

export async function createPayrollCorrection(tx: Tx, period: PayrollPeriod, reason: string) {
  if (period.status !== 'finalized') return conflict()
  const { bookId } = period
  const existing = await tx.payrollPeriod.findFirst({ where: { bookId, correctsPeriodId: period.id, status: { in: ['draft', 'approved'] } },
    orderBy: { id: 'asc' }, select: { id: true } })
  if (existing) return existing.id
  const { revision: settingsRevision, settings } = await datedPayrollSettings(tx, bookId, period.payOn)
  return (await tx.payrollPeriod.create({ data: { bookId, employerId: period.employerId, settingsRevision,
    secondApprover: settings.secondApprover, correctsPeriodId: period.id, reason,
    currency: period.currency, startOn: period.startOn, endOn: period.endOn,
    payOn: period.payOn, taxPayOn: period.taxPayOn } })).id
}

async function correctionImpact(tx: Tx, term: PayrollTerm, effectiveOn: Date, statuses: string[]) {
  const { bookId, employeeId } = term
  const earlier = await tx.payrollTerm.findFirst({ where: { bookId, employeeId, supersededAt: null,
    effectiveOn: { lt: term.effectiveOn } }, orderBy: { effectiveOn: 'desc' }, select: { effectiveOn: true } })
  const { workedOn } = await termsInterval(tx, bookId, employeeId, term.effectiveOn)
  if ((earlier && effectiveOn <= earlier.effectiveOn) || (workedOn.lt && effectiveOn >= workedOn.lt))
    return conflict()
  const pinnedTerm = { effectiveOn: term.effectiveOn }
  return tx.payrollPeriod.findMany({ where: { bookId, correctsPeriodId: null, status: { in: statuses }, OR: [
    { id: { in: term.affectedPeriodIds } },
    { entries: { some: { employeeId, term: pinnedTerm } } },
    { AND: [{ entries: { some: { employeeId } } }, { days: { some: { employeeId, term: pinnedTerm, state: 'approved' } } }] },
    ...(effectiveOn < term.effectiveOn ? [{ endOn: { gte: effectiveOn }, startOn: { lt: term.effectiveOn },
      OR: [{ entries: { some: { employeeId } } },
        { days: { some: { employeeId, workedOn: { gte: effectiveOn, lt: term.effectiveOn } } } }] }] : []),
  ] }, orderBy: [{ startOn: 'asc' }, { id: 'asc' }] })
}

async function linkedCorrection(tx: Tx, period: PayrollPeriod, termId: string) {
  const previous = await tx.payrollMutation.findFirst({ where: { bookId: period.bookId, action: 'prepareTermCorrection',
    AND: [{ command: { path: ['termId'], equals: termId } }, { command: { path: ['periodId'], equals: period.id } }],
  }, select: { resultId: true } })
  return previous?.resultId ?? null
}

export async function prepareTermCorrection(tx: Tx, period: PayrollPeriod, command: CorrectionCommand) {
  const { bookId } = period
  const { employeeId, termId } = command
  const term = await tx.payrollTerm.findFirst({ where: { bookId, employeeId, id: termId, supersededAt: null,
    replacesTermId: { not: null } }, select: { reason: true, affectedPeriodIds: true } })
  if (!term?.reason || period.status !== 'finalized') return conflict()
  if (!term.affectedPeriodIds.includes(period.id)) return missing()
  const entry = await tx.payrollEntry.findUnique({
    where: { bookId_periodId_employeeId: { bookId, periodId: period.id, employeeId } }, include: slipInclude,
  })
  if (!entry?.slipDigest || entry.slipDigest !== digest(payslip(entry, period))) return conflict()
  return await linkedCorrection(tx, period, termId) ?? createPayrollCorrection(tx, period, term.reason)
}

export function readDatedTermsImpact(db: PrismaClient, actor: AuthorizedActionContext, employeeId: string,
  effectiveOn: string) {
  return protectImpact(db, actor, async (tx, book, drafts) => {
    const employee = await tx.payrollEmployee.findFirst({ where: { book, id: employeeId }, select: { bookId: true } })
    if (!employee) return missing()
    const { where } = await termsInterval(tx, employee.bookId, employeeId, new Date(effectiveOn))
    const periods = await tx.payrollPeriod.findMany({ where: { ...where, ...(!drafts && { status: 'finalized' }) },
      orderBy: [{ startOn: 'asc' }, { id: 'asc' }] })
    return PayrollDatedTermsImpactSchema.parse({ employeeId, effectiveOn, periods: periods.map(periodRecord) })
  })
}

export function readTermImpact(db: PrismaClient, actor: AuthorizedActionContext, employeeId: string, termId: string,
  effectiveOn?: string) {
  return protectImpact(db, actor, async (tx, book, drafts) => {
    const term = await tx.payrollTerm.findFirst({ where: { employee: { book }, employeeId, id: termId,
      ...(effectiveOn && { supersededAt: null }) } })
    if (!term) return missing()
    const statuses = drafts ? ['approved', 'finalized'] : ['finalized']
    const periods = effectiveOn ? await correctionImpact(tx, term, new Date(effectiveOn), statuses)
      : await tx.payrollPeriod.findMany({ where: { bookId: term.bookId, id: { in: term.affectedPeriodIds },
        status: { in: statuses } }, orderBy: [{ startOn: 'asc' }, { id: 'asc' }] })
    return PayrollTermImpactSchema.parse({ employeeId, termId, periods: await Promise.all(periods.map(async period => ({
      ...periodRecord(period), correctionId: !effectiveOn && drafts ? await linkedCorrection(tx, period, termId) : null,
    }))) })
  })
}

type BookScope = { organizationId: string; teamId: string }
async function protectImpact<T>(db: PrismaClient, actor: AuthorizedActionContext,
  read: (tx: Tx, book: BookScope, drafts: boolean) => Promise<T>) {
  const book = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }
  const grants = await payrollPermissions(db, actor)
  const drafts = draftReader(grants)
  const requirements = [payrollRules.peopleView, payrollRules.runView, ...(drafts ? [payrollRules[drafts]] : [])]
  const check = async (tx: Tx) => {
    if (await payrollVisibilityLimit(tx, book, actor.actor.actorId, !drafts) !== null) throw new FinanceNativeAccessError('policy_denied')
  }
  return protectFinanceNativeAction(db, actor, requirements, async () => {
    const result = await db.$transaction(async tx => {
      await check(tx)
      return read(tx, book, !!drafts)
    }, { isolationLevel: 'RepeatableRead' })
    await check(db)
    return result
  })
}
