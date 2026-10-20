import { z } from 'zod'

const sid = (prefix: string) => z.string().regex(new RegExp(`^${prefix}[a-fA-F0-9]{32}$`))
const sequence = z.string().regex(/^[1-9]\d{0,9}$/)
const streamSid = sid('MZ')
const common = z.object({ streamSid, sequenceNumber: sequence })

const connected = z.object({ event: z.literal('connected'), protocol: z.literal('Call'),
  version: z.literal('1.0.0') })
const start = common.extend({ event: z.literal('start'), start: z.object({
  accountSid: sid('AC'), callSid: sid('CA'), streamSid,
  tracks: z.array(z.enum(['inbound', 'outbound'])),
  mediaFormat: z.object({ encoding: z.literal('audio/x-mulaw'),
    sampleRate: z.literal(8000), channels: z.literal(1) }),
  customParameters: z.record(z.string()),
}) })
const media = common.extend({ event: z.literal('media'), media: z.object({
  track: z.literal('inbound'), chunk: sequence,
  timestamp: z.string().regex(/^\d{1,12}$/),
  payload: z.string().min(4).max(8_192),
}) })
const mark = common.extend({ event: z.literal('mark'), mark: z.object({
  name: z.string().min(1).max(128),
}) })
const dtmf = common.extend({ event: z.literal('dtmf'), dtmf: z.object({
  track: z.literal('inbound'), digit: z.enum(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '#', 'A', 'B', 'C', 'D']),
}) })
const stop = common.extend({ event: z.literal('stop'), stop: z.object({
  accountSid: sid('AC'), callSid: sid('CA'),
}) })

export const TwilioMediaEventSchema = z.discriminatedUnion('event', [connected, start, media, mark, dtmf, stop])
export type TwilioMediaEvent = z.infer<typeof TwilioMediaEventSchema>

/** Media Streams frames are small; refuse malformed or oversized inputs before allocating audio. */
export const parseTwilioMediaEvent = (frame: string): TwilioMediaEvent => {
  if (frame.length > 12_000) throw new Error('Twilio media frame is too large')
  return TwilioMediaEventSchema.parse(JSON.parse(frame) as unknown)
}

export const decodeTwilioMedia = (payload: string): Buffer => {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(payload)) {
    throw new Error('Twilio media payload is not base64')
  }
  const bytes = Buffer.from(payload, 'base64')
  if (bytes.length === 0 || bytes.length > 3_200 || bytes.toString('base64') !== payload) {
    throw new Error('Twilio media payload is invalid or too long')
  }
  return bytes
}

/** Only decoded mu-law audio belongs in media: WAV and MP3 headers corrupt playback. */
export const twilioOutputMedia = (id: string, bytes: Buffer): string => {
  const parsedSid = streamSid.parse(id)
  if (bytes.length === 0 || bytes.length > 3_200) throw new Error('Twilio output frame is invalid')
  return JSON.stringify({ event: 'media', streamSid: parsedSid, media: { payload: bytes.toString('base64') } })
}

export const twilioOutputMark = (id: string, name: string): string => JSON.stringify({
  event: 'mark', streamSid: streamSid.parse(id),
  mark: { name: z.string().min(1).max(128).parse(name) },
})

export const twilioOutputClear = (id: string): string => JSON.stringify({
  event: 'clear', streamSid: streamSid.parse(id),
})
