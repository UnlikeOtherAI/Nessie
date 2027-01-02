import type { FinanceComplianceObligation, FinanceEntity, Prisma } from '@prisma/client'
import type { GbVatSchedule } from '@nessie/schemas/finance-compliance'
import {
  computeNextReminderAt, DEFAULT_REMINDER_DAYS, deriveObligationStatus, FinanceComplianceError,
  normalizeReminderDays, toIsoDateString,
} from './serializers.js'

// Switch only untouched estimates. Keep the period of every filing, reminder
// already delivered, manual adjustment and register-sourced date intact.
export async function resolveGbSchedule(
  tx: Prisma.TransactionClient, entity: FinanceEntity, taxYear: number, choice?: GbVatSchedule,
): Promise<GbVatSchedule | undefined> {
  if (entity.countryCode !== 'GB' || !entity.vatRegistered) {
    if (choice) throw new FinanceComplianceError('invalid', 'not_uk_vat_registered')
    return undefined
  }
  const where = {
    organizationId: entity.organizationId, teamId: entity.teamId, entityId: entity.id,
    obligationCode: 'gb_vat_mtd', periodKey: { startsWith: taxYear + '-' },
  }
  const rows = await tx.financeComplianceObligation.findMany({ where, orderBy: { periodKey: 'asc' } })
  const first = rows[0]
  if (!first) {
    if (!choice) throw new FinanceComplianceError('invalid', 'gb_vat_schedule_required')
    return choice
  }
  const schedule = first.cadence === 'monthly' ? 'monthly'
    : (['jan', 'feb', 'mar'] as const)[(Number(first.periodEnd?.slice(5, 7)) - 1) % 3]
  if (!choice || choice === schedule) return schedule
  const linkedPayment = await tx.financeComplianceObligation.findFirst({
    where: { ...where, obligationCode: 'gb_vat_payment' }, select: { id: true },
  })
  if (linkedPayment || rows.some(row => row.source !== 'statutory_seed' || row.adjustedBy || row.submittedAt
    || row.status === 'submitted' || row.status === 'dismissed' || row.lastRemindedAt
    || row.notes || row.submissionReference || row.adjustmentReason
    || normalizeReminderDays(row.reminderDaysBefore).join() !== DEFAULT_REMINDER_DAYS.join()
    || row.dueDate !== row.statutoryDueDate
    || (row.title !== 'UK VAT return (estimated) · ' + row.periodStart + ' – ' + row.periodEnd
      && row.title !== 'MTD VAT Return (9-Box) (' + row.periodKey + ')'))) {
    throw new FinanceComplianceError('conflict', 'gb_vat_schedule_in_use')
  }
  // Stagger changes reuse the same quarterly keys. A frequency change needs a
  // different set of keys. Only discard unmodified estimates in this transaction.
  if (choice === 'manual' || choice === 'monthly' || schedule === 'monthly') {
    await tx.financeComplianceObligation.deleteMany({ where })
  }
  return choice
}

export async function syncGbVatPaymentReminder(
  tx: Prisma.TransactionClient, filing: FinanceComplianceObligation, pending: boolean, now: Date, zone: string,
) {
  const { organizationId, teamId, entityId, periodKey, periodStart, periodEnd, cadence, dueDate } = filing
  const obligationCode = 'gb_vat_payment'
  const where = { organizationId, teamId, entityId, periodKey, obligationCode }
  if (!pending) {
    // A correction from payable to nil can retire an open reminder, never
    // manufacture a payment date or erase a recorded payment.
    await tx.financeComplianceObligation.updateMany({
      where: { ...where, status: { in: ['upcoming', 'due_soon', 'overdue'] } },
      data: { status: 'dismissed', nextReminderAt: null },
    })
    return
  }
  const prior = await tx.financeComplianceObligation.findFirst({ where })
  if (prior) {
    if (prior.status === 'dismissed') {
      await tx.financeComplianceObligation.update({
        where: { id: prior.id }, data: {
          status: deriveObligationStatus('upcoming', prior.dueDate, toIsoDateString(now, zone)),
          nextReminderAt: computeNextReminderAt(
            prior.dueDate, normalizeReminderDays(prior.reminderDaysBefore), now, zone,
          ),
        },
      })
    }
    return
  }
  const days = normalizeReminderDays(filing.reminderDaysBefore)
  const status = deriveObligationStatus('upcoming', dueDate, toIsoDateString(now, zone))
  await tx.financeComplianceObligation.create({
    data: {
      organizationId, teamId, entityId, obligationCode, periodKey, periodStart, periodEnd, cadence,
      title: 'UK VAT payment · ' + (periodEnd ?? periodKey), category: 'vat', authority: 'HMRC',
      exportFormat: 'none', source: 'manual', status, dueDate, statutoryDueDate: filing.statutoryDueDate,
      adjustedBy: filing.adjustedBy, adjustmentReason: filing.adjustmentReason,
      reminderDaysBefore: days, nextReminderAt: computeNextReminderAt(dueDate, days, now, zone),
    },
  })
}
