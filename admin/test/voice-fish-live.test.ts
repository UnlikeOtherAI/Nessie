import assert from 'node:assert/strict'
import test from 'node:test'
import { decode, encode } from '@msgpack/msgpack'
import { openFishCall } from '../src/facades/voice/fish-live-transport.js'
import { collectTranscript } from '../src/facades/voice/voice-transcript-collector.js'

test('Fish sends audio only after session.started and dispatches committed turns', async (t) => {
  const sockets: Socket[] = []
  class Socket {
    static OPEN = 1
    readyState = 1
    bufferedAmount = 0
    onopen?: () => void
    onmessage?: (event: { data: ArrayBuffer }) => void
    sent: unknown[] = []
    constructor(readonly url: string, readonly protocols: string[]) { sockets.push(this) }
    close() { this.readyState = 3 }
    send(bytes: Uint8Array) { this.sent.push(decode(bytes)) }
    receive(frame: object) { this.onmessage?.({ data: encode(frame).slice().buffer }) }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket')!
  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: Socket })
  t.after(() => Object.defineProperty(globalThis, 'WebSocket', original))
  const turns: string[] = []
  const audio: number[] = []
  const transcript = collectTranscript()
  const hooks = {
    playback: { enqueue: (pcm: Int16Array) => audio.push(...pcm), setMuted() {}, flush() {}, stop: async () => {} },
    transcript, publish() {}, onTurn: async (text: string) => { turns.push(text) },
    onTranscript() {}, onFail: assert.fail,
  }
  assert.throws(() => openFishCall('ordinary-key', hooks))
  const call = openFishCall('ek-fish-fixture', hooks)
  t.after(call.close)
  const socket = sockets[0]!
  assert.equal(socket.url, 'wss://api.fish.audio/v1/duplex/converse')
  assert.deepEqual(socket.protocols, ['bearer', 'ek-fish-fixture'])
  socket.onopen?.()
  call.audio(Int16Array.of(1))
  assert.equal(socket.sent.length, 1)
  assert.equal(Object.hasOwn(socket.sent[0] as object, 'voice'), false)
  socket.receive({ type: 'session.started' })
  call.audio(Int16Array.of(513))
  assert.deepEqual(socket.sent[1], { type: 'audio', data: Uint8Array.of(1, 2) })
  socket.receive({ type: 'audio', data: Uint8Array.of(2, 1) })
  assert.deepEqual(audio, [258])
  socket.receive({ type: 'turn.eager', text: 'draft' })
  socket.receive({ type: 'turn.committed', kind: 'aside', text: 'aside', turn_id: 'aside' })
  socket.receive({ type: 'turn.committed', kind: 'turn', text: 'Hello', turn_id: 'one' })
  assert.deepEqual(turns, ['Hello'])
  call.speak('Hello back')
  assert.equal((socket.sent[2] as { text: string }).text, 'Hello back')
  socket.receive({ type: 'reply.done', heard_text: 'Hello', unheard_text: ' back' })
  assert.deepEqual(transcript.lines().map(line => line.text), ['Hello', 'Hello'])
  call.close()
  call.audio(Int16Array.of(3))
  assert.equal(socket.sent.length, 3)
  const selected = openFishCall('ek-fish-fixture', { ...hooks, voiceName: 'Clara' })
  t.after(selected.close)
  const selectedSocket = sockets[1]!
  selectedSocket.onopen?.()
  assert.deepEqual((selectedSocket.sent[0] as { voice: object }).voice, {
    reference_id: '1c8ce946e6c847e6a3b32a88cce2a1e4',
  })
})
