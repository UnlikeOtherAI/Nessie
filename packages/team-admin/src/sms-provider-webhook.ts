import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { SmsE164, smsSid } from './sms-provider-request.js'
import { smsMessageSid } from './sms-provider-media.js'

/** Validate all original form fields against the exact configured public URL, including its query. */
export const verifySmsWebhook = (input: {
  authToken: string; publicUrl: string; fields: Record<string, string>; signature: string | undefined
}): boolean => {
  if (!input.signature || !/^https:\/\//.test(input.publicUrl)) return false
  const material = Object.keys(input.fields).sort().reduce(
    (value, key) => value + key + input.fields[key], input.publicUrl,
  )
  const expected = createHmac('sha1', input.authToken).update(material).digest()
  const actual = Buffer.from(input.signature, 'base64')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export const SmsWebhookFields = z.record(z.string())
/** An inbound text or picture message; MMS media is listed as `MediaUrlN` and read by the attachment job. */
export const SmsInboundWebhook = z.object({
  AccountSid: smsSid('AC'), MessageSid: smsMessageSid, From: SmsE164, To: SmsE164,
  Body: z.string().max(20_000), NumMedia: z.string().regex(/^(?:\d|10)$/),
  OptOutType: z.enum(['STOP', 'START', 'HELP']).optional(),
})
export const SmsDeliveryWebhook = z.object({
  AccountSid: smsSid('AC'), MessageSid: smsSid('SM'),
  MessageStatus: z.enum(['accepted', 'scheduled', 'queued', 'sending', 'sent', 'delivered',
    'undelivered', 'failed', 'canceled', 'read']),
  ErrorCode: z.string().regex(/^\d+$/).optional(),
})
