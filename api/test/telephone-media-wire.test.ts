import assert from 'node:assert/strict'
import test from 'node:test'

import { twilioConnectVoice, twilioGatherProofCode, twilioTransferVoice,
  twilioUnavailableVoice, twilioUnverifiedNumber } from '../src/services/voice/telephony/twilio-call-wire.js'
import { createTwilioMediaSession } from '../src/services/voice/telephony/twilio-media-session.js'
import { twilioOutputClear, twilioOutputMark, twilioOutputMedia } from '../src/services/voice/telephony/twilio-media-wire.js'

const accountSid = `AC${'a'.repeat(32)}`
const callSid = `CA${'b'.repeat(32)}`
const streamSid = `MZ${'c'.repeat(32)}`
const callId = 'ee0d6517-fd82-4630-9ecb-16f190c29399'
const nonce = 'n'.repeat(32)
const frame = (value: unknown) => JSON.stringify(value)

test('TwiML discloses AI before connecting to a fixed WSS stream', () => {
  const xml = twilioConnectVoice({ mediaUrl: 'wss://api.nessie.works/realtime/twilio/media/', callId, nonce })
  assert.ok(xml.indexOf('AI assistant') < xml.indexOf('<Connect>'))
  for (const twiml of [xml, twilioUnavailableVoice(), twilioUnverifiedNumber(),
    twilioGatherProofCode({ actionUrl:
      `https://api.nessie.works/api/voice/telephone/proof?callId=${callId}&challengeId=${callId}` })]) {
    assert.match(twiml, /<Say voice="woman" language="en-US">/)
    assert.doesNotMatch(twiml, /<Say>/)
  }
  assert.match(xml, /<Parameter name="CallId"/)
  assert.match(xml, /<Parameter name="Nonce"/)
  assert.doesNotMatch(xml, /Record|SmsUrl|SmsMethod/)
  assert.throws(() => twilioConnectVoice({ mediaUrl: 'ws://api.nessie.works/media/', callId, nonce }),
    /fixed WSS URL/)
  assert.throws(() => twilioConnectVoice({ mediaUrl: 'wss://api.nessie.works/media/?token=secret',
    callId, nonce }), /fixed WSS URL/)
  assert.match(twilioTransferVoice({ to: '+447700900123', callerId: '+447700900456', maxDurationSeconds: 60,
    statusUrl: `https://api.example.test/api/voice/telephone/transfer-status?transferId=${callId}`,
    completeUrl: `https://api.example.test/api/voice/telephone/transfer-complete?transferId=${callId}` }),
    /<Dial callerId="\+447700900456" timeLimit="60"/)
})

test('media session binds the nonce, account, call, stream, order and codec before audio', () => {
  const receive = createTwilioMediaSession({ accountSid, callSid, callId, nonce })
  receive(frame({ event: 'connected', protocol: 'Call', version: '1.0.0' }))
  receive(frame({ event: 'start', sequenceNumber: '1', streamSid, start: {
    accountSid, callSid, streamSid, tracks: ['inbound'],
    mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000, channels: 1 },
    customParameters: { CallId: callId, Nonce: nonce },
  } }))
  const first = receive(frame({ event: 'media', sequenceNumber: '2', streamSid,
    media: { track: 'inbound', chunk: '1', timestamp: '0', payload: Buffer.alloc(160, 0xff).toString('base64') } }))
  assert.equal(first.audio?.length, 160)
  assert.equal(first.sequenceGap, 0)
  assert.equal(receive(frame({ event: 'mark', sequenceNumber: '4', streamSid,
    mark: { name: 'turn-1' } })).sequenceGap, 1)
  assert.throws(() => receive(frame({ event: 'media', sequenceNumber: '4', streamSid,
    media: { track: 'inbound', chunk: '2', timestamp: '20', payload: '////' } })), /sequence regressed/)
  receive(frame({ event: 'stop', sequenceNumber: '5', streamSid, stop: { accountSid, callSid } }))
  assert.throws(() => receive(frame({ event: 'media', sequenceNumber: '6', streamSid,
    media: { track: 'inbound', chunk: '2', timestamp: '20', payload: '////' } })), /out of order/)
})

test('a forged stream start and invalid audio never enter the model', () => {
  const receive = createTwilioMediaSession({ accountSid, callSid, callId, nonce })
  receive(frame({ event: 'connected', protocol: 'Call', version: '1.0.0' }))
  assert.throws(() => receive(frame({ event: 'start', sequenceNumber: '1', streamSid, start: {
    accountSid, callSid, streamSid, tracks: ['inbound'],
    mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000, channels: 1 },
    customParameters: { CallId: callId, Nonce: 'wrong' },
  } })), /not bound/)
  const genuine = createTwilioMediaSession({ accountSid, callSid, callId, nonce })
  genuine(frame({ event: 'connected', protocol: 'Call', version: '1.0.0' }))
  genuine(frame({ event: 'start', sequenceNumber: '1', streamSid, start: {
    accountSid, callSid, streamSid, tracks: ['inbound'],
    mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000, channels: 1 },
    customParameters: { CallId: callId, Nonce: nonce },
  } }))
  assert.throws(() => genuine(frame({ event: 'media', sequenceNumber: '2', streamSid,
    media: { track: 'inbound', chunk: '1', timestamp: '0', payload: 'not base64' } })), /base64/)
})

test('server media, mark and clear frames use the admitted stream only', () => {
  const media = JSON.parse(twilioOutputMedia(streamSid, Buffer.alloc(160, 0xff))) as { event: string;
    media: { payload: string } }
  assert.equal(media.event, 'media')
  assert.equal(Buffer.from(media.media.payload, 'base64').length, 160)
  assert.equal(JSON.parse(twilioOutputMark(streamSid, 'turn-1')).event, 'mark')
  assert.equal(JSON.parse(twilioOutputClear(streamSid)).event, 'clear')
  assert.throws(() => twilioOutputMedia(callSid, Buffer.alloc(160)), /invalid_string/)
})
