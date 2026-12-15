import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { SmsE164, SmsInboundSender, smsSid, SmsProviderError, type SmsProviderConfig } from './sms-provider-request.js'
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
  AccountSid: smsSid('AC'), MessageSid: smsMessageSid, From: SmsInboundSender, To: SmsE164,
  Body: z.string().max(20_000), NumMedia: z.string().regex(/^(?:\d|10)$/),
  OptOutType: z.enum(['STOP', 'START', 'HELP']).optional(),
})
export const SmsDeliveryWebhook = z.object({
  AccountSid: smsSid('AC'), MessageSid: smsSid('SM'),
  MessageStatus: z.enum(['accepted', 'scheduled', 'queued', 'sending', 'sent', 'delivered',
    'undelivered', 'failed', 'canceled', 'read']),
  ErrorCode: z.string().regex(/^\d+$/).optional(),
})

/** Regulatory events originate in US1; SMS events are signed by the messaging region. */
export const smsWebhookAuthToken = (config: SmsProviderConfig, kind: 'inbound' | 'status' | 'regulatory') => {
  if (kind !== 'regulatory' || config.region !== 'ie1') return config.webhookAuthToken
  if (!config.us1) throw new SmsProviderError('US1_CONTROL_PLANE_UNCONFIGURED')
  return config.us1.webhookAuthToken
}
