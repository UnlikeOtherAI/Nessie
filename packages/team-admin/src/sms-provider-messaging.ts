import { z } from 'zod'
import { SmsE164, SmsInboundSender, SmsProviderError, smsSid, smsProviderRequest, parseSmsMutation } from './sms-provider-request.js'
import type { SmsProviderContext } from './sms-provider-request.js'
import { assertSmsRegionNumber } from './sms-provider-region.js'
import { smsMessageSid } from './sms-provider-media.js'

const Message = z.object({
  sid: smsSid('SM'), account_sid: smsSid('AC'), from: SmsInboundSender, to: SmsE164,
  date_created: z.string().nullable().optional(),
  status: z.string(), error_code: z.number().int().nullable(),
})
export const smsSendText = async (context: SmsProviderContext, input: {
  from: string; to: string; text: string; statusCallback?: string; serviceSid: string
}) => {
  assertSmsRegionNumber(context, input.from)
  assertSmsRegionNumber(context, input.to)
  const result = parseSmsMutation(Message, await smsProviderRequest(context, 'api-messaging',
  `/2010-04-01/Accounts/${smsSid('AC').parse(context.config.accountSid)}/Messages.json`, {
    method: 'POST', fields: {
      From: SmsE164.parse(input.from), To: SmsE164.parse(input.to), Body: input.text,
      MessagingServiceSid: smsSid('MG').parse(input.serviceSid),
      ...(input.statusCallback ? { StatusCallback: z.string().url().parse(input.statusCallback) } : {}),
    },
  }))
  if (result.account_sid !== context.config.accountSid || result.from !== input.from || result.to !== input.to) {
    throw new SmsProviderError('RECEIPT_MISMATCH', true)
  }
  return result
}

export const smsReadMessage = async (context: SmsProviderContext, sid: string) => Message.parse(
  await smsProviderRequest(context, 'api-messaging',
    `/2010-04-01/Accounts/${smsSid('AC').parse(context.config.accountSid)}/Messages/${smsSid('SM').parse(sid)}.json`),
)

/** Inbound ownership uses Twilio's persisted creation time, never webhook arrival time. */
export const smsReadInboundCreation = async (context: SmsProviderContext, input: {
  messageSid: string; from: string; to: string
}): Promise<Date> => {
  const value = Message.extend({ sid: smsMessageSid, direction: z.literal('inbound'),
    date_created: z.string().refine((date) => Number.isFinite(Date.parse(date))) }).parse(
    await smsProviderRequest(context, 'api-messaging',
      `/2010-04-01/Accounts/${smsSid('AC').parse(context.config.accountSid)}/Messages/${smsMessageSid.parse(input.messageSid)}.json`))
  if (value.account_sid !== context.config.accountSid || value.sid !== input.messageSid
    || value.from !== input.from || value.to !== input.to) throw new SmsProviderError('RECEIPT_MISMATCH')
  return new Date(value.date_created)
}

/** New services start with one number; check current membership before later settings mutations. */
export const smsCreateMessagingService = async (context: SmsProviderContext, input: {
  name: string; inboundUrl: string; statusCallback: string
}): Promise<string> => {
  const result = parseSmsMutation(z.object({ sid: smsSid('MG'), account_sid: smsSid('AC'), friendly_name: z.string() }),
    await smsProviderRequest(context, 'messaging', '/v1/Services', {
  method: 'POST', fields: { FriendlyName: input.name, InboundRequestUrl: input.inboundUrl,
    InboundMethod: 'POST', StatusCallback: input.statusCallback, UseInboundWebhookOnNumber: 'true' },
  }))
  if (result.account_sid !== context.config.accountSid || result.friendly_name !== input.name) {
    throw new SmsProviderError('RECEIPT_MISMATCH', true)
  }
  return result.sid
}

