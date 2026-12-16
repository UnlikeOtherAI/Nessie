import assert from 'node:assert/strict'
import test from 'node:test'

import { createVoiceCall } from '../src/facades/voice/voice-call-client.js'
import { GEMINI_LIVE_URL } from '../src/facades/voice/gemini-live-protocol.js'

type Frame = Record<string, unknown>

class Socket {
  static OPEN = 1
  static instances: Socket[] = []
  readyState = Socket.OPEN
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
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
  close(): void { this.readyState = 3; this.onclose?.() }
}

type AudioProbe = { mic?: (value: { data: ArrayBuffer }) => void; played: number; stopped: number }

const installBrowserFakes = (probe?: AudioProbe): (() => void) => {
  const originals = new Map<string, PropertyDescriptor | undefined>()
  const set = (name: string, value: unknown): void => {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, value, writable: true })
  }
  class AudioContextFake {
    currentTime = 0
    audioWorklet = { addModule: async () => undefined }
    destination = {}
    createGain() { return { connect: () => undefined, gain: { value: 1 } } }
    createMediaStreamSource() { return { connect: () => undefined, disconnect: () => undefined } }
    createBuffer(_channels: number, length: number, rate: number) {
      return { duration: length / rate, getChannelData: () => new Float32Array(length) }
    }
    createBufferSource() {
      return { connect() {}, start() { if (probe) probe.played++ }, stop() { if (probe) probe.stopped++ } }
    }
    async resume() { return undefined }
    async close() { return undefined }
  }
  class AudioWorkletNodeFake extends EventTarget {
    port = { onmessage: null as AudioProbe['mic'] | null, postMessage: () => undefined }
    constructor() {
      super()
      if (probe) probe.mic = (frame) => this.port.onmessage?.(frame)
    }
    connect() { return undefined }
    disconnect() { return undefined }
  }
  Socket.instances = []
  set('WebSocket', Socket)
  set('AudioContext', AudioContextFake)
  set('AudioWorkletNode', AudioWorkletNodeFake)
  set('navigator', { mediaDevices: { getUserMedia: async () => ({
    getTracks: () => [{ stop: () => undefined }],
  }) } })
  return () => {
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
}

const tick = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

const credential = {
  voiceSessionId: '00000000-0000-4000-8000-000000000001',
  ledgerSessionId: 'ledger-1',
  accessToken: 'auth_tokens/initial', websocketUrl: GEMINI_LIVE_URL,
  model: 'gemini-4-live', expiresAt: new Date(Date.now() + 120_000).toISOString(),
  newSessionExpiresAt: new Date(Date.now() + 30_000).toISOString(),
  voiceName: 'Puck', systemInstruction: 'Speak clearly.', seedTurns: [],
  functionDeclarations: [{ name: 'tool_catalog', parameters: { type: 'OBJECT' } }],
  catalogRevision: 'initial', catalogSequence: 0, limits: {}, channelId: 'channel-1', threadId: 'thread-1',
  agentId: 'agent-1', agentName: 'Nessie',
}

const namesInSetup = (socket: Socket): string[] => {
  const setup = socket.sent.find((frame) => 'setup' in frame)?.['setup'] as {
    tools: Array<{ functionDeclarations: Array<{ name: string }> }>
  }
  return setup.tools[0]!.functionDeclarations.map((item) => item.name)
}

