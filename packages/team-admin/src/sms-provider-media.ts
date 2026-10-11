import { z } from 'zod'

import {
  CommsMediaError,
  commsMediaStatusFailure,
  downloadCommsMedia,
  readCommsMediaBody,
  type CommsMediaFile,
} from './comms-media-download.js'
import { smsSid, type SmsProviderContext } from './sms-provider-request.js'

/*
 * The files of an inbound MMS (docs/standards/clients-meta-channels.md →
 * "Receiving"). Twilio lists them in the callback as `MediaUrlN` and
 * `MediaContentTypeN`; the URL only names the media, and Nessie dials the
 * fixed Twilio origin itself with the account's key, never the address the
 * callback carried.
 */

/** A Twilio message sid: `SM` for SMS, `MM` for a message that carried media. */
export const smsMessageSid = z.string().regex(/^(?:SM|MM)[a-fA-F0-9]{32}$/)

export type SmsInboundMedia = { mediaSid: string; contentType: string }

const MEDIA_URL = new RegExp('^https://api\\.twilio\\.com/2010-04-01/Accounts/(AC[a-fA-F0-9]{32})'
  + '/Messages/((?:SM|MM)[a-fA-F0-9]{32})/Media/(ME[a-fA-F0-9]{32})$')

/**
 * The media an inbound callback listed, in order; an entry whose URL is not
 * this account's media of this message is null, and is never fetched.
 */
export const smsInboundMedia = (
  fields: Record<string, unknown>,
  expected: { accountSid: string; messageSid: string },
): Array<SmsInboundMedia | null> => {
  const count = Number(fields.NumMedia)
  if (!Number.isSafeInteger(count) || count < 1) return []
  return Array.from({ length: Math.min(count, 10) }, (_, index) => {
    const url = fields[`MediaUrl${index}`]
    const contentType = fields[`MediaContentType${index}`]
    const match = typeof url === 'string' ? MEDIA_URL.exec(url) : null
    if (!match || match[1] !== expected.accountSid || match[2] !== expected.messageSid) return null
    return { mediaSid: match[3]!, contentType: typeof contentType === 'string' ? contentType : 'application/octet-stream' }
  })
}

/**
 * Read one MMS file. The media resource answers with the bytes or redirects
 * to a short-lived signed copy; the account's key goes only to Twilio's own
 * origin, and the redirect is followed without it.
 */
export const smsDownloadMedia = async (
  context: SmsProviderContext,
  input: { messageSid: string; mediaSid: string; maxBytes: number },
): Promise<CommsMediaFile> => {
  if (context.config.region === 'ie1') throw new CommsMediaError('unavailable')
  const accountSid = smsSid('AC').parse(context.config.accountSid)
  const path = `/2010-04-01/Accounts/${accountSid}/Messages/${smsMessageSid.parse(input.messageSid)}`
    + `/Media/${smsSid('ME').parse(input.mediaSid)}`
  let response: Response
  try {
    response = await context.fetchImpl(`https://api.twilio.com${path}`, {
      headers: {
        Authorization: 'Basic ' + Buffer.from(
          `${context.config.apiKeySid}:${context.config.apiKeySecret}`,
        ).toString('base64'),
        'accept-encoding': 'identity',
      },
      signal: AbortSignal.timeout(60_000),
    }, { credentialsPresent: true, maxRedirects: 0 })
  } catch {
    throw new CommsMediaError('unavailable')
  }
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get('location')
    await response.body?.cancel().catch(() => undefined)
    if (!location) throw new CommsMediaError('unavailable')
    return downloadCommsMedia(new URL(location, 'https://api.twilio.com').toString(), {
      maxBytes: input.maxBytes, fetchImpl: context.fetchImpl,
    })
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw commsMediaStatusFailure(response.status)
  }
  const bytes = await readCommsMediaBody(response, input.maxBytes)
  if (bytes.byteLength === 0) throw new CommsMediaError('gone')
  return { bytes, contentType: response.headers.get('content-type') }
}
