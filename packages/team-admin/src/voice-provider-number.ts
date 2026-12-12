import { z } from 'zod'

import { parseSmsMutation, SmsE164, SmsProviderError, smsProviderRequest, smsSid } from './sms-provider-request.js'
import type { SmsProviderContext } from './sms-provider-request.js'

const optionalWebhook = z.union([z.string().url(), z.literal('')]).nullish().transform(value => value || null)
const routing = z.object({
  sid: smsSid('PN'), account_sid: smsSid('AC'), phone_number: SmsE164,
  capabilities: z.object({ voice: z.boolean().optional(), Voice: z.boolean().optional() }),
  voice_url: optionalWebhook, voice_method: z.enum(['GET', 'POST']).nullish(),
  voice_application_sid: smsSid('AP').nullish(), trunk_sid: smsSid('TK').nullish(),
  sms_url: optionalWebhook, sms_method: z.enum(['GET', 'POST']).nullish(),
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

const canSetVoiceUrl = (record: z.infer<typeof routing>, url: string, voiceOnly: boolean) =>
  !record.voice_application_sid && !record.trunk_sid && (!record.voice_url || record.voice_url === url
    || voiceOnly && record.voice_url === 'https://demo.twilio.com/welcome/voice/')

const voiceRoute = z.object({ phoneNumber: SmsE164, voiceRegion: z.string() })

// Number purchases use US1. A Dublin VoiceUrl handles inbound calls only after
// Twilio also routes the number to Ireland. The v3 voice field is independent of SMS.
const enableIrishVoiceRoute = async (context: SmsProviderContext, sid: string, phoneNumber: string, url: string) => {
  const path = `/v3/PhoneNumbers/${encodeURIComponent(phoneNumber)}`
  const read = async () => {
    const route = voiceRoute.parse(await smsProviderRequest(context, 'routes', path))
    if (route.phoneNumber !== phoneNumber) throw new SmsProviderError('RECEIPT_MISMATCH')
    return route.voiceRegion
  }
  let currentRegion = 'us1'
  try {
    currentRegion = await read()
  } catch (error) {
    if (!(error instanceof SmsProviderError && error.code === 'TWILIO_20404')) throw error
  }
  if (currentRegion === 'ie1') return
  if (currentRegion !== 'us1') throw new SmsProviderError('VOICE_ROUTING_OWNED_ELSEWHERE')
  const active = routing.parse(await smsProviderRequest(context, 'api', pathFor(context, sid)))
  if (active.sid !== sid || active.account_sid !== context.config.accountSid || active.phone_number !== phoneNumber) {
    throw new SmsProviderError('RECEIPT_MISMATCH')
  }
  if (!canSetVoiceUrl(active, url, true)) throw new SmsProviderError('VOICE_ROUTING_OWNED_ELSEWHERE')
  const updated = parseSmsMutation(voiceRoute, await smsProviderRequest(context, 'routes', path, {
    method: 'POST', fields: { voiceRegion: 'ie1' },
  }))
  if (updated.phoneNumber !== phoneNumber || updated.voiceRegion !== 'ie1' || await read() !== 'ie1') {
    throw new SmsProviderError('RECEIPT_MISMATCH', true)
  }
}

/**
 * Own only the voice URL. Refuse an application, trunk or foreign voice URL
 * rather than displacing someone's existing call handling. Disabling clears
 * the URL but leaves all messaging settings untouched.
 */
export const twilioSetVoiceWebhook = async (context: SmsProviderContext, input: {
  sid: string; phoneNumber: string; url: string; enabled: boolean; voiceOnly?: boolean
}) => {
  const url = new URL(z.string().url().parse(input.url))
  if (url.protocol !== 'https:' || url.pathname !== '/api/voice/telephone/incoming'
    || url.search || url.hash) throw new SmsProviderError('VOICE_URL_INVALID')
  const before = await twilioReadVoiceNumber(context, input.sid)
  if (before.phone_number !== SmsE164.parse(input.phoneNumber)
    || before.capabilities.voice !== true && before.capabilities.Voice !== true) {
    throw new SmsProviderError('VOICE_CAPABILITY_UNAVAILABLE')
  }
  if (!canSetVoiceUrl(before, url.toString(), Boolean(input.voiceOnly))) {
    throw new SmsProviderError('VOICE_ROUTING_OWNED_ELSEWHERE')
  }
  const ensureRoute = () => input.enabled && input.voiceOnly && context.config.region === 'ie1'
    ? enableIrishVoiceRoute(context, before.sid, before.phone_number, url.toString()) : undefined
  if (before.voice_url === (input.enabled ? url.toString() : null)
    && (!input.enabled || before.voice_method === 'POST')) {
    await ensureRoute()
    return before
  }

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
  await ensureRoute()
  return after
}