test('Gemini 4 Live keeps capturing microphone audio during playback and flushes playback on interruption', async () => {
  const audio: AudioProbe = { played: 0, stopped: 0 }
  const restore = installBrowserFakes(audio)
  const api = {
    ensureInstallation: async () => 'installation-1', startSession: async () => credential,
    endSession: async () => undefined,
  }
  const call = createVoiceCall({ api: api as never, onState() {} })
  try {
    const starting = call.start()
    await tick()
    const socket = Socket.instances[0]!
    assert.equal(socket.url, GEMINI_LIVE_URL + '?access_token=auth_tokens%2Finitial')
    const setup = socket.sent[0]!['setup'] as { model: string; generationConfig: { responseModalities: string[] } }
    assert.equal(setup.model, 'models/gemini-4-live')
    assert.deepEqual(setup.generationConfig.responseModalities, ['AUDIO'])
    assert.ok(audio.mic)
    const frame = { data: Int16Array.of(513).buffer }
    audio.mic(frame)
    assert.equal(socket.sent.length, 1)
    socket.emit({ setupComplete: {} })
    await starting
    socket.emit({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AgE=' } }] } } })
    assert.equal(call.getState().assistantSpeaking, true)
    assert.equal(audio.played, 1)
    audio.mic(frame)
    assert.deepEqual(socket.sent[1], { realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: 'AQI=' } } })
    socket.emit({ serverContent: { interrupted: true } })
    assert.equal(audio.stopped, 1)
    assert.equal(call.getState().assistantSpeaking, false)
    await call.end()
  } finally { call.dispose(); restore() }
})

test('voice reload waits for a fresh handle, drains an update during rotation, and hangup wins', async () => {
  const restore = installBrowserFakes()
  let resolveFirstRotation: ((value: unknown) => void) | null = null
  let rotations = 0
  let revision = 'loaded-1'
  let sequence = 1
  const declarations = () => [{ name: 'tool_catalog' }, { name: 'web_search' },
    ...(revision === 'loaded-2' ? [{ name: 'conversation_history' }] : [])]
  const api = {
    ensureInstallation: async () => 'installation-1',
    startSession: async () => credential,
    runTool: async () => ({ result: { ok: true }, catalog: {
      revision, sequence, functionDeclarations: declarations(),
    } }),
    rotateSession: async () => {
      rotations += 1
      if (rotations === 1) return new Promise((resolve) => { resolveFirstRotation = resolve })
      return { ...credential, accessToken: `rotated-${rotations}`,
        catalogRevision: revision, catalogSequence: sequence,
        functionDeclarations: declarations() }
    },
    endSession: async () => undefined,
    reportUsage: async (report: { sequence: number; complete: boolean }) => ({
      acceptedSequence: report.sequence, duplicate: false, complete: report.complete,
    }),
  }
  const call = createVoiceCall({ api: api as never, onState: () => undefined })
  try {
    const starting = call.start()
    await tick()
    const first = Socket.instances[0]!
    first.emit({ setupComplete: {} })
    await starting
    first.emit({ sessionResumptionUpdate: { resumable: true, newHandle: 'handle-0' } })
    first.emit({ toolCall: { functionCalls: [{ id: 'call-1', name: 'tool_catalog', args: {
      action: 'load', operationIds: ['web_search'],
    } }] } })
    await tick()
    assert.equal(rotations, 0, 'a handle from before the function response cannot rotate')
    first.emit({ sessionResumptionUpdate: { resumable: true, newHandle: 'handle-1' } })
    await tick()
    assert.equal(rotations, 1)

    revision = 'loaded-2'
    sequence = 2
    first.emit({ toolCall: { functionCalls: [{ id: 'call-2', name: 'tool_catalog', args: {
      action: 'load', operationIds: ['conversation_history'],
    } }] } })
    await tick()
    first.emit({ sessionResumptionUpdate: { resumable: true, newHandle: 'handle-2' } })
    resolveFirstRotation?.({ ...credential, accessToken: 'rotated-1',
      catalogRevision: 'loaded-1', catalogSequence: 1,
      functionDeclarations: [{ name: 'tool_catalog' },
        { name: 'web_search' }] })
    await tick()
    Socket.instances.at(-1)?.emit({ setupComplete: {} })
    await tick()
    assert.ok(rotations >= 2, 'an update during rotation must trigger another rotation')
    assert.deepEqual(namesInSetup(Socket.instances.at(-1)!),
      ['tool_catalog', 'web_search', 'conversation_history'])
    assert.equal((Socket.instances.at(-1)!.sent[0]!['setup'] as {
      sessionResumption: { handle: string }
    }).sessionResumption.handle, 'handle-2')

    revision = 'loaded-3'
    sequence = 3
    const latest = Socket.instances.at(-1)!
    latest.emit({ setupComplete: {} })
    latest.emit({ toolCall: { functionCalls: [{ id: 'call-3', name: 'tool_catalog', args: {
      action: 'release', operationIds: ['web_search'],
    } }] } })
    await tick()
    const countBeforeHangup = Socket.instances.length
    await call.end()
    latest.emit({ sessionResumptionUpdate: { resumable: true, newHandle: 'handle-3' } })
    await tick()
    assert.equal(Socket.instances.length, countBeforeHangup)
  } finally {
    call.dispose()
    restore()
  }
})

