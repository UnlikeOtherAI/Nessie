import type { TFunction } from 'i18next'
import type { TelephoneCall } from '../../../facades/voice/telephone-calls'

const KNOWN = ['queued', 'initiated', 'ringing', 'in-progress', 'completed',
  'failed', 'busy', 'no-answer', 'canceled']

/** One label for a call's state; a call Nessie ended at its funded end says why. */
export const telephoneCallStatusLabel = (t: TFunction<'sms'>,
  call: Pick<TelephoneCall, 'status' | 'endedFor'>): string => {
  if (call.endedFor) return t(`callEndedFor.${call.endedFor}`)
  return KNOWN.includes(call.status) ? t(`callStatus.${call.status}`) : call.status
}
