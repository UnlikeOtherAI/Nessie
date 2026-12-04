import type { VoiceSessionCredential, VoiceTranscriptFragment } from '@nessie/schemas'

import {
  buildSeedPayload,
  buildSetupPayload,
  buildTextPayload,
  buildToolResponsePayload,
  parseServerFrame,
  type GeminiServerEvent,
  type GeminiToolCall,
} from './gemini-live-protocol'
import { decodePcmChunk, type VoicePlayback } from './voice-audio'
import type { VoiceApi } from './voice-api'
import type { VoiceCallState } from './voice-call-state'
import type { VoiceStreamSocket } from './voice-stream-socket'
import type { TranscriptCollector } from './voice-transcript-collector'
import { enqueueUsageReport, drainUsageOutbox } from './voice-usage-outbox'
import { normaliseUsage } from './voice-usage-normalization'
import type { TeamContentContext } from '../../lib/team-content-context'

export type GeminiTransportHooks = {
  api: VoiceApi
  context: TeamContentContext
  getCredential: () => VoiceSessionCredential | null
  updateCredentialCatalog: (catalog: {
    revision: string
    sequence: number
    functionDeclarations: Array<Record<string, unknown>>
  }) => void
  getState: () => VoiceCallState
  collector: () => TranscriptCollector
  streamSocket: () => VoiceStreamSocket | null
  playback: () => VoicePlayback | null
  publish: (patch: Partial<VoiceCallState>) => void
  stashTranscript: () => void
  handoffDispatch: (text: string, providerCallId: string) => Promise<unknown>
  onRotate: () => Promise<void>
  onFail: (message: string) => void
  isDisposed: () => boolean
  isCurrentContext: () => boolean
}

export type GeminiCallTransport = {
  open: (accessToken: string, websocketUrl: string) => Promise<void>
  sendRaw: (payload: Record<string, unknown>) => void
  speak: (text: string) => void
  flushFinal: (durationMs: number) => Promise<boolean>
  recordFinalUsageIfNeeded: (voiceSessionId: string, ledgerSessionId: string, model: string) => boolean
  canRotateForCatalog: () => boolean
  clearPendingCatalogReload: () => void
  hasToolCallsInFlight: () => boolean
  close: () => void
}

