import { reportAdminFault } from '../../lib/error-reporting-client'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import { ApiClientError } from '@nessie/client-core'
import type { VoiceSessionCredential } from '@nessie/schemas'

import { createTranscriptBatchWriter } from './voice-transcript-stream'
import { openFishCall } from './fish-live-transport'
import { buildAudioPayload } from './gemini-live-protocol'
import { createGeminiCallTransport, type GeminiCallTransport } from './gemini-live-transport'
import {
  acquireVoiceMicrophone,
  createVoicePlayback,
  encodePcmFrame,
  startVoiceCapture,
  type VoiceCapture,
  type VoicePlayback,
} from './voice-audio'
import { createOpenAiCallTransport, type OpenAiCallTransport } from './openai-webrtc-transport'
import type { PreparedOpenAiWebrtcOffer } from './openai-webrtc-connection'
import {
  createVoiceStreamSocket,
  redactVoiceUrlSecrets,
  type VoiceStreamSocket,
} from './voice-stream-socket'
import {
  assertUsageOutboxReadable,
  drainTranscriptOutbox,
  drainUsageOutbox,
  holdLiveTranscript,
  stashTranscript,
} from './voice-usage-outbox'
import { collectTranscript, type TranscriptCollector } from './voice-transcript-collector'
import { createAssistantHandoff, type AssistantHandoff } from './voice-assistant-handoff'
import { IDLE_STATE, type VoiceCall, type VoiceCallDeps, type VoiceCallState } from './voice-call-state'
import { CREDIT_FAREWELL_NOTICE, playCreditWarningBeeps, scheduleCreditEnding } from './voice-credit-ending'
export type { VoiceCall, VoiceCallPhase, VoiceCallState } from './voice-call-state'

/** Browser call controller; authority, delegation, and durable records stay server-side. */

const ROTATE_LEAD_MS = 60_000
const ROTATE_RETRY_MS = 5_000

/** A refused rotation that may succeed on its own: the network, Nessie or Ledger was briefly unavailable. */
const transient = (error: unknown): boolean => !(error instanceof ApiClientError)
  || error.status >= 500 || error.status === 429 || error.status === 408

