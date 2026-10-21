import { createHmac, timingSafeEqual } from 'node:crypto'

/** The exact public WSS URL is fixed in TwiML; request Host headers have no authority. */
export const twilioMediaUrl = (publicInboundUrl: string): string => {
  const origin = new URL(publicInboundUrl)
  if (origin.protocol !== 'https:' || origin.username || origin.password) {
    throw new Error('Telephone media requires a public HTTPS origin')
  }
  const media = new URL('/realtime/twilio/media/', origin)
  media.protocol = 'wss:'
  return media.toString()
}

/** Twilio signs the WebSocket upgrade URL without form fields. */
export const verifyTwilioMediaUpgrade = (input: {
  publicUrl: string; authToken: string; signature: unknown
}): boolean => {
  if (typeof input.signature !== 'string' || !input.authToken
    || !/^wss:\/\//.test(input.publicUrl)) return false
  const expected = createHmac('sha1', input.authToken).update(input.publicUrl).digest()
  const actual = Buffer.from(input.signature, 'base64')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
