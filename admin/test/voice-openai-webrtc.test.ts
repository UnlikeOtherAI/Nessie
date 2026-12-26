import assert from 'node:assert/strict'
import test from 'node:test'

import { createVoiceStreamSocket, redactVoiceUrlSecrets } from '../src/facades/voice/voice-stream-socket.js'
import { createVoiceCall } from '../src/facades/voice/voice-call-client.js'
import { prepareOpenAiWebrtcOffer } from '../src/facades/voice/openai-webrtc-connection.js'
import type { VoiceCallState } from '../src/facades/voice/voice-call-state.js'

type Frame = Record<string, unknown>

class FakeDataChannel {
  readyState: RTCDataChannelState = 'connecting'
  sent: Frame[] = []
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null

  send(raw: string): void {
    this.sent.push(JSON.parse(raw) as Frame)
  }

  emit(frame: Frame): void {
    this.onmessage?.({ data: JSON.stringify(frame) })
  }

  open(): void {
    this.readyState = 'open'
    this.onopen?.()
  }

  close(): void {
    if (this.readyState === 'closed') return
    this.readyState = 'closed'
    this.onclose?.()
  }
}

class FakePeerConnection {
  static instances: FakePeerConnection[] = []
  iceGatheringState: RTCIceGatheringState = 'complete'
  connectionState: RTCPeerConnectionState = 'new'
  localDescription: { type: 'offer'; sdp: string } | null = null
  remoteDescription: { type: 'answer'; sdp: string } | null = null
  ontrack: ((event: { streams: MediaStream[]; track: MediaStreamTrack }) => void) | null = null
  onconnectionstatechange: (() => void) | null = null
  channel: FakeDataChannel | null = null
  addedTracks: MediaStreamTrack[] = []
  closed = false

  constructor() {
    FakePeerConnection.instances.push(this)
  }

  addTrack(track: MediaStreamTrack): void {
    this.addedTracks.push(track)
  }

  createDataChannel(): FakeDataChannel {
    this.channel = new FakeDataChannel()
    return this.channel
  }

  async createOffer(): Promise<{ type: 'offer'; sdp: string }> {
    return { type: 'offer', sdp: 'v=0\r\na=browser-offer\r\n' }
  }

  async setLocalDescription(desc: { type: 'offer'; sdp: string }): Promise<void> {
    this.localDescription = desc
  }

  async setRemoteDescription(desc: { type: 'answer'; sdp: string }): Promise<void> {
    this.remoteDescription = desc
    this.connectionState = 'connected'
    this.onconnectionstatechange?.()
    queueMicrotask(() => this.channel?.open())
  }

  addEventListener(): void { /* complete immediately */ }
  removeEventListener(): void { /* no-op */ }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.connectionState = 'closed'
    this.channel?.close()
  }
}

class FakeStreamSocket {
  static OPEN = 1
  static instances: FakeStreamSocket[] = []
  readyState = FakeStreamSocket.OPEN
  sent: Frame[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null

  constructor(readonly url: string, readonly protocols?: string | string[]) {
    FakeStreamSocket.instances.push(this)
    queueMicrotask(() => {
      this.onopen?.()
      this.emit({
        type: 'ready',
        voiceSessionId: '00000000-0000-4000-8000-000000000001',
        lastTranscriptBatch: 0,
      })
    })
  }

  send(raw: string): void {
    const frame = JSON.parse(raw) as Frame
    this.sent.push(frame)
    if (frame['type'] === 'transcript.batch') {
      queueMicrotask(() => {
        this.emit({
          type: 'transcript.ack',
          batchNumber: frame['batchNumber'],
          complete: frame['final'] === true,
          partial: frame['final'] !== true,
          messageId: '00000000-0000-4000-8000-000000000999',
        })
      })
    } else if (frame['type'] === 'delegation.request') {
      queueMicrotask(() => {
        this.emit({
          type: 'delegation.result',
          delegationId: frame['delegationId'],
          content: 'Acme Corp Q4 status is green.',
        })
      })
    }
  }

  emit(frame: Frame): void {
    this.onmessage?.({ data: JSON.stringify(frame) })
  }

  close(): void {
    this.readyState = 3
    this.onclose?.()
  }
}

const tick = async (ms = 0): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

const installBrowserFakes = () => {
  const originals = new Map<string, PropertyDescriptor | undefined>()
  const set = (name: string, value: unknown): void => {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, value, writable: true })
  }
  const tracks = [{ enabled: true, stop: () => undefined }]
  const audio = {
    autoplay: false, play: async () => undefined, pause: () => undefined,
    srcObject: null as MediaStream | null,
  }
  FakePeerConnection.instances = []
  FakeStreamSocket.instances = []
  set('window', { location: { origin: 'https://app.example.test', protocol: 'https:', host: 'app.example.test' } })
  set('RTCPeerConnection', FakePeerConnection)
  set('document', {
    createElement: () => audio,
  })
  set('navigator', {
    mediaDevices: {
      getUserMedia: async () => ({ getTracks: () => tracks }),
    },
  })
  return {
    audio,
    tracks,
    restore: () => {
      for (const [name, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else Reflect.deleteProperty(globalThis, name)
      }
    },
  }
}

