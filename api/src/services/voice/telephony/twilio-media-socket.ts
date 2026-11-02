import type { PhoneCall, PrismaClient } from '@prisma/client'
import type { WebSocket } from '@fastify/websocket'
import { claimPhoneMediaLease } from './phone-media-lease.js'
import { createTwilioMediaSession, type TwilioMediaInput } from './twilio-media-session.js'
import { parseTwilioMediaEvent, twilioOutputClear, twilioOutputMark,
  twilioOutputMedia } from './twilio-media-wire.js'

export type PhoneAudioConversation = {
  receive: (input: TwilioMediaInput) => Promise<void>
  close: (signedStop?: boolean) => Promise<void>
}

export type OpenPhoneAudioConversation = (input: {
  call: PhoneCall
  sendAudio: (audio: Buffer) => void
  clearAudio: () => void
  markAudio: (name: string) => void
}) => Promise<PhoneAudioConversation>

/** Serialise media admission and frames so audio cannot outrun the row-locked claim. */
export const attachTwilioMediaSocket = (input: {
  socket: WebSocket; prisma: PrismaClient; accountSid: string
  open: OpenPhoneAudioConversation
  claim?: typeof claimPhoneMediaLease
}): void => {
  const { socket } = input
  const claim = input.claim ?? claimPhoneMediaLease
  let phase: 'new' | 'connected' | 'started' | 'closed' = 'new'
  let connectedFrame = ''
  let receive: ReturnType<typeof createTwilioMediaSession> | null = null
  let conversation: PhoneAudioConversation | null = null
  let streamSid = ''
  let pending = 0
  let chain = Promise.resolve()
  const close = (code: number, reason: string, signedStop = false) => {
    if (phase === 'closed') return
    phase = 'closed'
    socket.close(code, reason)
    if (conversation) void conversation.close(signedStop).catch(() => undefined)
  }
  const send = (frame: string) => {
    if (phase !== 'started') return
    // Congested output is a failed call, not an unbounded speech queue.
    if (socket.bufferedAmount > 128_000) { close(1013, 'Voice connection congested'); return }
    socket.send(frame)
  }
  const processFrame = async (raw: string) => {
    if (phase === 'closed') return
    const event = parseTwilioMediaEvent(raw)
    if (phase === 'new') {
      if (event.event !== 'connected') throw new Error('Twilio connected frame required')
      connectedFrame = raw
      phase = 'connected'
      return
    }
    if (phase === 'connected') {
      if (event.event !== 'start') throw new Error('Twilio start frame required')
      const callId = event.start.customParameters['CallId']
      const nonce = event.start.customParameters['Nonce']
      if (!callId || !nonce || event.start.accountSid !== input.accountSid) {
        throw new Error('Twilio stream has no admitted call')
      }
      // Validate Twilio's codec, tracks and sequence before consuming the one-use lease.
      const parser = createTwilioMediaSession({ accountSid: input.accountSid,
        callSid: event.start.callSid, callId, nonce })
      parser(connectedFrame)
      parser(raw)
      const call = await claim(input.prisma, { callId, accountSid: input.accountSid,
        callSid: event.start.callSid, streamSid: event.streamSid, nonce })
      if (!call) throw new Error('Twilio stream claim refused')
      streamSid = event.streamSid
      receive = parser
      phase = 'started'
      conversation = await input.open({ call,
        sendAudio: audio => send(twilioOutputMedia(streamSid, audio)),
        clearAudio: () => send(twilioOutputClear(streamSid)),
        markAudio: name => send(twilioOutputMark(streamSid, name)),
      })
      if (socket.readyState !== 1) await conversation.close()
      return
    }
    const decoded = receive?.(raw)
    if (!decoded || !conversation) throw new Error('Twilio stream is not active')
    if (decoded.event.event === 'stop') {
      close(1000, 'Call ended', true)
      return
    }
    await conversation.receive(decoded)
  }
  socket.on('message', (bytes, isBinary) => {
    if (phase === 'closed') return
    if (isBinary || ++pending > 64) { close(1008, 'Invalid voice stream'); return }
    const raw = bytes.toString()
    chain = chain.then(() => processFrame(raw)).catch(() => {
      close(1008, 'Invalid voice stream')
    }).finally(() => { pending -= 1 })
  })
  socket.on('close', () => close(1000, 'Call ended'))
  socket.on('error', () => close(1011, 'Voice connection failed'))
}
