import type { Prisma, PrismaClient } from '@prisma/client'
import { PayrollTimePageSchema, PayrollTimeRatesSchema } from '@nessie/schemas/finance-payroll-time'
import { missing } from '../finance-payroll/records.js'
import { isoDay, latestDays, timeHours, timeLeave } from './days.js'

export type TimeScope = { organizationId: string; teamId: string }
export type TimeQuery = { period?: string; person?: string; department?: string }
export type TimeViewer = {
  scope: TimeScope
  subject?: string
  manager: boolean
  employees?: Prisma.PayrollEmployeeWhereInput
}

export async function readTime(db: PrismaClient, viewer: TimeViewer, query: TimeQuery) {
  return db.$transaction(
    async (tx) => {
      const { scope: book, subject, manager } = viewer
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
          terms: {
            select: { id: true, effectiveOn: true, currency: true, timeRates: { select: { rates: true } } },
            orderBy: { effectiveOn: 'desc' },
          },
        },
        orderBy: { employeeNumber: 'asc' },
      })
      if (query.person && !employees.length) return missing()
      const periods = await tx.payrollPeriod.findMany({
        where: {
          book,
          correctsPeriodId: null,
          ...(subject !== undefined && {
            OR: employees.flatMap((e) =>
              e.terms
                .filter((t) => t.timeRates.length)
                .map((t) => ({ currency: t.currency, endOn: { gte: t.effectiveOn } })),
            ),
          }),
        },
        orderBy: [{ startOn: 'desc' }, { id: 'asc' }],
      })
      const period = query.period
        ? periods.find((p) => p.id === query.period)
        : (periods.find((p) => p.status === 'draft') ?? periods[0])
      if (query.period && !period) return missing()
      const days = period
        ? await latestDays(tx, {
            bookId: period.bookId,
            periodId: period.id,
            employeeId: { in: employees.map((e) => e.id) },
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
        manager,
        periods: periods.map(range),
        period: period
          ? {
              ...range(period),
              currency: period.currency,
              version: period.version,
              locked: period.status !== 'draft',
            }
          : null,
        people: employees
          .filter(
            (e) =>
              period && e.terms.some((t) => t.currency === period.currency && t.effectiveOn <= period.endOn),
          )
          .map((e) => ({
            id: e.id,
            number: e.employeeNumber,
            terms: e.terms
              .filter((t) => t.currency === period!.currency && t.effectiveOn <= period!.endOn)
              .map((t) => ({
                id: t.id,
                effectiveOn: isoDay(t.effectiveOn),
                rates: t.timeRates[0] ? PayrollTimeRatesSchema.parse(t.timeRates[0].rates) : null,
              })),
            days: days
              .filter((d) => d.employeeId === e.id)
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
                    reason: manager ? leave.reason : null,
                    entitlementDays: manager || subject ? leave.entitlementDays : null,
                  },
                }
              }),
          })),
      })
    },
    { isolationLevel: 'RepeatableRead' },
  )
}
