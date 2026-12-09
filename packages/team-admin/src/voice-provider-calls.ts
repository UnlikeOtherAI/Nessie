import { z } from 'zod'
import { parseSmsMutation, smsProviderRequest, smsSid, SmsE164, SmsProviderError,
  type SmsProviderContext } from './sms-provider-request.js'

const CallSid = smsSid('CA')
const CallStatus = z.enum(['queued', 'initiated', 'ringing', 'in-progress',
  'completed', 'busy', 'failed', 'no-answer', 'canceled'])
const Call = z.object({ sid: CallSid, account_sid: smsSid('AC'),
  from: SmsE164, to: SmsE164, status: CallStatus }).passthrough()

/** Twilio's own longest call (four hours), the most a TimeLimit may say. */
export const TWILIO_MAX_CALL_SECONDS = 14_400

const callPath = (context: SmsProviderContext, sid?: string) =>
  `/2010-04-01/Accounts/${context.config.accountSid}/Calls${sid ? `/${CallSid.parse(sid)}` : ''}.json`

const signedCallbackUrl = (raw: string, publicOrigin: string): string => {
  const url = new URL(raw)
  const origin = new URL(publicOrigin)
  if (origin.protocol !== 'https:' || origin.pathname !== '/' || origin.search || origin.hash
    || origin.username || origin.password || url.origin !== origin.origin
    || url.username || url.password || url.hash
    || !url.pathname.startsWith('/api/voice/telephone/')) {
    throw new Error('Voice callback must use the fixed HTTPS telephone route')
  }
  return url.toString()
}

/** A paid call is created only after the coordinator has persisted its intent and billing hold. */
export const twilioCreateVoiceCall = async (context: SmsProviderContext, input: {
  from: string; to: string; publicOrigin: string; answerUrl: string; statusUrl: string; timeoutSeconds: number
  maxDurationSeconds: number
}) => {
  const from = SmsE164.parse(input.from), to = SmsE164.parse(input.to)
  if (!Number.isInteger(input.timeoutSeconds) || input.timeoutSeconds < 5
    || input.timeoutSeconds > 60 || !Number.isInteger(input.maxDurationSeconds)
    || input.maxDurationSeconds < 1 || input.maxDurationSeconds > TWILIO_MAX_CALL_SECONDS) {
    throw new Error('Voice call timing is invalid')
  }
  const body = await smsProviderRequest(context, 'api-voice', callPath(context), { method: 'POST',
    fields: { From: from, To: to, Url: signedCallbackUrl(input.answerUrl, input.publicOrigin), Method: 'POST',
      StatusCallback: signedCallbackUrl(input.statusUrl, input.publicOrigin), StatusCallbackMethod: 'POST',
      StatusCallbackEvent: 'initiated ringing answered completed',
      Timeout: String(input.timeoutSeconds), TimeLimit: String(input.maxDurationSeconds),
      Record: 'false' }, expectedStatus: 201 })
  const call = parseSmsMutation(Call, body)
  if (call.account_sid !== context.config.accountSid || call.from !== from || call.to !== to) {
    throw new SmsProviderError('INVALID_RESPONSE', true)
  }
  return call
}

/** Reconcile an uncertain create before considering any new dial attempt. */
export const twilioReadVoiceCall = async (context: SmsProviderContext, sid: string) => {
  const call = Call.parse(await smsProviderRequest(context, 'api-voice', callPath(context, sid)))
  if (call.account_sid !== context.config.accountSid || call.sid !== sid) {
    throw new SmsProviderError('INVALID_RESPONSE')
  }
  return call
}

/** Termination and transfer are both POST updates to the already-owned call leg. */
export const twilioControlVoiceCall = async (context: SmsProviderContext, input: {
  sid: string; action: 'end' | 'transfer'; publicOrigin: string; transferUrl?: string; maxDurationSeconds?: number
}) => {
  const fields: Record<string, string> = input.action === 'end' ? { Status: 'completed' }
    : { Url: signedCallbackUrl(input.transferUrl ?? '', input.publicOrigin), Method: 'POST',
      TimeLimit: String(z.number().int().min(1).max(TWILIO_MAX_CALL_SECONDS).parse(input.maxDurationSeconds)) }
  const call = parseSmsMutation(Call, await smsProviderRequest(context, 'api-voice',
    callPath(context, input.sid), { method: 'POST', fields }))
  if (call.account_sid !== context.config.accountSid || call.sid !== input.sid) {
    throw new SmsProviderError('INVALID_RESPONSE', true)
  }
  return call
}

/** Install the provider's call duration bound before opening paid model audio.
 * Twilio's Call update accepts TimeLimit for an active inbound or outbound leg.
 */
export const twilioLimitVoiceCall = async (context: SmsProviderContext, input: {
  sid: string; from: string; to: string; maxDurationSeconds: number
}) => {
  const seconds = z.number().int().min(1).max(TWILIO_MAX_CALL_SECONDS).parse(input.maxDurationSeconds)
  const call = parseSmsMutation(Call, await smsProviderRequest(context, 'api-voice',
    callPath(context, input.sid), { method: 'POST', fields: { TimeLimit: String(seconds) } }))
  if (call.account_sid !== context.config.accountSid || call.sid !== input.sid
    || call.from !== input.from || call.to !== input.to || call.status !== 'in-progress') {
    throw new SmsProviderError('INVALID_RESPONSE', true)
  }
  return call
}

/** Read-only reconciliation of the one admitted child; never follow provider pagination URLs. */
export const twilioReadVoiceChildren = async (context: SmsProviderContext, parentSid: string) => {
  const parent = CallSid.parse(parentSid)
  const Child = Call.extend({ parent_call_sid: CallSid })
  const result = z.object({ calls: z.array(Child).max(20), next_page_uri: z.string().nullable() }).parse(
    await smsProviderRequest(context, 'api-voice', `${callPath(context)}?ParentCallSid=${parent}&PageSize=20`))
  if (result.next_page_uri || result.calls.some(call => call.account_sid !== context.config.accountSid
    || call.parent_call_sid !== parent)) throw new SmsProviderError('INVALID_RESPONSE')
  return result.calls
}