export const createVoiceCall = (deps: VoiceCallDeps): VoiceCall => {
  const context = readTeamContentContext()
  let state: VoiceCallState = { ...IDLE_STATE }
  let streamSocket: VoiceStreamSocket | null = null
  let micStream: MediaStream | null = null
  let openAiTransport: OpenAiCallTransport | null = null
  let geminiTransport: GeminiCallTransport | null = null
  let fishTransport: ReturnType<typeof openFishCall> | null = null
  let flushFish: ReturnType<typeof createTranscriptBatchWriter> | null = null
  let capture: VoiceCapture | null = null
  let playback: VoicePlayback | null = null
  let credential: VoiceSessionCredential | null = null
  let releaseTranscript: (() => void) | undefined
  let rotateTimer: ReturnType<typeof setTimeout> | null = null
  let latestCatalogSequence = 0
  let rotationInFlight = false
  let attempt = 0
  let creditEnding: Array<ReturnType<typeof setTimeout>> | null = null
  let disposed = false
  let collector: TranscriptCollector = collectTranscript()
  let handoff: AssistantHandoff | null = null

  const publish = (patch: Partial<VoiceCallState>): void => {
    state = { ...state, ...patch }
    if (!disposed && isCurrentTeamContent(context)) deps.onState(state)
  }

  const isOpenAi = (): boolean => credential?.transport === 'openai-webrtc'

  const speakThroughModel = (text: string): void => {
    if (fishTransport) fishTransport.speak(text)
    else if (isOpenAi()) openAiTransport?.speak(text)
    else geminiTransport?.speak(text)
  }

  const stashCurrentTranscript = (): void => {
    if (!credential || !state.startedAt) return
    const lines = collector.lines()
    if (lines.length === 0) return
    stashTranscript({
      voiceSessionId: credential.voiceSessionId,
      lines,
      durationMs: Date.now() - state.startedAt,
    }, context)
  }

  const failCall = (rawMessage: string): void => {
    stashCurrentTranscript()
    if (credential) void deps.api.endSession(credential.voiceSessionId).catch(() => undefined)
    releaseTranscript?.()
    releaseTranscript = undefined
    publish({ phase: 'failed', error: redactVoiceUrlSecrets(rawMessage) })
    void teardown()
  }

  const rotate = async (): Promise<void> => {
    if (disposed || !credential || state.phase !== 'live' || rotationInFlight) return
    rotationInFlight = true
    let prepared: PreparedOpenAiWebrtcOffer | null = null
    let renewed = false
    try {
      if (isOpenAi() && openAiTransport && micStream && typeof RTCPeerConnection !== 'undefined') {
        prepared = await openAiTransport.prepareOffer(micStream)
      }
      const rotated = await deps.api.rotateSession(
        credential.voiceSessionId,
        prepared ? { sdp: prepared.offerSdp } : undefined,
      )
      if (disposed || !credential || state.phase !== 'live') {
        prepared?.cancel({ keepStream: true })
        return
      }
      if (rotated.catalogSequence >= latestCatalogSequence) {
        latestCatalogSequence = rotated.catalogSequence
        credential = { ...credential, ...rotated }
        geminiTransport?.clearPendingCatalogReload()
      } else {
        credential = {
          ...credential,
          ...rotated,
          catalogRevision: credential.catalogRevision,
          catalogSequence: credential.catalogSequence,
          functionDeclarations: credential.functionDeclarations,
        }
      }
      if (rotated.transport === 'openai-webrtc' || credential.transport === 'openai-webrtc') {
        if (!micStream || !openAiTransport) throw new Error('Microphone stream is unavailable.')
        const offer = prepared ?? await openAiTransport.prepareOffer(micStream)
        await openAiTransport.attachPrepared(offer, micStream, rotated.sdpAnswer)
      } else {
        prepared?.cancel({ keepStream: true })
        if (!geminiTransport) throw new Error('Voice transport is unavailable.')
        await geminiTransport.open(rotated.accessToken, rotated.websocketUrl)
      }
      // Credits were topped up in time: the call simply carries on.
      cancelCreditEnding()
      scheduleRotation()
      renewed = true
      } catch (error) {
      if (!disposed) reportAdminFault(error, 'voice', { faultCode: 'voice_rotation_failed' })
      prepared?.cancel({ keepStream: true })
      if (disposed || state.phase !== 'live' || !credential) return
      const left = Date.parse(credential.expiresAt) - Date.now()
      if (error instanceof ApiClientError && error.code === 'VOICE_CREDITS_EXHAUSTED') endForCredits(left)
      else if (transient(error) && left > ROTATE_RETRY_MS * 2) {
        if (rotateTimer) clearTimeout(rotateTimer)
        rotateTimer = setTimeout(() => void rotate(), ROTATE_RETRY_MS)
      } else failCall('The call could not reconnect and ended.')
    } finally {
      rotationInFlight = false
      // A refused renewal waits for its own retry rather than spinning on a catalog change.
      if (renewed && !isOpenAi() && geminiTransport?.canRotateForCatalog()
        && !disposed && state.phase === 'live') {
        queueMicrotask(() => void rotate())
      }
    }
  }

  const cancelCreditEnding = (): void => {
    for (const timer of creditEnding ?? []) clearTimeout(timer)
    creditEnding = null
  }

  /** Until the current session runs out the call goes on: beeps, one more try, a goodbye, then hang up. */
  const endForCredits = (left: number): void => {
    if (creditEnding) return
    creditEnding = scheduleCreditEnding(left, {
      warn: () => void playCreditWarningBeeps().catch(() => undefined),
      retry: () => void rotate(),
      farewell: () => speakThroughModel(CREDIT_FAREWELL_NOTICE),
      hangUp: () => void finish('credits_exhausted'),
    })
  }

  const scheduleRotation = (): void => {
    if (rotateTimer) clearTimeout(rotateTimer)
    if (!credential) return
    const delay = Math.max(5_000, Date.parse(credential.expiresAt) - Date.now() - ROTATE_LEAD_MS)
    rotateTimer = setTimeout(() => void rotate(), delay)
  }

  const teardown = async (): Promise<void> => {
    if (rotateTimer) {
      clearTimeout(rotateTimer)
      rotateTimer = null
    }
    cancelCreditEnding()
    fishTransport?.close()
    fishTransport = null
    flushFish = null
    handoff?.stop()
    handoff = null
    openAiTransport?.close()
    openAiTransport = null
    geminiTransport?.close()
    geminiTransport = null
    streamSocket?.close()
    streamSocket = null
    await capture?.stop()
    capture = null
    micStream?.getTracks().forEach((track) => track.stop())
    micStream = null
    await playback?.stop()
    playback = null
  }

  const dispose = () => {
    disposed = true
    stashCurrentTranscript()
    releaseTranscript?.()
    releaseTranscript = undefined
    context.signal.removeEventListener('abort', dispose)
    void teardown()
  }
  context.signal.addEventListener('abort', dispose, { once: true })

  /** Ends the call. `credits_exhausted` is recorded with the call when the app hung up for want of credits. */
  const finish = async (endedFor?: 'credits_exhausted'): Promise<void> => {
    if (state.phase === 'idle' || state.phase === 'ending') return
    attempt += 1
    const active = credential
    const startedAt = state.startedAt
    const activeStream = streamSocket
    const activeGemini = geminiTransport
    publish({ phase: 'ending' })
    if (fishTransport) {
      fishTransport.close()
      micStream?.getTracks().forEach(track => track.stop())
      playback?.flush()
    }

    collector.finalise(Date.now())
    const lines = collector.lines()
    const durationMs = startedAt ? Math.max(0, Date.now() - startedAt) : 0
    let streamCompleted = false

    if (active && activeStream) {
      if (endedFor) activeStream.endForCredits()
      try {
        if (active.transport === 'openai-webrtc' && openAiTransport) {
          await openAiTransport.gracefulClose()
          streamCompleted = await openAiTransport.flushFinal(durationMs)
        } else if (flushFish) {
          streamCompleted = await flushFish(true, durationMs)
        } else if (activeGemini) {
          streamCompleted = await activeGemini.flushFinal(durationMs)
        }
        activeStream.sendCallEnd(durationMs)
        await activeStream.flushPendingBatches()
      } catch {
        streamCompleted = false
      }
    }

    if (active && active.transport !== 'openai-webrtc' && activeGemini && !streamCompleted) {
      activeGemini.recordFinalUsageIfNeeded(active.voiceSessionId, active.ledgerSessionId, active.model)
    }

    await teardown()

    if (active) {
      const isOpenAiSession = active.transport === 'openai-webrtc'
      const finalEntry = { voiceSessionId: active.voiceSessionId, lines, durationMs, ...(endedFor ? { endedFor } : {}) }
      if (lines.length && !streamCompleted) stashTranscript(finalEntry, context)
      releaseTranscript?.()
      releaseTranscript = undefined
      if (!isOpenAiSession && !streamCompleted) {
        await drainUsageOutbox({
          send: (report) => deps.api.reportUsage(report),
        }, context, active.voiceSessionId).catch(() => undefined)
      }
      try {
        if (lines.length > 0 && !streamCompleted) {
          await drainTranscriptOutbox({
            send: async (entry) => {
              await deps.api.submitTranscript(entry.voiceSessionId, entry.lines, entry.durationMs, entry.endedFor)
              if (isCurrentTeamContent(context)) deps.onRecordWritten?.(active.threadId)
            },
          }, context, finalEntry)
        } else if (!streamCompleted && isCurrentTeamContent(context)) {
          await deps.api.endSession(active.voiceSessionId)
        }
      } catch {
        // Call already terminated cleanly locally.
      }
    }

    credential = null
    publish({ ...IDLE_STATE, transcript: lines, endedFor: endedFor ?? null })
  }

  return {
    getState: () => state,

    start: async (target) => {
      if (disposed || !isCurrentTeamContent(context)) return
      if (state.phase !== 'idle' && state.phase !== 'failed') return
      const generation = ++attempt
      const current = () => !disposed && attempt === generation && isCurrentTeamContent(context)
      publish({ ...IDLE_STATE, phase: 'connecting' })
      collector = collectTranscript()
      let preparedOffer: PreparedOpenAiWebrtcOffer | null = null

      try {
        assertUsageOutboxReadable(context)
        const microphoneStream = await acquireVoiceMicrophone()
        if (!current()) { microphoneStream.getTracks().forEach(track => track.stop()); return }
        micStream = microphoneStream

        const candidateTransport = createOpenAiCallTransport({
          api: deps.api,
          getCredential: () => credential,
          getState: () => state,
          collector: () => collector,
          streamSocket: () => streamSocket,
          publish,
          stashTranscript: stashCurrentTranscript,
          onRotate: rotate,
          onFail: failCall,
          isDisposed: () => disposed || !isCurrentTeamContent(context),
        })
        if (typeof RTCPeerConnection !== 'undefined') {
          preparedOffer = await candidateTransport.prepareOffer(micStream).catch(() => null)
        }

        const installationId = await deps.api.ensureInstallation()
        if (!current()) { preparedOffer?.cancel({ keepStream: true }); return }
        const started = await deps.api.startSession(installationId, {
          ...target,
          supportsFish: true,
          ...(preparedOffer ? { sdp: preparedOffer.offerSdp } : {}),
        })
        if (!current()) {
          preparedOffer?.cancel({ keepStream: true })
          await deps.api.endSession(started.voiceSessionId).catch(() => undefined)
          return
        }
        credential = started

        releaseTranscript = holdLiveTranscript(context, credential.voiceSessionId)
        latestCatalogSequence = credential.catalogSequence
        publish({ agentName: credential.agentName })

        if (credential.streamPath) {
          const activeThreadId = credential.threadId
          streamSocket = createVoiceStreamSocket({
            streamPath: credential.streamPath,
            ...(deps.getStreamToken ? { getToken: deps.getStreamToken } : {}),
            ...(deps.createStreamSocket ? { createSocket: deps.createStreamSocket } : {}),
            onAssistantReply: (text) => speakThroughModel(text),
            onChatUpdated: () => {
              if (isCurrentTeamContent(context)) deps.onChatUpdated?.(activeThreadId)
            },
            onRecordWritten: () => {
              if (isCurrentTeamContent(context)) deps.onRecordWritten?.(activeThreadId)
            },
          })
          await streamSocket.connect().catch(() => undefined)
          if (!current()) { preparedOffer?.cancel({ keepStream: true }); return }
        }

        handoff = createAssistantHandoff({
          api: deps.api,
          speak: speakThroughModel,
          onChatUpdated: () => {
            if (isCurrentTeamContent(context) && credential) {
              deps.onChatUpdated?.(credential.threadId)
            }
          },
          voiceSessionId: credential.voiceSessionId,
        })

        if (credential.transport === 'fish-websocket') {
          preparedOffer?.cancel({ keepStream: true })
          playback = createVoicePlayback()
          const session = credential
          flushFish = createTranscriptBatchWriter({
            collector: () => collector, streamSocket: () => streamSocket, getState: () => state,
            stashTranscript: stashCurrentTranscript,
          })
          const transport = openFishCall(session.accessToken, {
            voiceName: session.voiceName,
            playback, transcript: collector, publish, onFail: failCall,
            onTranscript: () => { void flushFish?.().catch(() => undefined) },
            onTurn: async (text, id) => {
              const result = await handoff?.dispatch(text, `${session.voiceSessionId}:${id}`)
              if (result?.status === 'failed') throw new Error('Could not deliver the call turn.')
            },
          })
          fishTransport = transport
          credential = { ...session, accessToken: '' }
          const microphone = await startVoiceCapture({ onFrame: transport.audio }, micStream)
          if (fishTransport !== transport) { await microphone.stop(); return }
          capture = microphone
        } else if (credential.transport === 'openai-webrtc') {
          openAiTransport = candidateTransport
          const offer = preparedOffer ?? await openAiTransport.prepareOffer(micStream)
          await openAiTransport.attachPrepared(offer, micStream, credential.sdpAnswer)
        } else {
          preparedOffer?.cancel({ keepStream: true })
          geminiTransport = createGeminiCallTransport({
            api: deps.api,
            context,
            getCredential: () => credential,
            updateCredentialCatalog: (catalog) => {
              if (!credential || catalog.sequence <= latestCatalogSequence) return
              latestCatalogSequence = catalog.sequence
              credential = {
                ...credential,
                catalogRevision: catalog.revision,
                catalogSequence: catalog.sequence,
                functionDeclarations: catalog.functionDeclarations,
              }
            },
            getState: () => state,
            collector: () => collector,
            streamSocket: () => streamSocket,
            playback: () => playback,
            publish,
            stashTranscript: stashCurrentTranscript,
            handoffDispatch: (text, callId) =>
              handoff
                ? handoff.dispatch(text, callId)
                : Promise.resolve({ ok: false, error: 'Hand-off is unavailable on this call.' }),
            onRotate: rotate,
            onFail: failCall,
            isDisposed: () => disposed || !isCurrentTeamContent(context),
            isCurrentContext: () => isCurrentTeamContent(context),
          })
          playback = createVoicePlayback()
          capture = await startVoiceCapture({
            onFrame: (frame) => geminiTransport?.sendRaw(buildAudioPayload(encodePcmFrame(frame))),
          }, micStream)
          await geminiTransport.open(credential.accessToken, credential.websocketUrl)
        }
        if (!current()) return
        if (credential.transport !== 'fish-websocket') scheduleRotation()
      } catch (error) {
        if (current()) reportAdminFault(error, 'voice', { faultCode: 'voice_start_failed' })
        preparedOffer?.cancel({ keepStream: true })
        if (!current()) return
        if (credential) void deps.api.endSession(credential.voiceSessionId).catch(() => undefined)
        releaseTranscript?.()
        releaseTranscript = undefined
        await teardown()
        const raw = error instanceof Error ? error.message : 'The call could not be started.'
        publish({ phase: 'failed', error: redactVoiceUrlSecrets(raw) })
      }
    },

    end: () => finish(),

    setMuted: (muted: boolean) => {
      capture?.setMuted(muted)
      openAiTransport?.setMuted(muted)
      publish({ muted })
    },

    dispose,
  }
}
