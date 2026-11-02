import { z } from 'zod'

export const TwilioCallStatus = z.enum([
  'queued', 'initiated', 'ringing', 'in-progress',
  'completed', 'busy', 'failed', 'no-answer', 'canceled',
])

/** Twilio sends status callbacks as form fields and may deliver them out of order. */
export const TwilioCallStatusCallback = z.object({
  AccountSid: z.string().regex(/^AC[a-fA-F0-9]{32}$/),
  CallSid: z.string().regex(/^CA[a-fA-F0-9]{32}$/),
  From: z.string().trim().min(1).max(80),
  To: z.string().regex(/^\+[1-9]\d{6,14}$/),
  CallStatus: TwilioCallStatus,
  SequenceNumber: z.string().regex(/^(?:0|[1-9]\d{0,8})$/).transform(Number),
  CallbackSource: z.literal('call-progress-events').optional(),
  ErrorCode: z.string().regex(/^\d+$/).optional(),
  CallDuration: z.string().regex(/^(?:0|[1-9]\d{0,7})$/).transform(Number).optional(),
}).passthrough()

export type PhoneCallProgress = z.infer<typeof TwilioCallStatus>
export const terminalPhoneCallStatus = (status: PhoneCallProgress): boolean =>
  ['completed', 'busy', 'failed', 'no-answer', 'canceled'].includes(status)

/** Preserve the highest provider sequence and never reopen a terminal call. */
export const nextPhoneCallStatus = (current: { status: PhoneCallProgress; sequence: number },
  incoming: { status: PhoneCallProgress; sequence: number }): typeof current => {
  if (incoming.sequence <= current.sequence) return current
  return { sequence: incoming.sequence,
    status: terminalPhoneCallStatus(current.status) ? current.status : incoming.status }
}