test('OpenAI gpt-live-1.1 call exchanges single-trip WebRTC SDP, streams numbered batches, handles delegation, and closes cleanly', async () => {
  const { tracks, audio, restore } = installBrowserFakes()
  let latestState: VoiceCallState | null = null
  let capturedOffer: string | undefined

  const credential = {
    voiceSessionId: '00000000-0000-4000-8000-000000000001',
    ledgerSessionId: 'ledger-live-1',
    provider: 'openai' as const,
    transport: 'openai-webrtc' as const,
    accessToken: '',
    websocketUrl: '',
    sdpAnswer: 'v=0\r\na=openai-answer\r\n',
    streamPath: '/api/v1/messaging/voice/sessions/00000000-0000-4000-8000-000000000001/stream',
    model: 'gpt-live-1.1',
    expiresAt: new Date(Date.now() + 300_000).toISOString(),
    newSessionExpiresAt: new Date(Date.now() + 45_000).toISOString(),
    voiceName: 'marin',
    systemInstruction: 'Concise instruction.',
    seedTurns: [],
    functionDeclarations: [],
    catalogRevision: 'open',
    catalogSequence: 0,
    limits: { maxDurationMs: 1_800_000, maxToolCalls: 25 },
    channelId: '00000000-0000-4000-8000-000000000010',
    threadId: '00000000-0000-4000-8000-000000000011',
    agentId: '00000000-0000-4000-8000-000000000012',
    agentName: 'Ada',
  }

  const call = createVoiceCall({
    api: {
      ensureInstallation: async () => 'inst-1',
      startSession: async (_inst, target) => {
        capturedOffer = target?.sdp
        return credential as never
      },
      connectWebrtc: async () => {
        throw new Error('Single round-trip startSession should already have sdpAnswer.')
      },
      rotateSession: async () => credential as never,
      reportUsage: async () => ({ acceptedSequence: 1, duplicate: false, complete: false }),
      runTool: async () => ({ result: { ok: true }, replayed: false }),
      submitTranscript: async () => ({ messageId: 'm1' }),
      endSession: async () => undefined,
      sendToAssistant: async () => ({ messageId: 'm2', idempotent: false }),
      readAssistantReplies: async () => ({ replies: [] }),
    } as never,
    getStreamToken: () => 'nvc1_stream_secret',
    createStreamSocket: (url, protocols) => new FakeStreamSocket(url, protocols) as unknown as WebSocket,
    onState: (state) => {
      latestState = state
    },
  })

  try {
    await call.start({ agentId: credential.agentId, threadId: credential.threadId })
    await tick(10)

    assert.equal(capturedOffer, 'v=0\r\na=browser-offer\r\n')
    assert.equal(FakeStreamSocket.instances.length, 1)
    assert.doesNotMatch(FakeStreamSocket.instances[0]!.url, /token=/)
    assert.deepEqual(FakeStreamSocket.instances[0]!.protocols, ['nessie.bearer', 'nvc1_stream_secret'])
    const pc = FakePeerConnection.instances[0]!
    assert.equal(pc.remoteDescription?.sdp, 'v=0\r\na=openai-answer\r\n')
    const dc = pc.channel!

    call.setMuted(true)
    assert.equal(tracks[0]!.enabled, false)
    assert.deepEqual(dc.sent, [], 'application commands wait for session.started')
    dc.emit({ type: 'session.started', session: { id: 'oa-1' } })
    assert.equal(latestState?.phase, 'live')
    assert.ok(dc.sent.some((frame) => frame['type'] === 'session.input_audio.mute'))
    call.setMuted(false)
    const remoteAudio = {} as MediaStream
    pc.ontrack?.({ streams: [remoteAudio], track: { kind: 'audio' } as MediaStreamTrack })
    assert.equal(audio.srcObject, remoteAudio)
    assert.equal(pc.addedTracks[0], tracks[0])
    assert.equal(tracks[0]!.enabled, true, 'the microphone stays live while remote audio plays')

    dc.emit({ type: 'session.input_transcript.delta', delta: 'Check Acme Corp Q4 status' })
    dc.emit({ type: 'session.delegation.created', delegation: { id: 'del-99', status: 'pending' } })
    await tick(30)

    const streamSent = FakeStreamSocket.instances[0]!.sent
    const firstBatchIdx = streamSent.findIndex((f) => f['type'] === 'transcript.batch')
    const delIdx = streamSent.findIndex((f) => f['type'] === 'delegation.request')
    assert.ok(firstBatchIdx >= 0 && delIdx > firstBatchIdx, 'transcript batch must flush before delegation request')
    assert.equal(streamSent[firstBatchIdx]!['batchNumber'], 1)
    assert.equal(streamSent[delIdx]!['delegationId'], 'del-99')

    const commentary = dc.sent.find((f) => f['type'] === 'session.commentary.append')
    assert.deepEqual(commentary, {
      type: 'session.commentary.append',
      item: { content: 'Acme Corp Q4 status is green.', delegation_id: 'del-99' },
    })

    call.setMuted(true)
    assert.equal(tracks[0]!.enabled, false)
    assert.ok(dc.sent.some((f) => f['type'] === 'session.input_audio.mute'))

    call.setMuted(false)
    assert.equal(tracks[0]!.enabled, true)
    assert.ok(dc.sent.some((f) => f['type'] === 'session.input_audio.unmute'))

    dc.emit({ type: 'session.usage.updated', usage: { active_seconds: 12, standby_seconds: 4 } })
    assert.ok(streamSent.some((f) => f['type'] === 'usage.report' && f['seconds'] === 12))

    const ending = call.end()
    await tick(10)
    assert.ok(dc.sent.some((f) => f['type'] === 'session.close'))
    dc.emit({ type: 'session.closed', reason: 'client_closed' })
    await ending

    assert.ok(streamSent.some((f) => f['type'] === 'transcript.batch' && f['final'] === true))
    assert.ok(streamSent.some((f) => f['type'] === 'call.end'))
    assert.equal(latestState?.phase, 'idle')
  } finally {
    call.dispose()
    restore()
  }
})

