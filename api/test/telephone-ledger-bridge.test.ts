import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { WebSocket } from '@fastify/websocket'
import { createLedgerTelephoneBridge,
  type TelephoneSession } from '../src/services/voice/telephony/ledger-telephone-bridge.js'
import { createTelephoneAudioTurns, PCM16_24K } from '../src/services/voice/telephony/telephone-audio-turns.js'
import { parseVoiceDiscovery } from '../src/services/voice/telephony/ledger-telephone-models.js'

class Socket extends EventEmitter {
  readyState = 1
  bufferedAmount = 0
  sent: Array<Record<string, unknown>> = []
  send(value: string) { this.sent.push(JSON.parse(value) as Record<string, unknown>) }
  close() { this.readyState = 3 }
  message(value: unknown) { this.emit('message', Buffer.from(JSON.stringify(value)), false) }
}
const flush = async () => { await new Promise(resolve => setImmediate(resolve)) }
const base = { sessionId: 'session', callId: 'call', instructions: 'Answer the telephone.',
  history: [], tools: [], maxDurationSeconds: 60, maxResponses: 4 }
const openAi: TelephoneSession = { ...base, provider: 'openai', model: 'gpt-realtime', voice: 'marin',
  maxOutputTokens: 256 }
const setup = async (session: TelephoneSession = openAi) => {
  const socket = new Socket()
  const audio: Buffer[] = [], marks: string[] = [], receipts: string[] = []
  const text: unknown[] = []
  let clears = 0
  const promise = createLedgerTelephoneBridge({ socket: socket as unknown as WebSocket, session,
    sendAudio: frame => audio.push(frame), markAudio: mark => marks.push(mark), clearAudio: () => { clears++ },
    executeTool: async () => { throw new Error('No tools authorized') },
    onAssistantText: async entry => { text.push(entry) },
    onClosed: async receipt => { receipts.push(receipt) },
  })
  socket.emit('open')
  socket.message({ type: 'ledger.session.ready', maxResponses: 4,
    format: session.provider === 'xai' ? session.format : 'audio/pcmu' })
  const bridge = await promise
  return { socket, bridge, audio, marks, receipts, text, clears: () => clears }
}
const media = (audio: Buffer) => ({ audio })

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
    await f.bridge.receive({ played: f.marks[0]! })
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

test('two utterances during an unfinished response become one next turn', async () => {
  const f = await setup()
  try {
    for (let n = 0; n < 2; n++) {
      await f.bridge.receive(media(Buffer.alloc(960, 0)))
      await f.bridge.receive(media(Buffer.alloc(4800, 0xff)))
    }
    assert.equal(f.socket.sent.filter(e => e.type === 'audio.append').length, 0)
    f.socket.message({ type: 'ledger.response.finished', ordinal: 1, remainingResponses: 3 })
    await flush()
    const appended = f.socket.sent.filter(e => e.type === 'audio.append')
      .reduce((total, e) => total + Buffer.from(String(e.audio), 'base64').length, 0)
    assert.equal(appended, 2 * (960 + 4800))
    assert.equal(f.socket.sent.filter(e => e.type === 'response.create').length, 2)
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
    await f.bridge.receive({ played: f.marks[0]! })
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

test('the first frame names its provider and only the controls that provider has', async () => {
  const openAiCall = await setup()
  const grokCall = await setup({ ...base, provider: 'xai', model: 'grok-voice-3.0', voice: 'eve', format: 'audio/pcmu' })
  try {
    assert.deepEqual(openAiCall.socket.sent[0], { ...openAi, protocolVersion: '2' })
    assert.deepEqual(grokCall.socket.sent[0], { ...base, provider: 'xai', model: 'grok-voice-3.0', voice: 'eve',
      format: 'audio/pcmu', protocolVersion: '2' })
  } finally { await openAiCall.bridge.close(); await grokCall.bridge.close() }
})

test('24 kHz PCM sizes appends, playback frames and playback cursors by its own byte rate', async () => {
  const f = await setup({ ...base, provider: 'xai', model: 'grok-voice-3.0', voice: 'eve', format: 'audio/pcm' })
  try {
    f.socket.message({ type: 'response.output_audio.delta', item_id: 'item',
      delta: Buffer.alloc(19_200, 0).toString('base64') })
    await flush()
    assert.deepEqual(f.audio.map(a => a.length), [9600, 9600])
    await f.bridge.receive({ played: f.marks[0]! })
    const loud = Buffer.alloc(5760)
    for (let offset = 0; offset < loud.length; offset += 2) loud.writeInt16LE(offset % 4 ? 8000 : -8000, offset)
    await f.bridge.receive(media(loud))
    assert.equal(f.clears(), 1)
    assert.deepEqual(f.socket.sent.at(-1), { type: 'response.interrupt', itemId: 'item', audioEndMs: 200 })
    await f.bridge.receive(media(Buffer.alloc(28_800, 0)))
    f.socket.message({ type: 'ledger.response.finished', ordinal: 1, remainingResponses: 3 })
    await flush()
    const appends = f.socket.sent.filter(e => e.type === 'audio.append')
      .map(e => Buffer.from(String(e.audio), 'base64').length)
    // 60 ms of speech and the 600 ms of silence that closed it, in half-second appends.
    assert.deepEqual(appends, [24_000, 10_560])
  } finally { await f.bridge.close() }
})

test('PCM turn detection reads 16-bit samples and the PCM byte rate', () => {
  const turns = createTelephoneAudioTurns(PCM16_24K)
  const loud = Buffer.alloc(9600)
  for (let offset = 0; offset < loud.length; offset += 2) loud.writeInt16LE(offset % 4 ? 4000 : -4000, offset)
  assert.equal(turns.push(Buffer.alloc(9600, 0)).turn, null)
  assert.equal(turns.push(loud).started, true)
  assert.equal(turns.push(Buffer.alloc(9600, 0)).turn, null)
  assert.equal(turns.push(Buffer.alloc(19_200, 0)).turn?.length, 48_000)
})

test('voice discovery keeps the providers it speaks and skips the rest', () => {
  const limits = { maxResponses: 32, maxDurationSeconds: 900 }
  const parsed = parseVoiceDiscovery({ protocolVersion: '2', models: [
    { provider: 'openai', model: 'gpt-realtime-2.1', voices: [{ provider: 'openai', voice: 'marin' }],
      transport: '/v1/voice/openai/session', protocolVersion: '2', format: 'audio/pcmu',
      limits: { ...limits, maxOutputTokens: 4096 } },
    { provider: 'xai', model: 'grok-voice-3.0', voices: [{ provider: 'xai', voice: 'eve' }],
      transport: '/v1/voice/xai/session', protocolVersion: '2', formats: ['audio/pcmu', 'audio/pcm'], limits },
    { provider: 'future', model: 'next', voices: [], transport: '/v1/voice/future/session', protocolVersion: '2' },
    { provider: 'xai', model: 'grok-voice-3.0', voices: [], transport: '/v1/voice/openai/session',
      protocolVersion: '2', formats: ['audio/pcmu'], limits },
  ], unavailable: [{ provider: 'gemini', reason: 'final_usage_evidence_unverified', blockers: [] }, { reason: 'x' }] })
  assert.deepEqual(parsed.models.map(model => model.provider), ['openai', 'xai'])
  assert.deepEqual(parsed.unavailable.map(item => item.provider), ['gemini'])
  assert.throws(() => parseVoiceDiscovery({ protocolVersion: '1', models: [], unavailable: [] }))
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
