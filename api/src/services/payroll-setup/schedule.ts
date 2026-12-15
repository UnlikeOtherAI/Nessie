import type { PayrollEmployerVersion } from '@prisma/client'
import { EmployerDetailsSchema } from '@nessie/schemas/finance-payroll-setup'

const day = (date: Date) => date.toISOString().slice(0, 10)
const shift = (date: Date, days: number) => new Date(date.getTime() + days * 86400000)
const weekday = (date: Date) => (date.getUTCDay() + 6) % 7
const month = (date: Date, offset: number, dateOfMonth = 1) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, dateOfMonth))

type SuggestedPeriod = { startOn: string; endOn: string; payOn: string; regularPayOn: string }

/** Only suggest dates. Staff check holidays and confirm the tax-effective payday before creating a run. */
export function nextPayrollPeriod(versions: PayrollEmployerVersion[],
  previousEnd: Date | undefined, today: Date): SuggestedPeriod | null {
  if (!versions.length) return null
  const ordered = [...versions].sort((a, b) =>
    b.effectiveOn.getTime() - a.effectiveOn.getTime() || b.revision - a.revision)
  const first = ordered[ordered.length - 1]!.effectiveOn
  const current = new Date(day(today))
  const anchor = previousEnd ? shift(previousEnd, 1) : new Date(Math.max(current.getTime(), first.getTime()))
  let earliestEnd: Date | undefined
  for (const version of ordered) {
    const { frequency, payDay, monthOffset, weekend } = EmployerDetailsSchema.parse(version.details)
    let start: Date, end: Date, regular: Date
    if (frequency === 'monthly') {
      start = month(anchor, previousEnd && anchor.getUTCDate() !== 1 ? 1 : 0)
      end = month(start, 1, 0)
      regular = month(start, monthOffset, Math.min(payDay, month(start, monthOffset + 1, 0).getUTCDate()))
    } else {
      start = shift(anchor, previousEnd ? (7 - weekday(anchor)) % 7 : -weekday(anchor))
      end = shift(start, 6)
      regular = shift(start, payDay - 1)
    }
    const weekDay = weekday(regular)
    let transfer = regular
    if (weekDay >= 5 && weekend !== 'unchanged') transfer = shift(regular, weekend === 'previous' ? 4 - weekDay : 7 - weekDay)
    if (transfer < first && (!earliestEnd || end < earliestEnd)) earliestEnd = end
    if (ordered.find(v => v.effectiveOn <= transfer)?.revision === version.revision) {
      return { startOn: day(start), endOn: day(end), payOn: day(transfer), regularPayOn: day(regular) }
    }
  }
  // An employer can start after its first scheduled payday in the current week or month.
  return !previousEnd && earliestEnd ? nextPayrollPeriod(versions, earliestEnd, today) : null
}
