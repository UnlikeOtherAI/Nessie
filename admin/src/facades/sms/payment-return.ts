import type { SmsNumber } from './contracts'

/** A number payment still waiting for its checkout to finish: bought at the provider only once it is paid. */
const held = (number: Pick<SmsNumber, 'status' | 'operation'>) => number.status === 'setup'
  && number.operation?.kind === 'acquire' && number.operation.state === 'awaiting_payment'

/**
 * Where a return from a number's subscription checkout continues: the Add number payment step for the
 * organisation's held payments, one row each, or nothing when none is held (the Numbers list is the answer). On
 * success the step's own poll then adds the number; on cancel it is the same unpaid payment again.
 */
export const smsHeldPaymentPath = (numbers: readonly Pick<SmsNumber,
  'status' | 'operation' | 'applicationId' | 'country'>[]): string | null => {
  const waiting = numbers.filter(held)
  const first = waiting[0]
  if (!first?.operation || !first.applicationId) return null
  const operations = waiting.filter((number) => number.applicationId === first.applicationId)
    .map((number) => number.operation!.id)
  return '/admin/phone-numbers/new?' + new URLSearchParams({ country: first.country,
    application: first.applicationId, step: 'chooseNumber', operation: operations.join(',') })
}
