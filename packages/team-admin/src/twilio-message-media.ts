import { z } from 'zod'
import { safeFetch } from '@nessie/runtime'
import { CommsMediaError, commsMediaStatusFailure, downloadCommsMedia, readCommsMediaBody,
  type CommsMediaFile } from './comms-media-download.js'
import { smsSid } from './sms-provider-request.js'

export const twilioMessageSid = z.string().regex(/^(?:SM|MM)[a-fA-F0-9]{32}$/)
export type TwilioInboundMedia = { mediaSid: string; contentType: string }
const MEDIA_URL = new RegExp('^https://api\\.twilio\\.com/2010-04-01/Accounts/(AC[a-fA-F0-9]{32})'
  + '/Messages/((?:SM|MM)[a-fA-F0-9]{32})/Media/(ME[a-fA-F0-9]{32})$')

/** Callback URLs name media only. A foreign account, message or origin is never dialled. */
export const twilioInboundMedia = (fields: Record<string, unknown>,
  expected: { accountSid: string; messageSid: string }): Array<TwilioInboundMedia | null> => {
  const count = Number(fields.NumMedia)
  if (!Number.isSafeInteger(count) || count < 1) return []
  return Array.from({ length: Math.min(count, 10) }, (_, index) => {
    const url = fields[`MediaUrl${index}`], contentType = fields[`MediaContentType${index}`]
    const match = typeof url === 'string' ? MEDIA_URL.exec(url) : null
    if (!match || match[1] !== expected.accountSid || match[2] !== expected.messageSid) return null
    return { mediaSid: match[3]!, contentType: typeof contentType === 'string' ? contentType : 'application/octet-stream' }
  })
}

/** Credentials go to the fixed Twilio origin. A signed CDN redirect is fetched without them. */
export const twilioDownloadMedia = async (input: {
  accountSid: string; username: string; password: string; messageSid: string; mediaSid: string;
  maxBytes: number; fetchImpl?: typeof safeFetch
}): Promise<CommsMediaFile> => {
  const path = `/2010-04-01/Accounts/${smsSid('AC').parse(input.accountSid)}`
    + `/Messages/${twilioMessageSid.parse(input.messageSid)}/Media/${smsSid('ME').parse(input.mediaSid)}`
  let response: Response
  try {
    response = await (input.fetchImpl ?? safeFetch)(`https://api.twilio.com${path}`, {
      headers: { Authorization: 'Basic ' + Buffer.from(`${input.username}:${input.password}`).toString('base64'),
        'accept-encoding': 'identity' }, signal: AbortSignal.timeout(60_000),
    }, { credentialsPresent: true, maxRedirects: 0 })
  } catch { throw new CommsMediaError('unavailable') }
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get('location')
    await response.body?.cancel().catch(() => undefined)
    if (!location) throw new CommsMediaError('unavailable')
    return downloadCommsMedia(new URL(location, 'https://api.twilio.com').toString(), {
      maxBytes: input.maxBytes, fetchImpl: input.fetchImpl,
    })
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw commsMediaStatusFailure(response.status)
  }
  const bytes = await readCommsMediaBody(response, input.maxBytes)
  if (!bytes.byteLength) throw new CommsMediaError('gone')
  return { bytes, contentType: response.headers.get('content-type') }
}
