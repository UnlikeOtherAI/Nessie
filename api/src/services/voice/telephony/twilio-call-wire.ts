import { z } from 'zod'

const xml = (value: string): string => value.replace(/[<>&"']/g, (character) => ({
  '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
})[character] ?? character)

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
    + '<Response><Say>You are speaking with an AI assistant.</Say>'
    + `<Connect><Stream url="${xml(streamUrl(input.mediaUrl))}">`
    + `<Parameter name="CallId" value="${xml(callId)}"/>`
    + `<Parameter name="Nonce" value="${xml(nonce)}"/>`
    + '</Stream></Connect>'
    + '<Say>The voice connection ended. Goodbye.</Say><Hangup/></Response>'
}

export const twilioUnavailableVoice = (): string => '<?xml version="1.0" encoding="UTF-8"?>'
  + '<Response><Say>This number cannot take your call right now. Please try again later.</Say><Hangup/></Response>'

export const twilioUnverifiedNumber = (): string => '<?xml version="1.0" encoding="UTF-8"?>'
  + '<Response><Say>Sorry, your number is not verified. Open your Nessie profile, add your'
  + ' telephone number, and select Verify my number. Enter the six digit code we text you,'
  + ' then call again. Goodbye.</Say><Hangup/></Response>'

export const twilioGatherProofCode = (input: { actionUrl: string; retry?: boolean }): string => {
  const action = new URL(input.actionUrl)
  if (action.protocol !== 'https:' || action.username || action.password
    || action.pathname !== '/api/voice/telephone/proof'
    || !action.searchParams.get('callId') || !action.searchParams.get('challengeId') || action.hash) {
    throw new Error('Invalid telephone proof callback')
  }
  const prompt = input.retry ? 'That code was incorrect. Please enter the six digit code again.'
    : 'To speak with your Nessie assistant, enter the six digit code we just texted you.'
  return '<?xml version="1.0" encoding="UTF-8"?>'
    + `<Response><Gather input="dtmf" numDigits="6" timeout="10" actionOnEmptyResult="true"`
    + ` method="POST" action="${xml(action.toString())}"><Say>${xml(prompt)}</Say></Gather>`
    + '<Say>We could not verify this call. Goodbye.</Say><Hangup/></Response>'
}

export const twilioTransferVoice = (input: { to: string; callerId: string }): string => {
  const to = z.string().regex(/^\+[1-9]\d{6,14}$/).parse(input.to)
  const callerId = z.string().regex(/^\+[1-9]\d{6,14}$/).parse(input.callerId)
  return '<?xml version="1.0" encoding="UTF-8"?>'
    + `<Response><Dial callerId="${xml(callerId)}"><Number>${xml(to)}</Number></Dial><Hangup/></Response>`
}