test('provider selection does not spend the OpenAI data-channel handshake timeout', async (t) => {
  const { tracks, restore } = installBrowserFakes()
  t.after(restore)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const offer = await prepareOpenAiWebrtcOffer({
    mediaStream: { getTracks: () => tracks } as unknown as MediaStream,
    onEvent() {}, onDisconnect: assert.fail,
  })
  t.after(() => offer.cancel({ keepStream: true }))
  t.mock.timers.tick(30_000)
  const connection = await offer.completeWithAnswer('v=0\r\na=openai-answer\r\n')
  connection.close({ keepStream: true })
})

test('redactVoiceUrlSecrets redacts token, access_token, and key credentials from strings', () => {
  const output = redactVoiceUrlSecrets(
    'WebSocket wss://generativelanguage.googleapis.com/ws?access_token=auth_123&key=api_456&token=nvc1_789 failed',
  )
  assert.equal(
    output,
    'WebSocket wss://generativelanguage.googleapis.com/ws?access_token=[redacted]&key=[redacted]&token=[redacted] failed',
  )
})

test('a call the app ends for want of credits says so on its final transcript batch', async () => {
  const { restore } = installBrowserFakes()
  try {
    const stream = createVoiceStreamSocket({
      streamPath: '/api/v1/messaging/voice/sessions/00000000-0000-4000-8000-000000000001/stream',
      createSocket: (url) => new FakeStreamSocket(url) as unknown as WebSocket,
    })
    await stream.connect()
    const socket = FakeStreamSocket.instances.at(-1)!
    const line = { speaker: 'assistant' as const, text: 'Goodbye', startMs: 0, endMs: 0 }
    assert.equal(await stream.sendTranscriptBatch({ lines: [line] }), true)
    stream.endForCredits()
    assert.equal(await stream.sendTranscriptBatch({ lines: [], final: true, durationMs: 1_000 }), true)
    const batches = socket.sent.filter((frame) => frame['type'] === 'transcript.batch')
    assert.equal(batches[0]!['endedFor'], undefined)
    assert.equal(batches.at(-1)!['endedFor'], 'credits_exhausted')
    stream.close()
  } finally {
    restore()
  }
})
