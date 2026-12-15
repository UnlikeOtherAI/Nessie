import type { Prisma, PrismaClient } from '@prisma/client'
import { PayrollTimePageSchema, PayrollTimeRatesSchema } from '@nessie/schemas/finance-payroll-time'
import { payrollVisibilityLimit } from '../payroll-setup/approvals.js'
import { includesTimeDay, periodTimeTerms } from './scope.js'
import { missing } from '../finance-payroll/records.js'
import { isoDay, latestDays, timeHours, timeLeave } from './days.js'

export type TimeScope = { organizationId: string; teamId: string }
export type TimeQuery = { period?: string; person?: string; department?: string }
export type TimeViewer = {
  scope: TimeScope
  actorId: string
  subject?: string
  manager: boolean
  employees?: Prisma.PayrollEmployeeWhereInput
}

export async function readTime(db: PrismaClient, viewer: TimeViewer, query: TimeQuery) {
  return db.$transaction(
    async (tx) => {
      const { scope: book, subject, manager } = viewer
      const limits = subject === undefined ? await payrollVisibilityLimit(tx, book, viewer.actorId, true) : null
      const departments = query.department
        ? limits === null || limits.includes(query.department) ? [query.department] : []
        : limits
      const where: Prisma.PayrollEmployeeWhereInput = {
        AND: [
          viewer.employees ?? {},
          {
            book,
            ...(subject !== undefined && {
              uoaSubject: subject,
              terms: { some: { timeRates: { some: {} } } },
            }),
          },
        ],
      }
      const employees = await tx.payrollEmployee.findMany({
        where: { AND: [where, ...(query.person ? [{ id: query.person }] : [])] },
        select: {
          id: true,
          employeeNumber: true,
          employerId: true,
          terms: {
            select: { id: true, departmentId: true, effectiveOn: true, supersededAt: true, replacesTermId: true,
              currency: true, timeRates: { select: { rates: true } } },
            orderBy: { effectiveOn: 'desc' },
          },
        },
        orderBy: { employeeNumber: 'asc' },
      })
      if (query.person && !employees.length) return missing()
      const candidates = await tx.payrollPeriod.findMany({
        where: { book, correctsPeriodId: null, employerId: { not: null } },
        orderBy: [{ startOn: 'desc' }, { id: 'asc' }],
      })
      const employeeIds = employees.map(e => e.id)
      const locked = { status: { in: ['approved', 'finalized'] }, book, correctsPeriodId: null }
      const pins = employees.some(e => e.terms.some(t => t.supersededAt)) ? [
        ...await tx.payrollEntry.findMany({ where: { employeeId: { in: employeeIds }, period: locked },
          select: { periodId: true, termId: true } }),
        ...await tx.payrollTimeDay.findMany({ where: { employeeId: { in: employeeIds }, period: locked, state: 'approved' },
          select: { periodId: true, termId: true }, distinct: ['periodId', 'termId'] }),
      ] : []
      const pinned = new Map<string, Set<string>>()
      for (const pin of pins) {
        const ids = pinned.get(pin.periodId) ?? new Set<string>()
        ids.add(pin.termId)
        pinned.set(pin.periodId, ids)
      }
      function termsFor(employee: (typeof employees)[number], period: (typeof candidates)[number]) {
        const ids = pinned.get(period.id)
        const replacements = new Set(employee.terms.filter(t => ids?.has(t.id)).map(t => t.id))
        for (const term of employee.terms) {
          let version = term
          while (version.replacesTermId) {
            if (ids?.has(version.replacesTermId)) replacements.add(term.id)
            const previous = employee.terms.find(t => t.id === version.replacesTermId)
            if (!previous) break
            version = previous
          }
        }
        const terms = employee.terms.filter(t => ids?.has(t.id) || (!t.supersededAt && !replacements.has(t.id)))
        return periodTimeTerms({ ...employee, terms }, period, departments, subject !== undefined)
      }
      const periods = candidates.filter(p =>
        (departments === null && subject === undefined && !query.person) ||
        employees.some(e => termsFor(e, p).length))
      const period = query.period
        ? periods.find((p) => p.id === query.period)
        : (periods.find((p) => p.status === 'draft') ?? periods[0])
      if (query.period && !period) return missing()
      if (query.person && !period)
        return missing()
      const people = employees.map(e => ({
        ...e, terms: period ? termsFor(e, period) : [],
      })).filter(e => e.terms.length > 0)
      const days = period
        ? await latestDays(tx, {
            bookId: period.bookId,
            periodId: period.id,
            employeeId: { in: people.map((e) => e.id) },
          })
        : []
      const range = (p: (typeof periods)[number]) => ({
        id: p.id,
        startOn: isoDay(p.startOn),
        endOn: isoDay(p.endOn),
      })
      return PayrollTimePageSchema.parse({
        ...book,
        own: subject !== undefined,
        manager: manager && limits === null,
        periods: periods.map(range),
        period: period
          ? {
              ...range(period),
              currency: period.currency,
              version: period.version,
              locked: period.status !== 'draft',
            }
          : null,
        people: people
          .map((e) => ({
            id: e.id,
            number: e.employeeNumber,
            terms: e.terms
              .map((t) => ({
                id: t.id,
                effectiveOn: isoDay(t.effectiveOn),
                until: t.until && isoDay(t.until),
                rates: t.timeRates[0] ? PayrollTimeRatesSchema.parse(t.timeRates[0].rates) : null,
              })),
            days: days
              .filter((d) => d.employeeId === e.id && includesTimeDay(e.terms, d))
              .map((day) => {
                const leave = timeLeave(day)
                return {
                  date: isoDay(day.workedOn),
                  termId: day.termId,
                  hours: timeHours(day),
                  state: day.state,
                  changedAt: day.changedAt.toISOString(),
                  leave: leave && {
                    ...leave,
                    reason: manager && limits === null ? leave.reason : null,
                    entitlementDays: (manager && limits === null) || subject ? leave.entitlementDays : null,
                  },
                }
              }),
          })),
      })
    },
    { isolationLevel: 'RepeatableRead' },
  )
}
