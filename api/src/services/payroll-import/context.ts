import type { Prisma } from '@prisma/client'
import { PayrollCurrencySchema } from '@nessie/schemas/finance-payroll-records'
import { conflict, missing } from '../finance-payroll/records.js'
import type { Context } from './preview.js'

export async function importContext(tx: Prisma.TransactionClient,
  bookId: string | undefined, target: string): Promise<Context> {
  if (!bookId) {
    if (target !== 'people') return missing()
    return { target, people:[], currency:null, version:0 }
  }
  const period = target === 'people' ? null : await tx.payrollPeriod.findFirst({ where:{ bookId,id:target } })
  if (target !== 'people' && !period) return missing()
  if (period && (period.status !== 'draft' || period.correctsPeriodId)) return conflict()
  const people = await tx.payrollEmployee.findMany({ where:{ bookId }, select:{ id:true, employeeNumber:true,
    terms:{ where:period ? { effectiveOn:{ lte:period.endOn } } : {}, orderBy:{ effectiveOn:'desc' },
      ...(period && { take:1 }), select:{ currency:true, effectiveOn:true } } } })
  const overlaps = period ? new Set((await tx.payrollEntry.findMany({ where:{ bookId,
    period:{ correctsPeriodId:null, id:{ not:period.id }, startOn:{ lte:period.endOn },endOn:{ gte:period.startOn } } },
    select:{ employeeId:true } })).map(e => e.employeeId)) : new Set<string>()
  return { target, version:period?.version ?? 0, currency:period ? PayrollCurrencySchema.parse(period.currency) : null,
    people:people.map(({ id, employeeNumber:number, terms }) => ({ id,number,
      eligible:!period || (!!terms[0] && terms[0].currency === period.currency &&
        terms[0].effectiveOn <= period.startOn && !overlaps.has(id)),
      termDates:terms.map(t => t.effectiveOn.toISOString().slice(0,10)) })) }
}
