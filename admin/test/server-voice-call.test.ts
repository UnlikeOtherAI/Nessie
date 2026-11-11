import assert from 'node:assert/strict'
import test from 'node:test'

import { createVoiceCall } from '../src/facades/voice/voice-call-client.js'
import type { VoiceCallState } from '../src/facades/voice/voice-call-state.js'

type Frame = Record<string, unknown>

class Socket {
  static OPEN = 1
  static instances: Socket[] = []
  readyState = Socket.OPEN
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string | ArrayBuffer }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  binaryType = ''
  sent: Frame[] = []

  constructor(readonly url: string) {
    Socket.instances.push(this)
    queueMicrotask(() => this.onopen?.())
  }

  send(value: string): void { this.sent.push(JSON.parse(value) as Frame) }
  emit(frame: Frame): void { this.onmessage?.({ data: JSON.stringify(frame) }) }
  audio(bytes: number): void { this.onmessage?.({ data: new ArrayBuffer(bytes) }) }
  close(): void { this.readyState = 3; this.onclose?.() }
}

type Source = { onended: (() => void) | null; stopped: boolean }

const installBrowserFakes = () => {
  const sources: Source[] = []
  const originals = new Map<string, PropertyDescriptor | undefined>()
  const set = (name: string, value: unknown): void => {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, value, writable: true })
  }
  class AudioContextFake {
    currentTime = 0
    audioWorklet = { addModule: async () => undefined }
    destination = {}
    constructor(readonly options: { sampleRate: number }) {}
    createGain() { return { connect: () => undefined, gain: { value: 1 } } }
    createMediaStreamSource() { return { connect: () => undefined, disconnect: () => undefined } }
    createBuffer(_channels: number, length: number) {
      return { duration: length / 24_000, getChannelData: () => new Float32Array(length) }
    }
    createBufferSource() {
      const source: Source & Record<string, unknown> = { onended: null, stopped: false, buffer: null,
        connect: () => undefined, start: () => undefined,
        stop: () => { source.stopped = true } }
      sources.push(source)
      return source
    }
    async resume() { return undefined }
    async close() { return undefined }
  }
  const rates: number[] = []
  class AudioWorkletNodeFake {
    port = { onmessage: null, postMessage: () => undefined }
    constructor(_context: unknown, _name: string, options: { processorOptions: { targetSampleRate: number } }) {
      rates.push(options.processorOptions.targetSampleRate)
    }
    connect() { return undefined }
    disconnect() { return undefined }
  }
  Socket.instances = []
  set('WebSocket', Socket)
  set('AudioContext', AudioContextFake)
  set('AudioWorkletNode', AudioWorkletNodeFake)
  set('window', { location: { href: 'https://acme.nessie.test/team/agents' } })
  set('navigator', { mediaDevices: { getUserMedia: async () => ({
    getTracks: () => [{ stop: () => undefined }],
  }) } })
  return { sources, rates, restore: () => {
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  } }
}

const tick = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)) }

const serverSession = {
  transport: 'server', voiceSessionId: '00000000-0000-4000-8000-000000000002', provider: 'xai',
  model: 'grok-voice-3.0', voiceName: 'Eve', sampleRate: 24_000,
  limits: { maxDurationMs: 900_000, maxToolCalls: 40 },
  channelId: '00000000-0000-4000-8000-000000000003', threadId: '00000000-0000-4000-8000-000000000004',
  agentId: '00000000-0000-4000-8000-000000000005', agentName: 'Nessie',
}

test('a Grok call streams through Nessie, acknowledges played speech and records on hang-up', async () => {
  const fakes = installBrowserFakes()
  const states: VoiceCallState[] = []
  const written: string[] = []
  const minimums: number[] = []
  const api = {
    ensureInstallation: async () => 'installation-1',
    startSession: async () => serverSession,
  }
  const call = createVoiceCall({ api: api as never, onState: (state) => states.push(state),
    onRecordWritten: (threadId) => written.push(threadId),
    mediaToken: async (minimum) => { minimums.push(minimum); return 'fresh-token' } })
  try {
    await call.start({ agentId: serverSession.agentId, threadId: serverSession.threadId })
    const socket = Socket.instances.at(-1)!
    assert.equal(socket.url, `wss://acme.nessie.test/api/voice/sessions/${serverSession.voiceSessionId}/media?token=fresh-token`)
    assert.ok(minimums[0]! > serverSession.limits.maxDurationMs, 'the token must outlive the longest call')
    assert.deepEqual(fakes.rates, [16_000, 24_000], 'the microphone is proven, then reopened at 24 kHz')
    assert.equal(states.at(-1)?.agentName, 'Nessie')

    socket.emit({ type: 'ready' })
    assert.equal(states.at(-1)?.phase, 'live')

    const before = fakes.sources.length
    socket.audio(960)
    socket.emit({ type: 'mark', mark: 'ledger-1' })
    assert.equal(socket.sent.length, 0, 'a mark is acknowledged only once its audio played')
    assert.equal(states.at(-1)?.assistantSpeaking, true)
    fakes.sources[before]!.onended?.()
    assert.deepEqual(socket.sent, [{ type: 'played', mark: 'ledger-1' }])
    assert.equal(states.at(-1)?.assistantSpeaking, false)

    socket.audio(960)
    socket.emit({ type: 'mark', mark: 'ledger-2' })
    socket.emit({ type: 'clear' })
    assert.equal(fakes.sources.at(-1)!.stopped, true, 'talking over the agent drops its queued speech')
    assert.equal(socket.sent.length, 1, 'dropped speech is never reported as played')

    socket.emit({ type: 'assistant_text', text: 'Here is the answer.' })
    assert.deepEqual(states.at(-1)?.transcript.map(line => [line.speaker, line.text]),
      [['assistant', 'Here is the answer.']])

    const ending = call.end()
    await tick()
    assert.deepEqual(socket.sent.at(-1), { type: 'end' })
    socket.emit({ type: 'ended', outcome: 'recorded' })
    await ending
    assert.deepEqual(written, [serverSession.threadId])
    assert.equal(states.at(-1)?.phase, 'idle')
  } finally {
    call.dispose()
    fakes.restore()
  }
})

test('a Grok call ended by Nessie before it was admitted reads as a failure', async () => {
  const fakes = installBrowserFakes()
  const states: VoiceCallState[] = []
  const api = { ensureInstallation: async () => 'installation-1', startSession: async () => serverSession }
  const call = createVoiceCall({ api: api as never, onState: (state) => states.push(state),
    mediaToken: async () => 'fresh-token' })
  try {
    await call.start({ agentId: serverSession.agentId, threadId: serverSession.threadId })
    Socket.instances.at(-1)!.emit({ type: 'ended', outcome: 'failed' })
    assert.equal(states.at(-1)?.phase, 'failed')
  } finally {
    call.dispose()
    fakes.restore()
  }
})