export const smsAddServiceNumber = async (context: SmsProviderContext, serviceSid: string,
  numberSid: string): Promise<void> => {
  const result = parseSmsMutation(z.object({ sid: smsSid('PN'), service_sid: smsSid('MG'), account_sid: smsSid('AC') }),
    await smsProviderRequest(context, 'messaging', `/v1/Services/${smsSid('MG').parse(serviceSid)}/PhoneNumbers`, {
    method: 'POST', fields: { PhoneNumberSid: smsSid('PN').parse(numberSid) },
  }))
  if (result.sid !== numberSid || result.service_sid !== serviceSid ||
    result.account_sid !== context.config.accountSid) {
    throw new SmsProviderError('RECEIPT_MISMATCH', true)
  }
}

export const smsUpdateService = async (context: SmsProviderContext, serviceSid: string, input: {
  smartEncoding: boolean; validityPeriod: number
}): Promise<void> => {
  const result = parseSmsMutation(z.object({ sid: smsSid('MG'), account_sid: smsSid('AC') }),
    await smsProviderRequest(context, 'messaging', `/v1/Services/${smsSid('MG').parse(serviceSid)}`, {
    method: 'POST', fields: { SmartEncoding: String(input.smartEncoding),
      UseInboundWebhookOnNumber: 'true',
      ValidityPeriod: String(z.number().int().min(1).max(36_000).parse(input.validityPeriod)) },
  }))
  if (result.sid !== serviceSid || result.account_sid !== context.config.accountSid) throw new SmsProviderError('RECEIPT_MISMATCH', true)
}

const Service = z.object({ sid: smsSid('MG'), account_sid: smsSid('AC'), friendly_name: z.string(),
  use_inbound_webhook_on_number: z.boolean(), smart_encoding: z.boolean(), validity_period: z.number().int() })
export const smsFindMessagingService = async (context: SmsProviderContext, marker: string) => {
  const result = z.object({ services: z.array(Service), meta: z.object({ next_page_url: z.string().nullable() }) })
    .parse(await smsProviderRequest(context, 'messaging', '/v1/Services?PageSize=100'))
  if (result.meta.next_page_url) throw new SmsProviderError('SERVICES_INCOMPLETE')
  return result.services.filter((item) => item.account_sid === context.config.accountSid &&
    item.friendly_name === marker)
}
export const smsReadServiceMembership = async (context: SmsProviderContext, serviceSid: string, numberSid: string) => {
  const value = z.object({ sid: smsSid('PN'), service_sid: smsSid('MG'), account_sid: smsSid('AC'),
    phone_number: SmsE164 })
    .parse(await smsProviderRequest(context, 'messaging',
      `/v1/Services/${smsSid('MG').parse(serviceSid)}/PhoneNumbers/${smsSid('PN').parse(numberSid)}`))
  if (value.sid !== numberSid || value.service_sid !== serviceSid || value.account_sid !== context.config.accountSid) {
    throw new SmsProviderError('RECEIPT_MISMATCH')
  }
  return value
}

export const smsReadMessagingService = async (context: SmsProviderContext, sid: string) => {
  const result = Service.parse(await smsProviderRequest(context, 'messaging',
    `/v1/Services/${smsSid('MG').parse(sid)}`))
  if (result.sid !== sid || result.account_sid !== context.config.accountSid) throw new SmsProviderError(
    'RECEIPT_MISMATCH')
  return result
}

export const smsListServiceNumbers = async (context: SmsProviderContext, serviceSid: string) => {
  const result = z.object({ phone_numbers: z.array(z.object({ sid: smsSid('PN'), service_sid: smsSid('MG'),
    account_sid: smsSid('AC'), phone_number: SmsE164 })),
    meta: z.object({ next_page_url: z.string().nullable() }) }).parse(await smsProviderRequest(context, 'messaging',
    `/v1/Services/${smsSid('MG').parse(serviceSid)}/PhoneNumbers?PageSize=1000`))
  if (result.meta.next_page_url) throw new SmsProviderError('SERVICE_NUMBERS_INCOMPLETE')
  if (result.phone_numbers.some((row) => row.account_sid !== context.config.accountSid
    || row.service_sid !== serviceSid)) throw new SmsProviderError('RECEIPT_MISMATCH')
  return result.phone_numbers
}
