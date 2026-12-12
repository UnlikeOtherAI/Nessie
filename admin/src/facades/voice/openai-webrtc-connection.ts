import {
  buildGptLiveClose,
  buildGptLiveCommentAppend,
  buildGptLiveInputAudioMute,
  buildGptLiveInputAudioUnmute,
  buildGptLiveThinkingAppend,
  parseOpenAiLiveEvent,
  type OpenAiLiveServerEvent,
} from './openai-realtime-protocol'

/**
 * Browser-side WebRTC transport for OpenAI GPT-Live (`gpt-live-1.1`) calls.
 *
 * Exchanges a browser SDP offer with Nessie -> Ledger (`POST /v1/live/sessions`),
 * keeps zero OpenAI credentials in the browser, plays remote Opus audio over
 * `<audio>`, and carries `oai-events` transcripts, delegations, commentary
 * injections, mute transitions, usage updates, and clean session termination.
 */

const ICE_GATHER_TIMEOUT_MS = 2_000
const DATA_CHANNEL_OPEN_TIMEOUT_MS = 15_000
const GRACEFUL_CLOSE_TIMEOUT_MS = 2_000

export type OpenAiWebrtcConnection = {
  sendCommentary: (content: string, delegationId?: string) => void
  sendThinking: (content: string, delegationId?: string) => void
  setMuted: (muted: boolean) => void
  gracefulClose: () => Promise<void>
  close: (options?: { keepStream?: boolean }) => void
}

export type OpenAiWebrtcOfferDeps = {
  mediaStream: MediaStream
  muted?: boolean
  onEvent: (event: OpenAiLiveServerEvent) => void
  onDisconnect: (reason?: string) => void
  createPeerConnection?: () => RTCPeerConnection
  createAudioElement?: () => HTMLAudioElement
}

export type PreparedOpenAiWebrtcOffer = {
  offerSdp: string
  completeWithAnswer: (answerSdp: string) => Promise<OpenAiWebrtcConnection>
  cancel: (options?: { keepStream?: boolean }) => void
}

export type OpenAiWebrtcConnectDeps = {
  connectWebrtc: (input: { sdp: string }) => Promise<string>
  mediaStream?: MediaStream
  muted?: boolean
  onEvent: (event: OpenAiLiveServerEvent) => void
  onDisconnect: (reason?: string) => void
  createPeerConnection?: () => RTCPeerConnection
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>
  createAudioElement?: () => HTMLAudioElement
}

export const acquireOpenAiMicrophone = async (
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>,
): Promise<MediaStream> => {
  const acquire = getUserMedia ?? ((c) => navigator.mediaDevices.getUserMedia(c))
  return acquire({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  })
}

const waitForIceGatheringComplete = (pc: RTCPeerConnection): Promise<void> => {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      pc.removeEventListener?.('icegatheringstatechange', onStateChange)
      resolve()
    }
    const onStateChange = () => {
      if (pc.iceGatheringState === 'complete') done()
    }
    const timer = setTimeout(done, ICE_GATHER_TIMEOUT_MS)
    pc.addEventListener?.('icegatheringstatechange', onStateChange)
  })
}

