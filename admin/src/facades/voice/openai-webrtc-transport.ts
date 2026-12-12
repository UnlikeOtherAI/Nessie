import type { VoiceSessionCredential, VoiceTranscriptFragment } from '@nessie/schemas'

import type { VoiceApi } from './voice-api'
import type { VoiceCallState } from './voice-call-state'
import type { OpenAiLiveServerEvent } from './openai-realtime-protocol'
import {
  prepareOpenAiWebrtcOffer,
  type OpenAiWebrtcConnection,
  type PreparedOpenAiWebrtcOffer,
} from './openai-webrtc-connection'
import type { VoiceStreamSocket } from './voice-stream-socket'
import type { TranscriptCollector } from './voice-transcript-collector'

/**
 * Coordinates an OpenAI `gpt-live-1.1` WebRTC call over two parallel channels:
 * 1. Direct WebRTC media + `"oai-events"` data channel to OpenAI (no OpenAI credentials).
 * 2. Authenticated Nessie `/api/v1/messaging/voice/sessions/:id/stream` WebSocket for numbered
 *    transcript batches, delegation hand-offs, and usage reporting.
 */

export type OpenAiTransportHooks = {
  api: VoiceApi
  getCredential: () => VoiceSessionCredential | null
  getState: () => VoiceCallState
  collector: () => TranscriptCollector
  streamSocket: () => VoiceStreamSocket | null
  publish: (patch: Partial<VoiceCallState>) => void
  stashTranscript: () => void
  onRotate: (offerSdp?: string) => Promise<void>
  onFail: (message: string) => void
  isDisposed: () => boolean
  prepareOffer?: typeof prepareOpenAiWebrtcOffer
}

export type OpenAiCallTransport = {
  prepareOffer: (mediaStream: MediaStream) => Promise<PreparedOpenAiWebrtcOffer>
  attachPrepared: (prepared: PreparedOpenAiWebrtcOffer, mediaStream: MediaStream, sdpAnswer?: string) => Promise<void>
  speak: (text: string, delegationId?: string) => void
  setMuted: (muted: boolean) => void
  flushFinal: (durationMs: number) => Promise<boolean>
  gracefulClose: () => Promise<void>
  close: () => void
}

