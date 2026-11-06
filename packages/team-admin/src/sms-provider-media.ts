import { CommsMediaError } from './comms-media-download.js'
import type { SmsProviderContext } from './sms-provider-request.js'
import { twilioDownloadMedia } from './twilio-message-media.js'

export { twilioMessageSid as smsMessageSid, twilioInboundMedia as smsInboundMedia,
  type TwilioInboundMedia as SmsInboundMedia } from './twilio-message-media.js'

/** IE1 does not support MMS. Preserve that gate before the shared fixed-origin media reader. */
export const smsDownloadMedia = async (context: SmsProviderContext,
  input: { messageSid: string; mediaSid: string; maxBytes: number }) => {
  if (context.config.region === 'ie1') throw new CommsMediaError('unavailable')
  return twilioDownloadMedia({ ...input, accountSid: context.config.accountSid,
    username: context.config.apiKeySid, password: context.config.apiKeySecret, fetchImpl: context.fetchImpl })
}
