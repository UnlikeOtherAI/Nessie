import { z } from 'zod'
import { SmsE164, SmsProviderError, smsSid, smsProviderRequest, parseSmsMutation } from './sms-provider-request.js'
import type { SmsProviderContext } from './sms-provider-request.js'

const Message = z.object({
  sid: smsSid('SM'), account_sid: smsSid('AC'), from: SmsE164, to: SmsE164,
  status: z.string(), error_code: z.number().int().nullable(),
})
export const smsSendText = async (context: SmsProviderContext, input: {
  from: string; to: string; text: string; statusCallback: string; serviceSid: string
}) => {
  const result = parseSmsMutation(Message, await smsProviderRequest(context, 'api',
  `/2010-04-01/Accounts/${smsSid('AC').parse(context.config.accountSid)}/Messages.json`, {
    method: 'POST', fields: {
      From: SmsE164.parse(input.from), To: SmsE164.parse(input.to), Body: input.text,
      MessagingServiceSid: smsSid('MG').parse(input.serviceSid),
      StatusCallback: z.string().url().parse(input.statusCallback),
    },
  }))
  if (result.account_sid !== context.config.accountSid || result.from !== input.from || result.to !== input.to) {
    throw new SmsProviderError('RECEIPT_MISMATCH', true)
  }
  return result
}

export const smsReadMessage = async (context: SmsProviderContext, sid: string) => Message.parse(
  await smsProviderRequest(context, 'api',
    `/2010-04-01/Accounts/${smsSid('AC').parse(context.config.accountSid)}/Messages/${smsSid('SM').parse(sid)}.json`),
)

/** One service per number prevents a setting silently affecting unrelated senders. */
export const smsCreateMessagingService = async (context: SmsProviderContext, input: {
  name: string; inboundUrl: string; statusCallback: string
}): Promise<string> => parseSmsMutation(z.object({ sid: smsSid('MG') }), await smsProviderRequest(context, 'messaging', '/v1/Services', {
  method: 'POST', fields: { FriendlyName: input.name, InboundRequestUrl: input.inboundUrl,
    InboundMethod: 'POST', StatusCallback: input.statusCallback, UseInboundWebhookOnNumber: 'true' },
})).sid

export const smsAddServiceNumber = async (context: SmsProviderContext, serviceSid: string, numberSid: string): Promise<void> => {
  await smsProviderRequest(context, 'messaging', `/v1/Services/${smsSid('MG').parse(serviceSid)}/PhoneNumbers`, {
    method: 'POST', fields: { PhoneNumberSid: smsSid('PN').parse(numberSid) },
  })
}

export const smsUpdateService = async (context: SmsProviderContext, serviceSid: string, input: {
  smartEncoding: boolean; validityPeriod: number
}): Promise<void> => {
  await smsProviderRequest(context, 'messaging', `/v1/Services/${smsSid('MG').parse(serviceSid)}`, {
    method: 'POST', fields: { SmartEncoding: String(input.smartEncoding),
      ValidityPeriod: String(z.number().int().min(1).max(36_000).parse(input.validityPeriod)) },
  })
}
