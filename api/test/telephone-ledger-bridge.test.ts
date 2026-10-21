import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { WebSocket } from '@fastify/websocket'
import { createLedgerTelephoneBridge } from '../src/services/voice/telephony/ledger-telephone-bridge.js'
import { createTelephoneAudioTurns } from '../src/services/voice/telephony/telephone-audio-turns.js'

class Socket extends EventEmitter {
  readyState = 1
  bufferedAmount = 0
  sent: Array<Record<string, unknown>> = []
  send(value: string) { this.sent.push(JSON.parse(value) as Record<string, unknown>) }
  close() { this.readyState = 3 }
  message(value: unknown) { this.emit('message', Buffer.from(JSON.stringify(value)), false) }
}
const flush = async () => { await new Promise(resolve => setImmediate(resolve)) }
const setup = async () => {
  const socket = new Socket()
  const audio: Buffer[] = [], marks: string[] = [], receipts: string[] = []
  const text: unknown[] = []
  let clears = 0
  const promise = createLedgerTelephoneBridge({ socket: socket as unknown as WebSocket,
    session: { sessionId: 'session', callId: 'call', model: 'gpt-realtime', voice: 'marin',
      instructions: 'Answer the telephone.', history: [], tools: [], maxOutputTokens: 256,
      maxDurationSeconds: 60, maxResponses: 4 },
    sendAudio: frame => audio.push(frame), markAudio: mark => marks.push(mark), clearAudio: () => { clears++ },
    executeTool: async () => { throw new Error('No tools authorized') },
    onAssistantText: async entry => { text.push(entry) },
    onClosed: async receipt => { receipts.push(receipt) },
  })
  socket.emit('open')
  socket.message({ type: 'ledger.session.ready', format: 'audio/pcmu', maxResponses: 4 })
  const bridge = await promise
  return { socket, bridge, audio, marks, receipts, text, clears: () => clears }
}
const media = (audio: Buffer) => ({ event: { event: 'media' as const, streamSid: 'stream', sequenceNumber: '2',
  media: { track: 'inbound' as const, chunk: '1', timestamp: '0', payload: audio.toString('base64') } },
  audio, sequenceGap: 0 })

test('telephone VAD discards silence and requires sustained acoustic activity', () => {
  const turns = createTelephoneAudioTurns()
  for (let n = 0; n < 100; n++) assert.equal(turns.push(Buffer.alloc(160, 0xff)).turn, null)
  turns.push(Buffer.alloc(160, 0))
  assert.equal(turns.push(Buffer.alloc(4800, 0xff)).turn, null)
  turns.push(Buffer.alloc(960, 0))
  assert.ok(turns.push(Buffer.alloc(4800, 0xff)).turn)
})

test('PCMU output is chunked and interruption uses acknowledged playback only', async () => {
  const f = await setup()
  try {
    f.socket.message({ type: 'response.output_audio.delta', item_id: 'item',
      delta: Buffer.alloc(3200, 0xff).toString('base64') })
    await flush()
    assert.deepEqual(f.audio.map(a => a.length), [1600, 1600])
    await f.bridge.receive({ event: { event: 'mark', streamSid: 'stream', sequenceNumber: '3',
      mark: { name: f.marks[0]! } }, sequenceGap: 0 })
    await f.bridge.receive(media(Buffer.alloc(960, 0)))
    assert.equal(f.clears(), 1)
    assert.deepEqual(f.socket.sent.at(-1), { type: 'response.interrupt', itemId: 'item', audioEndMs: 200 })
    await f.bridge.receive(media(Buffer.alloc(4800, 0xff)))
    assert.equal(f.socket.sent.filter(e => e.type === 'audio.append').length, 0)
    f.socket.message({ type: 'ledger.response.finished', ordinal: 1, remainingResponses: 3 })
    await flush()
    assert.equal(f.socket.sent.filter(e => e.type === 'audio.append').length, 1)
    assert.equal(f.socket.sent.at(-1)?.type, 'response.create')
  } finally { await f.bridge.close() }
})

test('unexpected tools close with held billing evidence', async () => {
  const f = await setup()
  f.socket.message({ type: 'response.function_call_arguments.done', name: 'read_private_calendar',
    call_id: 'tool', arguments: '{}' })
  await flush()
  assert.deepEqual(f.receipts, ['held'])
  assert.equal(f.socket.readyState, 3)
})

test('idle close requests settlement and preserves recorded result', async () => {
  const f = await setup()
  f.socket.message({ type: 'ledger.response.finished', ordinal: 1, remainingResponses: 3 })
  await flush()
  await f.bridge.close()
  assert.equal(f.socket.sent.at(-1)?.type, 'session.end')
  f.socket.message({ type: 'ledger.session.finished', receipt: 'recorded' })
  await flush()
  assert.deepEqual(f.receipts, ['recorded'])
})

test('a response cannot start while the previous speech is still queued for playback', async () => {
  const f = await setup()
  try {
    f.socket.message({ type: 'response.output_audio.delta', item_id: 'item',
      delta: Buffer.alloc(1600, 0xff).toString('base64') })
    f.socket.message({ type: 'ledger.response.finished', ordinal: 1, remainingResponses: 3 })
    await flush()
    assert.equal(f.socket.sent.filter(e => e.type === 'response.create').length, 1)
    await f.bridge.receive({ event: { event: 'mark', streamSid: 'stream', sequenceNumber: '3',
      mark: { name: f.marks[0]! } }, sequenceGap: 0 })
    await f.bridge.receive(media(Buffer.alloc(960, 0)))
    await f.bridge.receive(media(Buffer.alloc(4800, 0xff)))
    assert.equal(f.clears(), 0)
    assert.equal(f.socket.sent.filter(e => e.type === 'response.create').length, 2)
  } finally { await f.bridge.close() }
})

test('an incomplete response retains the hold when the caller disconnects', async () => {
  const f = await setup()
  await f.bridge.close()
  assert.deepEqual(f.receipts, ['held'])
  assert.equal(f.socket.sent.some(e => e.type === 'session.end'), false)
})

test('an overlong telephone utterance is refused before sending it to Ledger', () => {
  const turns = createTelephoneAudioTurns()
  for (let n = 0; n < 75; n++) turns.push(Buffer.alloc(3200, 0))
  assert.throws(() => turns.push(Buffer.alloc(160, 0)), /30 seconds/)
})

test('only provider assistant text is retained with its immutable item identity', async () => {
  const f = await setup()
  try {
    f.socket.message({ type: 'conversation.item.input_audio_transcription.completed', transcript: 'caller speech' })
    f.socket.message({ type: 'response.output_audio_transcript.done', item_id: 'item-1', content_index: 0,
      transcript: 'Generated answer' })
    await flush()
    assert.deepEqual(f.text, [{ itemId: 'item-1', contentIndex: 0, text: 'Generated answer' }])
  } finally { await f.bridge.close() }
})