export const createGeminiCallTransport = (hooks: GeminiTransportHooks): GeminiCallTransport => {
  let socket: WebSocket | null = null
  /** Kept strictly in closure memory during an active call; cleared on close. */
  let activeAccessToken: string | null = null
  let resumptionHandle: string | null = null
  let toolResponsesInFlight = 0
  let resumableAfterToolResponses = true
  let pendingCatalogReload = false
  let usageSequence = 0
  let syncedLineCount = 0

  const sendFrame = (payload: Record<string, unknown>): void => {
    if (!hooks.isCurrentContext()) return
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload))
  }

  const flushBatch = async (final = false, explicitDurationMs?: number): Promise<boolean> => {
    const collector = hooks.collector()
    const lines = collector.lines()
    if (lines.length <= syncedLineCount && !final) return true
    const delta = lines.slice(syncedLineCount)
    syncedLineCount = lines.length
    hooks.stashTranscript()
    const stream = hooks.streamSocket()
    if (!stream) return false
    const fragments: VoiceTranscriptFragment[] = delta.map((line) => ({
      speaker: line.speaker,
      text: line.text,
      startMs: line.atMs,
      endMs: line.atMs,
    }))
    const startedAt = hooks.getState().startedAt
    const durationMs = explicitDurationMs ?? (startedAt ? Math.max(0, Date.now() - startedAt) : undefined)
    return stream.sendTranscriptBatch({
      lines: fragments,
      ...(final ? { final: true } : {}),
      ...(final && durationMs !== undefined ? { durationMs } : {}),
    })
  }

  const recordUsage = (metadata: Record<string, unknown>): void => {
    const cred = hooks.getCredential()
    if (!cred) return
    usageSequence += 1
    const snapshot = normaliseUsage(metadata)
    let stored = false
    try {
      stored = enqueueUsageReport({
        voiceSessionId: cred.voiceSessionId,
        ledgerSessionId: cred.ledgerSessionId,
        sequence: usageSequence,
        model: cred.model,
        usage: snapshot,
        complete: false,
      }, hooks.context)
    } catch { /* Preserve unreadable existing storage. */ }
    if (!stored) {
      hooks.onFail('Call usage could not be saved on this device. End the call and free browser storage before retrying.')
      return
    }
    const stream = hooks.streamSocket()
    if (stream?.isOpen()) {
      stream.reportUsage({
        sequence: usageSequence,
        ledgerSessionId: cred.ledgerSessionId,
        model: cred.model,
        usage: snapshot,
        complete: false,
      })
      return
    }
    void drainUsageOutbox({ send: (report) => hooks.api.reportUsage(report) }, hooks.context)
  }

  const handleToolCall = async (call: GeminiToolCall): Promise<unknown> => {
    const cred = hooks.getCredential()
    if (call.name === 'pa_send') {
      if (!cred?.functionDeclarations.some((item) => item['name'] === 'pa_send')) {
        return { ok: false, error: 'Load longer-work with tool_catalog first.' }
      }
      const text = typeof call.args['text'] === 'string' ? call.args['text'] : ''
      if (text.trim().length === 0) return { ok: false, error: 'No request text was provided.' }
      return hooks.handoffDispatch(text, call.id)
    }
    if (!cred) return { ok: false, error: 'The call is not connected.' }
    try {
      const stream = hooks.streamSocket()
      const answer = stream?.isOpen()
        ? await stream.requestTool({
          providerCallId: call.id,
          name: call.name,
          args: call.args,
        })
        : await hooks.api.runTool(cred.voiceSessionId, {
          providerCallId: call.id,
          name: call.name,
          args: call.args,
        })
      if (answer.catalog) {
        const prevRev = cred.catalogRevision
        const prevSeq = cred.catalogSequence
        hooks.updateCredentialCatalog(answer.catalog)
        if (answer.catalog.sequence > prevSeq && answer.catalog.revision !== prevRev) {
          pendingCatalogReload = true
        }
      }
      return answer.result
    } catch (error) {
      const status = (error as { status?: unknown } | null)?.status
      if (status === 429) {
        return { ok: false, error: 'This call has used all of its tool calls.' }
      }
      return { ok: false, error: 'That did not work. Say so and carry on.' }
    }
  }

  const reconnect = async (): Promise<void> => {
    const cred = hooks.getCredential()
    if (hooks.isDisposed() || !cred || hooks.getState().phase === 'ending') return
    if (Date.parse(cred.expiresAt) - Date.now() < 5_000 || !activeAccessToken) {
      await hooks.onRotate()
      return
    }
    try {
      await openSocket(activeAccessToken, cred.websocketUrl)
    } catch {
      hooks.onFail('The call dropped and could not reconnect.')
    }
  }

  const handleEvent = (event: GeminiServerEvent): void => {
    const collector = hooks.collector()
    const cred = hooks.getCredential()
    switch (event.kind) {
      case 'setup-complete':
        if (!resumptionHandle && cred && cred.seedTurns.length > 0) {
          sendFrame(buildSeedPayload(cred.seedTurns))
        }
        hooks.publish({ phase: 'live', startedAt: hooks.getState().startedAt ?? Date.now() })
        break
      case 'audio':
        hooks.playback()?.enqueue(decodePcmChunk(event.base64))
        if (!hooks.getState().assistantSpeaking) hooks.publish({ assistantSpeaking: true })
        break
      case 'user-transcript':
        collector.appendUser(event.text)
        hooks.publish({ liveUserText: collector.liveUserText() })
        break
      case 'assistant-transcript':
        collector.appendAssistant(event.text)
        hooks.publish({ liveAssistantText: collector.liveAssistantText() })
        break
      case 'turn-complete':
        collector.finalise(Date.now())
        void flushBatch(false)
        hooks.publish({
          transcript: collector.lines(),
          liveUserText: '',
          liveAssistantText: '',
          assistantSpeaking: false,
        })
        break
      case 'interrupted':
        hooks.playback()?.flush()
        collector.finalise(Date.now())
        void flushBatch(false)
        hooks.publish({
          transcript: collector.lines(),
          liveAssistantText: '',
          assistantSpeaking: false,
        })
        break
      case 'tool-calls':
        resumableAfterToolResponses = false
        for (const call of event.calls) {
          toolResponsesInFlight += 1
          void handleToolCall(call).then((result) => {
            sendFrame(buildToolResponsePayload([{ id: call.id, name: call.name, result }]))
            toolResponsesInFlight -= 1
            if (pendingCatalogReload && toolResponsesInFlight === 0
              && resumableAfterToolResponses && resumptionHandle
              && !hooks.isDisposed() && hooks.getState().phase === 'live') {
              void hooks.onRotate()
            }
          })
        }
        break
      case 'resumption-handle':
        resumptionHandle = event.handle
        if (toolResponsesInFlight === 0) resumableAfterToolResponses = true
        if (pendingCatalogReload && toolResponsesInFlight === 0
          && !hooks.isDisposed() && hooks.getState().phase === 'live') {
          void hooks.onRotate()
        }
        break
      case 'go-away':
        void reconnect()
        break
      case 'usage':
        recordUsage(event.metadata)
        break
    }
  }

  const openSocket = (accessToken: string, websocketUrl: string): Promise<void> =>
    new Promise((resolve, reject) => {
      activeAccessToken = accessToken
      const previousSocket = socket
      const url = `${websocketUrl}?access_token=${encodeURIComponent(accessToken)}`
      const next = new WebSocket(url)
      next.binaryType = 'arraybuffer'
      socket = next
      let settled = false

      next.onopen = () => {
        const cred = hooks.getCredential()
        if (!cred || hooks.isDisposed() || hooks.getState().phase === 'ending') {
          next.close()
          reject(new Error('The call ended before reconnecting.'))
          return
        }
        sendFrame(
          buildSetupPayload({
            model: cred.model,
            voiceName: cred.voiceName,
            systemInstruction: cred.systemInstruction,
            functionDeclarations: cred.functionDeclarations,
            ...(resumptionHandle ? { sessionResumptionHandle: resumptionHandle } : {}),
          }),
        )
        if (previousSocket && previousSocket !== next) previousSocket.close()
        settled = true
        resolve()
      }
      next.onmessage = (message: MessageEvent<ArrayBuffer | string>) => {
        if (socket !== next || hooks.isDisposed() || !hooks.isCurrentContext()) return
        const raw = typeof message.data === 'string'
          ? message.data
          : new TextDecoder().decode(message.data)
        for (const event of parseServerFrame(raw)) handleEvent(event)
      }
      next.onerror = () => {
        if (!settled) {
          settled = true
          reject(new Error('Could not reach the voice service.'))
        }
      }
      next.onclose = () => {
        if (socket !== next) return
        if (!settled) {
          settled = true
          reject(new Error('The voice connection closed before it opened.'))
          return
        }
        const phase = hooks.getState().phase
        if (phase === 'live') void reconnect()
        else if (phase === 'connecting') hooks.onFail('The voice service closed the connection during setup.')
      }
    })

  return {
    open: (accessToken, websocketUrl) => openSocket(accessToken, websocketUrl),
    clearPendingCatalogReload: () => {
      pendingCatalogReload = false
    },
    sendRaw: sendFrame,
    speak: (text) => sendFrame(buildTextPayload(text)),
    flushFinal: (durationMs) => flushBatch(true, durationMs),
    recordFinalUsageIfNeeded: (voiceSessionId, ledgerSessionId, model) => {
      if (usageSequence <= 0) return false
      usageSequence += 1
      try {
        return enqueueUsageReport({
          voiceSessionId,
          ledgerSessionId,
          sequence: usageSequence,
          model,
          usage: null,
          complete: true,
        }, hooks.context)
      } catch {
        return false
      }
    },
    canRotateForCatalog: () =>
      pendingCatalogReload && toolResponsesInFlight === 0 && resumableAfterToolResponses && Boolean(resumptionHandle),
    hasToolCallsInFlight: () => toolResponsesInFlight > 0,
    close: () => {
      activeAccessToken = null
      const closing = socket
      socket = null
      closing?.close()
    },
  }
}