export const createOpenAiCallTransport = (hooks: OpenAiTransportHooks): OpenAiCallTransport => {
  let connection: OpenAiWebrtcConnection | null = null
  let currentId: symbol | null = null
  let usageSequence = 0
  let syncedLineCount = 0

  const flushCompletedLines = async (final = false, explicitDurationMs?: number): Promise<boolean> => {
    const collector = hooks.collector()
    const allLines = collector.lines()
    if (allLines.length <= syncedLineCount && !final) return true
    const delta = allLines.slice(syncedLineCount)
    syncedLineCount = allLines.length
    const fragments: VoiceTranscriptFragment[] = delta.map((line) => ({
      speaker: line.speaker,
      text: line.text,
      startMs: line.atMs,
      endMs: line.atMs,
    }))
    hooks.stashTranscript()
    const startedAt = hooks.getState().startedAt
    const durationMs = explicitDurationMs ?? (startedAt ? Math.max(0, Date.now() - startedAt) : undefined)
    const stream = hooks.streamSocket()
    if (!stream) return false
    return stream.sendTranscriptBatch({
      lines: fragments,
      ...(final ? { final: true } : {}),
      ...(final && durationMs !== undefined ? { durationMs } : {}),
    })
  }

  const handleDelegation = async (
    delegationId: string,
    connPromise: Promise<OpenAiWebrtcConnection>,
    isStale: () => boolean,
  ): Promise<void> => {
    const collector = hooks.collector()
    collector.finalise(Date.now())
    hooks.publish({
      transcript: collector.lines(),
      liveUserText: '',
      liveAssistantText: '',
      assistantSpeaking: false,
    })
    flushCompletedLines(false)

    const stream = hooks.streamSocket()
    const startedAt = hooks.getState().startedAt
    const offsetMs = startedAt ? Math.max(0, Date.now() - startedAt) : 0
    if (!stream) {
      const conn = await connPromise
      if (!isStale()) conn.sendCommentary('Background tasks are unavailable right now.', delegationId)
      return
    }
    try {
      const result = await stream.requestDelegation(delegationId, offsetMs)
      const conn = await connPromise
      if (!isStale()) conn.sendCommentary(result.content, delegationId)
    } catch (error) {
      const conn = await connPromise.catch(() => null)
      if (conn && !isStale()) {
        const message = error instanceof Error ? error.message : 'That request could not be completed.'
        conn.sendCommentary(message, delegationId)
      }
    }
  }

  const handleEvent = (
    event: OpenAiLiveServerEvent,
    connPromise: Promise<OpenAiWebrtcConnection>,
    isStale: () => boolean,
  ): void => {
    const collector = hooks.collector()
    switch (event.kind) {
      case 'session-started':
        hooks.publish({ phase: 'live', startedAt: hooks.getState().startedAt ?? Date.now() })
        break
      case 'user-transcript-delta': {
        if (collector.liveAssistantText().length > 0) {
          collector.finalise(Date.now())
          flushCompletedLines(false)
          hooks.publish({
            transcript: collector.lines(),
            liveAssistantText: '',
            assistantSpeaking: false,
          })
        }
        if (event.isFinal) {
          if (event.text.trim().length > 0) collector.replaceUser(event.text)
          collector.finaliseUser()
          flushCompletedLines(false)
          hooks.publish({ transcript: collector.lines(), liveUserText: '' })
        } else {
          collector.appendUser(event.text)
          hooks.publish({ liveUserText: collector.liveUserText(), assistantSpeaking: false })
        }
        break
      }
      case 'assistant-transcript-delta': {
        if (collector.liveUserText().length > 0) {
          collector.finaliseUser()
          flushCompletedLines(false)
          hooks.publish({ transcript: collector.lines(), liveUserText: '' })
        }
        if (event.isFinal) {
          if (event.text.trim().length > 0) collector.replaceAssistant(event.text)
          collector.finalise(Date.now())
          flushCompletedLines(false)
          hooks.publish({
            transcript: collector.lines(),
            liveAssistantText: '',
            assistantSpeaking: false,
          })
        } else {
          collector.appendAssistant(event.text)
          hooks.publish({ liveAssistantText: collector.liveAssistantText(), assistantSpeaking: true })
        }
        break
      }
      case 'delegation-created':
        void handleDelegation(event.delegationId, connPromise, isStale)
        break
      case 'input-audio-muted':
        hooks.publish({ muted: event.muted })
        break
      case 'usage-updated': {
        const cred = hooks.getCredential()
        if (!cred) break
        usageSequence += 1
        hooks.streamSocket()?.reportUsage({
          sequence: usageSequence,
          ledgerSessionId: cred.ledgerSessionId,
          model: cred.model,
          ...(event.usage.seconds !== undefined ? { seconds: event.usage.seconds } : {}),
          ...(event.usage.standbySeconds !== undefined
            ? { standbySeconds: event.usage.standbySeconds }
            : {}),
        })
        break
      }
      case 'session-closed':
        collector.finalise(Date.now())
        flushCompletedLines(false)
        hooks.publish({
          transcript: collector.lines(),
          liveUserText: '',
          liveAssistantText: '',
          assistantSpeaking: false,
        })
        break
      case 'error':
        if (hooks.getState().phase === 'connecting') {
          hooks.onFail(event.message)
        }
        break
    }
  }

  let pendingConnPromise: Promise<OpenAiWebrtcConnection> | null = null
  let pendingId: symbol | null = null

  const createPreparedOffer = (mediaStream: MediaStream): Promise<PreparedOpenAiWebrtcOffer> => {
    const connId = Symbol()
    currentId = connId
    pendingId = connId
    const isStale = () => currentId !== connId || hooks.isDisposed()
    const prepare = hooks.prepareOffer ?? prepareOpenAiWebrtcOffer

    return prepare({
      mediaStream,
      muted: hooks.getState().muted,
      onEvent: (event) => {
        if (currentId !== connId || hooks.isDisposed() || !pendingConnPromise) return
        handleEvent(event, pendingConnPromise, isStale)
      },
      onDisconnect: (reason) => {
        if (currentId !== connId || hooks.isDisposed()) return
        const phase = hooks.getState().phase
        if (phase === 'live') void hooks.onRotate()
        else if (phase === 'connecting') hooks.onFail(reason ?? 'The voice connection closed during setup.')
      },
    }, false)
  }

  return {
    prepareOffer: createPreparedOffer,

    attachPrepared: async (prepared, _mediaStream, sdpAnswer) => {
      const credential = hooks.getCredential()
      if (!credential || hooks.isDisposed() || hooks.getState().phase === 'ending') {
        prepared.cancel({ keepStream: true })
        throw new Error('The call ended before connecting.')
      }
      const connId = pendingId ?? Symbol()
      currentId = connId
      const answerPromise = sdpAnswer
        ? prepared.completeWithAnswer(sdpAnswer)
        : hooks.api.connectWebrtc(credential.voiceSessionId, { sdp: prepared.offerSdp })
            .then((res) => prepared.completeWithAnswer(res.sdp))

      pendingConnPromise = answerPromise
      const previous = connection
      try {
        const next = await answerPromise
        if (currentId !== connId || hooks.isDisposed() || hooks.getState().phase === 'ending') {
          next.close({ keepStream: true })
          return
        }
        connection = next
        previous?.close({ keepStream: true })
      } catch (error) {
        if (currentId === connId) currentId = null
        throw error
      }
    },

    speak: (text, delegationId) => {
      connection?.sendCommentary(text, delegationId)
    },

    setMuted: (muted) => {
      connection?.setMuted(muted)
    },

    flushFinal: (durationMs) => flushCompletedLines(true, durationMs),

    gracefulClose: async () => {
      currentId = null
      const closing = connection
      connection = null
      if (closing) {
        await closing.gracefulClose().catch(() => closing.close({ keepStream: true }))
      }
    },

    close: () => {
      currentId = null
      const closing = connection
      connection = null
      closing?.close({ keepStream: false })
    },
  }
}
