import { decodeTwilioMedia, parseTwilioMediaEvent, type TwilioMediaEvent } from './twilio-media-wire.js'

export type TwilioMediaInput = { event: TwilioMediaEvent; audio?: Buffer; sequenceGap: number }

/** Authenticate the start frame against a durable call before any audio reaches a paid model. */
export const createTwilioMediaSession = (expected: {
  accountSid: string; callSid: string; callId: string; nonce: string
}) => {
  let phase: 'new' | 'connected' | 'started' | 'stopped' = 'new'
  let streamSid: string | null = null
  let lastSequence = 0
  let lastMediaChunk = 0
  let lastTimestamp = 0
  return (raw: string): TwilioMediaInput => {
    const event = parseTwilioMediaEvent(raw)
    if (phase === 'new') {
      if (event.event !== 'connected') throw new Error('Twilio did not open the Call protocol')
      phase = 'connected'
      return { event, sequenceGap: 0 }
    }
    if (phase === 'connected') {
      if (event.event !== 'start' || event.start.accountSid !== expected.accountSid
        || event.start.callSid !== expected.callSid || event.start.streamSid !== event.streamSid
        || event.start.customParameters['CallId'] !== expected.callId
        || event.start.customParameters['Nonce'] !== expected.nonce
        || event.start.tracks.length !== 1 || event.start.tracks[0] !== 'inbound') {
        throw new Error('Twilio stream is not bound to the admitted call')
      }
      phase = 'started'
      streamSid = event.streamSid
    } else if (phase !== 'started' || event.event === 'connected' || event.event === 'start'
      || event.streamSid !== streamSid) {
      throw new Error('Twilio stream event is out of order')
    }
    const number = Number(event.sequenceNumber)
    if (!Number.isSafeInteger(number) || number <= lastSequence) {
      throw new Error('Twilio media sequence regressed')
    }
    const sequenceGap = number - lastSequence - 1
    lastSequence = number
    if (event.event === 'media') {
      const chunk = Number(event.media.chunk)
      const timestamp = Number(event.media.timestamp)
      if (!Number.isSafeInteger(chunk) || chunk <= lastMediaChunk || timestamp < lastTimestamp) {
        throw new Error('Twilio media timestamp or chunk regressed')
      }
      lastMediaChunk = chunk
      lastTimestamp = timestamp
      return { event, audio: decodeTwilioMedia(event.media.payload), sequenceGap }
    }
    if (event.event === 'stop') {
      if (event.stop.accountSid !== expected.accountSid || event.stop.callSid !== expected.callSid) {
        throw new Error('Twilio stop did not match the admitted call')
      }
      phase = 'stopped'
    }
    return { event, sequenceGap }
  }
}
