import { z } from 'zod'

import { parseSmsMutation, SmsE164, SmsProviderError, smsProviderRequest, smsSid } from './sms-provider-request.js'
import type { SmsProviderContext } from './sms-provider-request.js'

const routing = z.object({
  sid: smsSid('PN'), account_sid: smsSid('AC'), phone_number: SmsE164,
  capabilities: z.object({ voice: z.boolean().optional(), Voice: z.boolean().optional() }),
  voice_url: z.string().url().nullish(), voice_method: z.enum(['GET', 'POST']).nullish(),
  voice_application_sid: smsSid('AP').nullish(), trunk_sid: smsSid('TK').nullish(),
  sms_url: z.string().url().nullish(), sms_method: z.enum(['GET', 'POST']).nullish(),
})

const pathFor = (context: SmsProviderContext, sid: string) =>
  `/2010-04-01/Accounts/${smsSid('AC').parse(context.config.accountSid)}`
  + `/IncomingPhoneNumbers/${smsSid('PN').parse(sid)}.json`

/** Regional voice configuration is read independently of the SMS webhook. */
export const twilioReadVoiceNumber = async (context: SmsProviderContext, sid: string) => {
  const record = routing.parse(await smsProviderRequest(context, 'api-voice', pathFor(context, sid)))
  if (record.sid !== sid || record.account_sid !== context.config.accountSid) {
    throw new SmsProviderError('RECEIPT_MISMATCH')
  }
  return record
}

/**
 * Own only the voice URL. Refuse an application, trunk or foreign voice URL
 * rather than displacing someone's existing call handling. Disabling clears
 * the URL but leaves all messaging settings untouched.
 */
export const twilioSetVoiceWebhook = async (context: SmsProviderContext, input: {
  sid: string; phoneNumber: string; url: string; enabled: boolean
}) => {
  const url = new URL(z.string().url().parse(input.url))
  if (url.protocol !== 'https:' || url.pathname !== '/api/voice/telephone/incoming'
    || url.search || url.hash) throw new SmsProviderError('VOICE_URL_INVALID')
  const before = await twilioReadVoiceNumber(context, input.sid)
  if (before.phone_number !== SmsE164.parse(input.phoneNumber)
    || before.capabilities.voice !== true && before.capabilities.Voice !== true) {
    throw new SmsProviderError('VOICE_CAPABILITY_UNAVAILABLE')
  }
  if (before.voice_application_sid || before.trunk_sid
    || before.voice_url && before.voice_url !== url.toString()) {
    throw new SmsProviderError('VOICE_ROUTING_OWNED_ELSEWHERE')
  }
  if (before.voice_url === (input.enabled ? url.toString() : null)
    && (!input.enabled || before.voice_method === 'POST')) return before

  const after = parseSmsMutation(routing, await smsProviderRequest(context, 'api-voice',
    pathFor(context, input.sid), { method: 'POST', fields: {
      VoiceUrl: input.enabled ? url.toString() : '', VoiceMethod: 'POST',
    } }))
  if (after.sid !== before.sid || after.account_sid !== before.account_sid
    || after.phone_number !== before.phone_number
    || after.voice_url !== (input.enabled ? url.toString() : null)
    || after.sms_url !== before.sms_url || after.sms_method !== before.sms_method
    || after.voice_application_sid || after.trunk_sid) {
    throw new SmsProviderError('RECEIPT_MISMATCH', true)
  }
  return after
}
