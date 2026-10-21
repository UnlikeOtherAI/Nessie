import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { PhoneCall, PrismaClient } from '@prisma/client'
import type { WebSocket } from '@fastify/websocket'

import { attachTwilioMediaSocket } from '../src/services/voice/telephony/twilio-media-socket.js'
import { twilioMediaUrl, verifyTwilioMediaUpgrade } from
  '../src/services/voice/telephony/twilio-media-upgrade.js'

const accountSid = `AC${'a'.repeat(32)}`
const callSid = `CA${'b'.repeat(32)}`
const streamSid = `MZ${'c'.repeat(32)}`
const callId = randomUUID()
const nonce = 'n'.repeat(43)
const frame = (value: unknown) => Buffer.from(JSON.stringify(value))

class Socket extends EventEmitter {
  readyState = 1
  bufferedAmount = 0
  sent: string[] = []
  code: number | null = null
  send(value: string) { this.sent.push(value) }
  close(code: number) { this.code = code; this.readyState = 3; this.emit('close') }
  message(value: unknown) { this.emit('message', frame(value), false) }
}

const connected = { event: 'connected', protocol: 'Call', version: '1.0.0' }
const start = (claimNonce = nonce) => ({ event: 'start', sequenceNumber: '1', streamSid,
  start: { accountSid, callSid, streamSid, tracks: ['inbound'],
    mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000, channels: 1 },
    customParameters: { CallId: callId, Nonce: claimNonce } } })
const media = { event: 'media', sequenceNumber: '2', streamSid,
  media: { track: 'inbound', chunk: '1', timestamp: '0',
    payload: Buffer.alloc(160, 0xff).toString('base64') } }
const drain = () => new Promise<void>(resolve => setImmediate(resolve))

test('only the exact fixed WSS URL authenticates a Twilio media upgrade', () => {
  const url = twilioMediaUrl('https://api.nessie.works/api/comms/webhooks/sms/inbound')
  assert.equal(url, 'wss://api.nessie.works/realtime/twilio/media/')
  const signature = createHmac('sha1', 'secret').update(url).digest('base64')
  assert.equal(verifyTwilioMediaUpgrade({ publicUrl: url, authToken: 'secret', signature }), true)
  assert.equal(verifyTwilioMediaUpgrade({ publicUrl: url.slice(0, -1), authToken: 'secret',
    signature }), false)
  assert.equal(verifyTwilioMediaUpgrade({ publicUrl: url, authToken: 'wrong', signature }), false)
})

test('the stream claim precedes model audio and output uses the admitted StreamSid', async () => {
  const socket = new Socket()
  const order: string[] = []
  const call = { id: callId } as PhoneCall
  attachTwilioMediaSocket({ socket: socket as unknown as WebSocket,
    prisma: {} as PrismaClient, accountSid,
    claim: async (_prisma, input) => {
      order.push('claim')
      assert.equal(input.nonce, nonce)
      assert.equal(input.streamSid, streamSid)
      return call
    },
    open: async ({ sendAudio }) => {
      order.push('open')
      sendAudio(Buffer.alloc(160, 0xff))
      return { receive: async input => { if (input.audio) order.push('audio') },
        close: async () => { order.push('close') } }
    },
  })
  socket.message(connected)
  socket.message(start())
  socket.message(media)
  await drain()
  assert.deepEqual(order, ['claim', 'open', 'audio'])
  assert.equal(JSON.parse(socket.sent[0] ?? '{}').streamSid, streamSid)
  socket.message({ event: 'stop', sequenceNumber: '3', streamSid,
    stop: { accountSid, callSid } })
  await drain()
  assert.deepEqual(order, ['claim', 'open', 'audio', 'close'])
  assert.equal(socket.code, 1000)
})

test('forged media, a failed claim and an overflowing input queue fail closed', async () => {
  const socket = new Socket()
  let opened = 0
  attachTwilioMediaSocket({ socket: socket as unknown as WebSocket,
    prisma: {} as PrismaClient, accountSid,
    claim: async () => null,
    open: async () => { opened += 1; throw new Error('must not open') },
  })
  socket.message(connected)
  socket.message(start())
  socket.message(media)
  await drain()
  assert.equal(socket.code, 1008)
  assert.equal(opened, 0)
  const flood = new Socket()
  attachTwilioMediaSocket({ socket: flood as unknown as WebSocket,
    prisma: {} as PrismaClient, accountSid, claim: async () => null,
    open: async () => { throw new Error('must not open') } })
  for (let index = 0; index < 65; index += 1) flood.message(connected)
  assert.equal(flood.code, 1008)
})
