import { z } from 'zod'
import { TWILIO_MAX_CALL_SECONDS } from '@nessie/team-admin'

const xml = (value: string): string => value.replace(/[<>&"']/g, (character) => ({
  '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
})[character] ?? character)

// Explicit Basic TTS prevents account-wide voice settings from adding an
// unreserved per-character charge to a telephone call.
const basicSay = (message: string): string => `<Say voice="woman" language="en-US">${xml(message)}</Say>`

const streamUrl = (raw: string): string => {
  const url = new URL(raw)
  if (url.protocol !== 'wss:' || url.username || url.password || url.search || url.hash
    || !url.pathname.endsWith('/')) throw new Error('Twilio stream needs a fixed WSS URL ending in /')
  return url.toString()
}

export const twilioConnectVoice = (input: { mediaUrl: string; callId: string; nonce: string }): string => {
  const callId = z.string().uuid().parse(input.callId)
  const nonce = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/).parse(input.nonce)
  return '<?xml version="1.0" encoding="UTF-8"?>'
    + `<Response>${basicSay('You are speaking with an AI assistant.')}`
    + `<Connect><Stream url="${xml(streamUrl(input.mediaUrl))}">`
    + `<Parameter name="CallId" value="${xml(callId)}"/>`
    + `<Parameter name="Nonce" value="${xml(nonce)}"/>`
    + '</Stream></Connect>'
    + `${basicSay('The voice connection ended. Goodbye.')}<Hangup/></Response>`
}

export const twilioUnavailableVoice = (): string => '<?xml version="1.0" encoding="UTF-8"?>'
  + `<Response>${basicSay('This number cannot take your call right now. Please try again later.')}<Hangup/></Response>`

export const twilioUnverifiedNumber = (): string => '<?xml version="1.0" encoding="UTF-8"?>'
  + `<Response>${basicSay('Sorry, your number is not verified. In Nessie, open your profile and add'
    + ' this number. Choose Verify my number and enter the texted code. Then call again.')}<Hangup/></Response>`

export const twilioGatherProofCode = (input: { actionUrl: string; retry?: boolean }): string => {
  const action = new URL(input.actionUrl)
  if (action.protocol !== 'https:' || action.username || action.password
    || action.pathname !== '/api/voice/telephone/proof'
    || !action.searchParams.get('callId') || !action.searchParams.get('challengeId') || action.hash) {
    throw new Error('Invalid telephone proof callback')
  }
  const prompt = input.retry ? 'Incorrect code. Try the six digit code again.'
    : 'We texted a six digit code to your verified number. Enter it now.'
  return '<?xml version="1.0" encoding="UTF-8"?>'
    + `<Response><Gather input="dtmf" numDigits="6" timeout="10" actionOnEmptyResult="true"`
    + ` method="POST" action="${xml(action.toString())}">${basicSay(prompt)}</Gather>`
    + `${basicSay('We could not verify this call. Goodbye.')}<Hangup/></Response>`
}

/** A human leg is always independently reserved and bounded by the parent's remaining time. */
export const twilioTransferVoice = (input: { to: string; callerId: string; maxDurationSeconds: number;
  statusUrl: string; completeUrl: string }): string => {
  const to = z.string().regex(/^\+[1-9]\d{6,14}$/).parse(input.to)
  const callerId = z.string().regex(/^\+[1-9]\d{6,14}$/).parse(input.callerId)
  const seconds = z.number().int().min(5).max(TWILIO_MAX_CALL_SECONDS).parse(input.maxDurationSeconds)
  const status = new URL(input.statusUrl), complete = new URL(input.completeUrl)
  for (const url of [status, complete]) {
    if (url.protocol !== 'https:' || url.username || url.password || url.hash
      || !url.searchParams.get('transferId')) throw new Error('Invalid transfer callback')
  }
  if (status.origin !== complete.origin || status.pathname !== '/api/voice/telephone/transfer-status'
    || complete.pathname !== '/api/voice/telephone/transfer-complete') throw new Error('Invalid transfer callback')
  return '<?xml version="1.0" encoding="UTF-8"?>'
    + `<Response><Dial callerId="${xml(callerId)}" timeLimit="${seconds}" timeout="${Math.min(15, seconds)}"`
    + ` record="do-not-record" action="${xml(complete.toString())}" method="POST">`
    + `<Number statusCallback="${xml(status.toString())}" statusCallbackMethod="POST"`
    + ` statusCallbackEvent="initiated ringing answered completed">${xml(to)}</Number></Dial><Hangup/></Response>`
}
