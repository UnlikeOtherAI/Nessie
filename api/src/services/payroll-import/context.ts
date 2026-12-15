import { hoursPeriod } from '@nessie/schemas/payroll-import'
import { PayrollTimeRatesSchema } from '@nessie/schemas/finance-payroll-time'
import { latestDays, isoDay } from '../payroll-time/days.js'
import type { Prisma } from '@prisma/client'
import { PayrollCurrencySchema } from '@nessie/schemas/finance-payroll-records'
import { conflict, missing } from '../finance-payroll/records.js'
import type { Context } from './preview.js'

export async function importContext(tx: Prisma.TransactionClient, bookId: string | undefined,
  target: string, selectedEmployer?: string): Promise<Context> {
  if (!bookId) return missing()
  const hoursId = hoursPeriod(target)
  const period = target === 'people' ? null : await tx.payrollPeriod.findFirst({ where:{ bookId,id:hoursId ?? target } })
  if (target !== 'people' && !period) return missing()
  if (period && (period.status !== 'draft' || period.correctsPeriodId)) return conflict()
  const employerId = period ? period.employerId : selectedEmployer
  if (!period && !employerId || period && selectedEmployer) return missing()
  const employer = employerId ? await tx.payrollEmployer.findFirst({ where: { bookId, id: employerId } }) : null
  if (employerId && !employer) return missing()
  const people = await tx.payrollEmployee.findMany({ where:{ bookId,
    employerId: employerId ?? null }, select:{ id:true, employeeNumber:true, uoaSubject:true,
    terms:{ where:{ supersededAt:null, ...(period && { effectiveOn:{ lte:period.endOn } }) }, orderBy:{ effectiveOn:'desc' },
      ...(period && !hoursId && { take:1 }), select:{ id:true,currency:true, effectiveOn:true,
        ...(hoursId && { timeRates:{select:{rates:true}} }) } } } })
  const occupied = hoursId ? await latestDays(tx, { bookId, periodId:hoursId }) : []
  const overlaps = period && !hoursId ? new Set((await tx.payrollEntry.findMany({ where:{ bookId,
    period:{ correctsPeriodId:null, id:{ not:period.id }, startOn:{ lte:period.endOn },endOn:{ gte:period.startOn } } },
    select:{ employeeId:true } })).map(e => e.employeeId)) : new Set<string>()
  return { target, ...(hoursId && period && { hours: {
    start: isoDay(period.startOn), end: isoDay(period.endOn),
    occupied: new Set(occupied.map(d => d.employeeId + ':' + isoDay(d.workedOn))),
  } }), employerId: employer?.id ?? null, country: employer?.country ?? null,
    version:period?.version ?? 0, currency:period ? PayrollCurrencySchema.parse(period.currency) : null,
    people:people.map(({ id, employeeNumber:number, terms, uoaSubject }) => ({ id,number,uoaSubject,
      eligible:!period || (!!terms[0] && terms[0].currency === period.currency &&
        terms[0].effectiveOn <= period.startOn && !overlaps.has(id)),
      ...(hoursId && { hourlyTerms:terms.map(t => ({ id:t.id, start:isoDay(t.effectiveOn), currency:t.currency,
        rates:t.timeRates?.[0] ? PayrollTimeRatesSchema.parse(t.timeRates[0].rates) : null })) }),
      termDates:terms.map(t => t.effectiveOn.toISOString().slice(0,10)) })) }
}