test('an older catalog reply arriving last cannot roll back the selected voice tools', async () => {
  const restore = installBrowserFakes()
  const replies = new Map<string, (value: unknown) => void>()
  const api = {
    ensureInstallation: async () => 'installation-1',
    startSession: async () => credential,
    runTool: async (_sessionId: string, call: { providerCallId: string }) =>
      new Promise((resolve) => { replies.set(call.providerCallId, resolve) }),
    rotateSession: async () => ({ ...credential, accessToken: 'rotated',
      catalogRevision: 'newer', catalogSequence: 2,
      functionDeclarations: [{ name: 'tool_catalog' }, { name: 'web_search' },
        { name: 'conversation_history' }] }),
    endSession: async () => undefined,
    reportUsage: async (report: { sequence: number; complete: boolean }) => ({
      acceptedSequence: report.sequence, duplicate: false, complete: report.complete,
    }),
  }
  const call = createVoiceCall({ api: api as never, onState: () => undefined })
  try {
    const starting = call.start()
    await tick()
    const first = Socket.instances[0]!
    first.emit({ setupComplete: {} })
    await starting
    first.emit({ sessionResumptionUpdate: { resumable: true, newHandle: 'handle-0' } })
    first.emit({ toolCall: { functionCalls: [
      { id: 'older', name: 'tool_catalog', args: { action: 'load', operationIds: ['web_search'] } },
      { id: 'newer', name: 'tool_catalog', args: { action: 'load', operationIds: ['conversation_history'] } },
    ] } })
    await tick()
    replies.get('newer')?.({ result: { ok: true }, catalog: {
      revision: 'newer', sequence: 2,
      functionDeclarations: [{ name: 'tool_catalog' }, { name: 'web_search' },
        { name: 'conversation_history' }],
    } })
    await tick()
    replies.get('older')?.({ result: { ok: true }, catalog: {
      revision: 'older', sequence: 1,
      functionDeclarations: [{ name: 'tool_catalog' }, { name: 'web_search' }],
    } })
    await tick()
    first.emit({ sessionResumptionUpdate: { resumable: true, newHandle: 'handle-1' } })
    await tick()
    assert.deepEqual(namesInSetup(Socket.instances.at(-1)!),
      ['tool_catalog', 'web_search', 'conversation_history'])
    assert.equal(Socket.instances.length, 2, 'one rotation settles the latest revision')
  } finally {
    await call.end()
    call.dispose()
    restore()
  }
})

test('voice startup fails when the active socket never acknowledges setup', async (t) => {
  const restore = installBrowserFakes()
  const call = createVoiceCall({
    api: {
      ensureInstallation: async () => 'installation-1',
      startSession: async () => credential,
      endSession: async () => undefined,
    } as never,
    onState: () => undefined,
  })
  try {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const starting = call.start()
    await new Promise<void>((resolve) => setImmediate(resolve))
    const socket = Socket.instances[0]!
    assert.equal(call.getState().phase, 'connecting')
    assert.deepEqual(namesInSetup(socket), ['tool_catalog'])
    t.mock.timers.tick(15_000)
    await starting
    assert.equal(call.getState().phase, 'failed')
    assert.match(call.getState().error ?? '', /acknowledge setup/)
    assert.equal(socket.readyState, 3)
  } finally {
    call.dispose()
    restore()
  }
})
