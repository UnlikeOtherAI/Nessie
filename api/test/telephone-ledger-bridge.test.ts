import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { WebSocket } from '@fastify/websocket'
import { createLedgerTelephoneBridge } from '../src/services/voice/telephony/ledger-telephone-bridge.js'
import { createTelephoneAudioTurns } from '../src/services/voice/telephony/telephone-audio-turns.js'
import { successorTelephoneSession, telephoneSessionFrame }
  from '../src/services/voice/telephony/ledger-telephone-session.js'
import { telephoneWarningBeeps, type TelephoneCallEnding }
  from '../src/services/voice/telephony/telephone-call-ending.js'

class Socket extends EventEmitter {
  readyState = 1
  bufferedAmount = 0
  sent: Array<Record<string, unknown>> = []
  send(value: string) { this.sent.push(JSON.parse(value) as Record<string, unknown>) }
  close() { this.readyState = 3 }
  message(value: unknown) { this.emit('message', Buffer.from(JSON.stringify(value)), false) }
}
const flush = async () => { await new Promise(resolve => setImmediate(resolve)) }
const setup = async (options: { requireOccurrence?: () => Promise<void>; maxResponses?: number; tools?: string[]
  ending?: { at: number; reason: TelephoneCallEnding } } = {}) => {
  const sockets: Socket[] = []
  const maxResponses = options.maxResponses ?? 4
  const audio: Buffer[] = [], marks: string[] = [], receipts: string[] = []
  const endings: Array<TelephoneCallEnding | null> = []
  const text: unknown[] = []
  let clears = 0
  const executed: string[] = []
  const promise = createLedgerTelephoneBridge({
    requireOccurrence: options.requireOccurrence ?? (async () => {}),
    openSocket: async () => {
      const opened = new Socket()
      sockets.push(opened)
      return opened as unknown as WebSocket
    },
    session: { sessionId: 'session', callId: 'call', model: 'gpt-realtime', voice: 'marin',
      instructions: 'Answer the telephone.', history: [], maxOutputTokens: 256,
      tools: (options.tools ?? []).map(name => ({ type: 'function' as const, name, description: name,
        parameters: {} })),
      maxDurationSeconds: 60, maxResponses },
    ending: options.ending ?? { at: Date.now() + 3_600_000, reason: 'time_limit' },
    sendAudio: frame => audio.push(frame), markAudio: mark => marks.push(mark), clearAudio: () => { clears++ },
    executeTool: async name => {
      if (!options.tools?.includes(name)) throw new Error('No tools authorized')
      executed.push(name)
      return 'Found it'
    },
    onAssistantText: async entry => { text.push(entry) },
    onClosed: async (receipt, endedFor) => { receipts.push(receipt); endings.push(endedFor) },
  })
  await flush()
  const socket = sockets[0]!
  const admit = (target: Socket, responses = maxResponses) => {
    target.emit('open')
    target.message({ type: 'ledger.session.ready', format: 'audio/pcmu', maxResponses: responses })
  }
  admit(socket)
  const bridge = await promise
  return { socket, sockets, executed, admit, bridge, audio, marks, receipts, endings, text, clears: () => clears }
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

test('thirty seconds of talk without a pause becomes a turn and the call goes on', () => {
  const turns = createTelephoneAudioTurns()
  const sent: Buffer[] = []
  for (let n = 0; n < 75; n++) {
    const result = turns.push(Buffer.alloc(3200, 0))
    if (result.turn) sent.push(result.turn)
  }
  assert.deepEqual(sent.map(turn => turn.length), [240_000])
  assert.equal(turns.push(Buffer.alloc(160, 0)).started, true)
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

const speak = async (bridge: Awaited<ReturnType<typeof setup>>['bridge']) => {
  await bridge.receive(media(Buffer.alloc(960, 0)))
  await bridge.receive(media(Buffer.alloc(4800, 0xff)))
}
const finished = (socket: Socket) =>
  socket.message({ type: 'ledger.response.finished', ordinal: 1, remainingResponses: 0 })
const types = (socket: Socket) => socket.sent.map(event => event.type)

test('a spent Ledger session continues the call in a successor instead of ending it', async () => {
  const f = await setup({ maxResponses: 1 })
  try {
    f.socket.message({ type: 'response.output_audio_transcript.done', item_id: 'item-1', content_index: 0,
      transcript: 'Hello, how can I help?' })
    finished(f.socket)
    await flush()
    assert.equal(f.sockets.length, 1)
    assert.equal(types(f.socket).includes('session.end'), false)
    await speak(f.bridge)
    assert.equal(f.socket.sent.at(-1)?.type, 'session.end')
    await speak(f.bridge)
    f.socket.message({ type: 'ledger.session.finished', receipt: 'recorded' })
    await flush()
    const next = f.sockets[1]!
    f.socket.emit('close')
    f.admit(next)
    await flush()
    const frame = next.sent[0]!
    assert.equal(frame.callId, 'call:2')
    assert.equal(frame.sessionId, 'session:2')
    assert.equal(frame.maxResponses, 1)
    assert.match(String(frame.instructions), /already in progress/)
    assert.deepEqual(frame.history, [{ role: 'assistant', text: 'Hello, how can I help?' }])
    assert.deepEqual(types(next).slice(1), ['audio.append', 'audio.append', 'response.create'])
    assert.deepEqual(f.receipts, [])
  } finally { await f.bridge.close() }
})

test('a tool result that needs another response follows the call into its successor', async () => {
  const f = await setup({ maxResponses: 1, tools: ['web_search'] })
  try {
    f.socket.message({ type: 'response.function_call_arguments.done', name: 'web_search',
      call_id: 'tool-1', arguments: '{"query":"trains"}' })
    finished(f.socket)
    await flush()
    f.socket.message({ type: 'ledger.session.finished', receipt: 'recorded' })
    await flush()
    const next = f.sockets[1]!
    f.admit(next)
    await flush()
    assert.deepEqual(next.sent[0]?.history, [
      { type: 'function_call', call_id: 'tool-1', name: 'web_search', arguments: '{"query":"trains"}' },
      { type: 'function_call_output', call_id: 'tool-1', output: 'Found it' },
    ])
    assert.deepEqual(types(next).slice(1), ['response.create'])
  } finally { await f.bridge.close() }
})

test('hanging up while a session is being replaced opens no further paid session', async () => {
  const f = await setup({ maxResponses: 1 })
  finished(f.socket)
  await flush()
  await speak(f.bridge)
  await f.bridge.close()
  f.socket.message({ type: 'ledger.session.finished', receipt: 'recorded' })
  await flush()
  assert.equal(f.sockets.length, 1)
  assert.deepEqual(f.receipts, ['recorded'])
})

test('withdrawn call admission stops tool execution and replacement provider sessions', async () => {
  for (const boundary of ['tool', 'successor'] as const) {
    let allowed = true
    const f = await setup({ maxResponses: 1, tools: ['web_search'], requireOccurrence: async () => {
      if (!allowed) throw new Error('Call authority withdrawn')
    } })
    try {
      allowed = boundary === 'successor'
      f.socket.message({ type: 'response.function_call_arguments.done', name: 'web_search',
        call_id: 'test-tool', arguments: '{"query":"trains"}' })
      finished(f.socket)
      await flush()
      assert.deepEqual(f.executed, boundary === 'tool' ? [] : ['web_search'])
      allowed = false
      f.socket.message({ type: 'ledger.session.finished', receipt: 'recorded' })
      await flush()
      assert.equal(f.sockets.length, 1)
      assert.deepEqual(f.receipts, ['held'])
    } finally { await f.bridge.close() }
  }
})

test('a successor keeps the newest turns within what Ledger accepts', () => {
  const first = { sessionId: 'session', callId: 'call', model: 'gpt-realtime', voice: 'marin',
    instructions: 'Answer.', history: [], tools: [], maxOutputTokens: 256, maxDurationSeconds: 60,
    maxResponses: 32 }
  const turns = Array.from({ length: 101 }, (_, n) => ({ role: 'assistant' as const, text: `turn ${n}` }))
  const many = successorTelephoneSession({ first, spoken: turns, segment: 2, maxDurationSeconds: 30 })
  assert.equal(many.history.length, 100)
  assert.deepEqual(many.history.at(-1), { role: 'assistant', text: 'turn 100' })
  const large = 'x'.repeat(60_000)
  const heavy = successorTelephoneSession({ first, segment: 3, maxDurationSeconds: 30, spoken: [
    { type: 'function_call', call_id: 'a', name: 'web_search', arguments: large },
    { type: 'function_call_output', call_id: 'a', output: large },
    ...Array.from({ length: 3 }, () => ({ role: 'assistant' as const, text: large })),
  ] })
  assert.equal(heavy.history.length, 3)
  assert.ok(JSON.stringify(telephoneSessionFrame(heavy)).length <= 262_144)
})

const played = (bridge: Awaited<ReturnType<typeof setup>>['bridge'], mark: string) =>
  bridge.receive({ event: { event: 'mark', streamSid: 'stream', sequenceNumber: '9', mark: { name: mark } },
    sequenceGap: 0 })

test('a long call replaces each Ledger session before it ages out and is never ended for its length', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const f = await setup({ ending: { at: Date.now() + 14_400_000, reason: 'time_limit' } })
  try {
    assert.equal(f.socket.sent[0]?.maxDurationSeconds, 900)
    f.socket.message({ type: 'ledger.response.finished', ordinal: 1, remainingResponses: 3 })
    await flush()
    // Fourteen minutes in, a minute before Ledger would end the session itself.
    t.mock.timers.tick(840_000)
    assert.equal(f.socket.sent.at(-1)?.type, 'session.end')
    f.socket.message({ type: 'ledger.session.finished', receipt: 'recorded' })
    await flush()
    const next = f.sockets[1]!
    f.admit(next)
    await flush()
    assert.equal(next.sent[0]?.callId, 'call:2')
    assert.equal(next.sent[0]?.maxDurationSeconds, 900)
    await speak(f.bridge)
    assert.equal(next.sent.at(-1)?.type, 'response.create')
    assert.deepEqual(f.receipts, [])
    assert.equal(f.audio.length, 0)
  } finally { await f.bridge.close() }
})

test('a call whose credits cannot be extended beeps a minute before the end and carries on', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const f = await setup({ ending: { at: Date.now() + 240_000, reason: 'credits_exhausted' } })
  try {
    f.socket.message({ type: 'response.output_audio.delta', item_id: 'item',
      delta: Buffer.alloc(1600, 0xff).toString('base64') })
    f.socket.message({ type: 'ledger.response.finished', ordinal: 1, remainingResponses: 3 })
    await flush()
    t.mock.timers.tick(180_000)
    // The beeps wait until the agent's sentence has been heard.
    assert.equal(f.audio.length, 1)
    await played(f.bridge, f.marks[0]!)
    assert.deepEqual(Buffer.concat(f.audio.slice(1)), telephoneWarningBeeps())
    assert.equal(f.marks.length, 1)
    await speak(f.bridge)
    assert.equal(f.socket.sent.at(-1)?.type, 'response.create')
    assert.deepEqual(f.receipts, [])
  } finally { await f.bridge.close() }
})

test('the agent is told to say goodbye in the call\'s language before the line drops', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const f = await setup({ ending: { at: Date.now() + 240_000, reason: 'credits_exhausted' } })
  f.socket.message({ type: 'response.output_audio_transcript.done', item_id: 'item-1', content_index: 0,
    transcript: 'Dobrý den, jak vám mohu pomoci?' })
  f.socket.message({ type: 'ledger.response.finished', ordinal: 1, remainingResponses: 3 })
  await flush()
  t.mock.timers.tick(220_000)
  assert.equal(f.socket.sent.at(-1)?.type, 'session.end')
  f.socket.message({ type: 'ledger.session.finished', receipt: 'recorded' })
  await flush()
  const goodbye = f.sockets[1]!
  f.admit(goodbye, 1)
  await flush()
  const frame = goodbye.sent[0]!
  assert.equal(frame.maxResponses, 1)
  assert.match(String(frame.instructions), /run out of credits/)
  assert.match(String(frame.instructions), /in the language you have been speaking/)
  assert.deepEqual(frame.history, [{ role: 'assistant', text: 'Dobrý den, jak vám mohu pomoci?' }])
  // The goodbye is asked for at once, without waiting for the caller.
  assert.deepEqual(types(goodbye).slice(1), ['response.create'])
  await speak(f.bridge)
  goodbye.message({ type: 'response.output_audio.delta', item_id: 'bye',
    delta: Buffer.alloc(1600, 0xff).toString('base64') })
  goodbye.message({ type: 'ledger.response.finished', ordinal: 1, remainingResponses: 0 })
  await flush()
  assert.equal(types(goodbye).includes('session.end'), false)
  assert.equal(types(goodbye).includes('audio.append'), false)
  await played(f.bridge, f.marks.at(-1)!)
  assert.equal(goodbye.sent.at(-1)?.type, 'session.end')
  goodbye.message({ type: 'ledger.session.finished', receipt: 'recorded' })
  await flush()
  assert.deepEqual(f.receipts, ['recorded'])
  assert.deepEqual(f.endings, ['credits_exhausted'])
})

test('a person hanging up records no funded ending', async () => {
  const f = await setup()
  f.socket.message({ type: 'ledger.response.finished', ordinal: 1, remainingResponses: 3 })
  await flush()
  await f.bridge.close()
  f.socket.message({ type: 'ledger.session.finished', receipt: 'recorded' })
  await flush()
  assert.deepEqual(f.endings, [null])
})

test('the caller talking twice before the agent can answer is answered as one turn', async () => {
  const f = await setup()
  try {
    await speak(f.bridge)
    await speak(f.bridge)
    assert.equal(types(f.socket).includes('audio.append'), false)
    f.socket.message({ type: 'ledger.response.finished', ordinal: 1, remainingResponses: 3 })
    await flush()
    const appended = f.socket.sent.filter(event => event.type === 'audio.append')
    assert.equal(Buffer.concat(appended.map(event => Buffer.from(String(event.audio), 'base64'))).length, 11_520)
    assert.equal(f.socket.sent.at(-1)?.type, 'response.create')
    assert.deepEqual(f.receipts, [])
  } finally { await f.bridge.close() }
})