export const prepareOpenAiWebrtcOffer = async (
  deps: OpenAiWebrtcOfferDeps,
  ownsStream = false,
): Promise<PreparedOpenAiWebrtcOffer> => {
  const stream = deps.mediaStream
  let currentMuted = deps.muted ?? false
  for (const track of stream.getTracks()) track.enabled = !currentMuted

  const pc = (deps.createPeerConnection ?? (() => new RTCPeerConnection()))()
  const audioEl = (deps.createAudioElement ?? (() => document.createElement('audio')))()
  audioEl.autoplay = true
  ;(audioEl as HTMLAudioElement & { playsInline?: boolean }).playsInline = true

  let closed = false
  let channelOpen = false
  let sessionStarted = false
  let attached = false
  let settleChannel!: (error?: Error) => void
  // The caller can discard this offer when the server selects Fish or Gemini.
  // Keep early channel events until an SDP answer arrives, without a rejecting background promise.
  const channelResult = new Promise<Error | undefined>((resolve) => { settleChannel = resolve })
  let closedResolve: (() => void) | null = null

  const sendFrame = (dc: RTCDataChannel, frame: Record<string, unknown>): void => {
    if (!sessionStarted || dc.readyState !== 'open' || closed) return
    dc.send(JSON.stringify(frame))
  }

  const cleanup = (keepStream = !ownsStream): void => {
    if (closed) return
    closed = true
    settleChannel(new Error('The voice call was closed.'))
    closedResolve?.()
    closedResolve = null
    try { dc?.close() } catch { /* ignore */ }
    try { pc.close() } catch { /* ignore */ }
    try {
      audioEl.pause?.()
      audioEl.srcObject = null
    } catch { /* ignore */ }
    if (!keepStream) {
      stream.getTracks().forEach((track) => track.stop())
    }
  }

  pc.ontrack = (event: RTCTrackEvent) => {
    if (closed) return
    const remote = event.streams?.[0] ?? new MediaStream([event.track])
    audioEl.srcObject = remote
    void audioEl.play?.().catch(() => undefined)
  }

  for (const track of stream.getTracks()) {
    pc.addTrack(track, stream)
  }

  const dc = pc.createDataChannel('oai-events')

  dc.onopen = () => {
    channelOpen = true
    settleChannel()
  }
  dc.onerror = () => {
    settleChannel(new Error('Could not open the OpenAI voice data channel.'))
  }
  dc.onclose = () => {
    channelOpen = false
    settleChannel(new Error('The OpenAI voice data channel closed.'))
    closedResolve?.()
    if (attached && !closed) {
      deps.onDisconnect('The OpenAI voice data channel closed.')
    }
  }
  dc.onmessage = (message: MessageEvent<string>) => {
    if (closed || typeof message.data !== 'string') return
    const event = parseOpenAiLiveEvent(message.data)
    if (!event) return
    if (event.kind === 'session-started' && !sessionStarted) {
      sessionStarted = true
      if (currentMuted) sendFrame(dc, buildGptLiveInputAudioMute())
    }
    if (event.kind === 'session-closed') {
      closedResolve?.()
    }
    deps.onEvent(event)
  }

  pc.onconnectionstatechange = () => {
    if (closed) return
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
      settleChannel(new Error('The WebRTC voice connection ended.'))
      if (attached) deps.onDisconnect('The WebRTC voice connection ended.')
    }
  }

  let offerSdp: string
  try {
    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    await waitForIceGatheringComplete(pc)
    const localSdp = pc.localDescription?.sdp ?? offer.sdp
    if (!localSdp) {
      throw new Error('Browser produced an empty WebRTC offer.')
    }
    offerSdp = localSdp
  } catch (error) {
    cleanup(!ownsStream)
    throw error
  }

  return {
    offerSdp,
    cancel: (options) => cleanup(options?.keepStream ?? !ownsStream),
    completeWithAnswer: async (answerSdp) => {
      const timeout = setTimeout(() => settleChannel(new Error('Timed out opening the voice data channel.')), DATA_CHANNEL_OPEN_TIMEOUT_MS)
      try {
        await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp })
        const error = await channelResult
        if (error) throw error
        if (closed || !channelOpen) throw new Error('The voice call was closed.')
        attached = true
      } catch (error) {
        cleanup(!ownsStream)
        throw error
      } finally {
        clearTimeout(timeout)
      }

      return {
        sendCommentary: (content, delegationId) => {
          if (closed) return
          const trimmed = content.trim()
          if (trimmed.length === 0) return
          sendFrame(dc, buildGptLiveCommentAppend(trimmed, delegationId))
        },
        sendThinking: (content, delegationId) => {
          if (closed) return
          const trimmed = content.trim()
          if (trimmed.length === 0) return
          sendFrame(dc, buildGptLiveThinkingAppend(trimmed, delegationId))
        },
        setMuted: (muted) => {
          currentMuted = muted
          for (const track of stream.getTracks()) track.enabled = !muted
          if (channelOpen) {
            sendFrame(
              dc,
              muted ? buildGptLiveInputAudioMute() : buildGptLiveInputAudioUnmute(),
            )
          }
        },
        gracefulClose: async () => {
          if (closed) return
          if (sessionStarted && channelOpen && dc.readyState === 'open') {
            await new Promise<void>((resolve) => {
              const timer = setTimeout(() => {
                closedResolve = null
                resolve()
              }, GRACEFUL_CLOSE_TIMEOUT_MS)
              closedResolve = () => {
                clearTimeout(timer)
                closedResolve = null
                resolve()
              }
              sendFrame(dc, buildGptLiveClose())
            })
          }
          cleanup(!ownsStream)
        },
        close: (options) => {
          cleanup(options?.keepStream ?? !ownsStream)
        },
      }
    },
  }
}

export const connectOpenAiWebrtc = async (
  deps: OpenAiWebrtcConnectDeps,
): Promise<OpenAiWebrtcConnection> => {
  const ownsStream = !deps.mediaStream
  const stream = deps.mediaStream ?? (await acquireOpenAiMicrophone(deps.getUserMedia))
  const prepared = await prepareOpenAiWebrtcOffer({
    mediaStream: stream,
    ...(deps.muted !== undefined ? { muted: deps.muted } : {}),
    onEvent: deps.onEvent,
    onDisconnect: deps.onDisconnect,
    ...(deps.createPeerConnection ? { createPeerConnection: deps.createPeerConnection } : {}),
    ...(deps.createAudioElement ? { createAudioElement: deps.createAudioElement } : {}),
  }, ownsStream)

  try {
    const answerSdp = await deps.connectWebrtc({ sdp: prepared.offerSdp })
    return await prepared.completeWithAnswer(answerSdp)
  } catch (error) {
    prepared.cancel({ keepStream: !ownsStream })
    throw error
  }
}
