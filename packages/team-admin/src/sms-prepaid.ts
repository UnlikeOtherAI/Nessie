import type { PhoneNumberType } from '@nessie/schemas'
import { SegmentedMessage } from 'sms-segments-calculator'

export type SmsDispatchBinding = {
  dispatchId: string; fingerprint: string; resourceId: string; allocationId: string
  accountSid: string; from: string; to: string; teamId: string; maxSegments: number
  numberType: PhoneNumberType
  grantId: string | null; delegateId: string | null
}
export type SmsDispatchReservation = {
  dispatch_id: string; state: 'reserved' | 'dispatching' | 'uncertain' | 'settled' | 'released' | 'reconciliation'
  dispatch_token: string | null; message_sid: string | null
}
export type SmsPrepaidAuthority = {
  grantScope?: { grantId: string; delegateId: string }
  reserve: (binding: SmsDispatchBinding) => Promise<void>
  claim: (binding: SmsDispatchBinding) => Promise<SmsDispatchReservation>
  receipt: (binding: SmsDispatchBinding, messageSid: string) => Promise<SmsDispatchReservation>
  release: (binding: SmsDispatchBinding, dispatchToken: string | null) => Promise<void>
}

/** Official Twilio calculator counts septets, surrogate pairs, extension characters and Smart Encoding. */
export const smsOutboundSegments = (body: string, smartEncoding: boolean): number => {
  const segments = new SegmentedMessage(body, 'auto', smartEncoding).segmentsCount
  if (!Number.isInteger(segments) || segments < 1 || segments > 100) throw new Error('Unsupported SMS segmentation')
  return segments
}
