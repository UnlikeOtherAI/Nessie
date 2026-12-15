import { reportAdminFault } from '../../lib/error-reporting'
import type { VoiceSessionCredential } from '@nessie/schemas'

import {
  buildAudioPayload,
  buildSeedPayload,
  buildSetupPayload,
  buildTextPayload,
  buildToolResponsePayload,
  parseServerFrame,
  type GeminiServerEvent,
  type GeminiToolCall,
} from './gemini-live-protocol'
import {
  createVoicePlayback,
  decodePcmChunk,
  encodePcmFrame,
  startVoiceCapture,
  type VoiceCapture,
  type VoicePlayback,
} from './voice-audio'
import type { VoiceApi } from './voice-api'
import {
  clearTranscript,
  drainUsageOutbox,
  enqueueUsageReport,
  stashTranscript,
} from './voice-usage-outbox'
import { collectTranscript, type TranscriptCollector } from './voice-transcript-collector'
import { createAssistantHandoff, type AssistantHandoff } from './voice-assistant-handoff'
import { normaliseUsage } from './voice-usage-normalization'
import { IDLE_STATE, type VoiceCallState } from './voice-call-state'
export type { VoiceCallPhase, VoiceCallState } from './voice-call-state'

/** Browser call controller; authority and durable records stay server-side. */

/** Rotate a minute early, leaving room for a retry before the credential dies. */
const ROTATE_LEAD_MS = 60_000

export type VoiceCall = {
  start: () => Promise<void>
  end: () => Promise<void>
  setMuted: (muted: boolean) => void
  getState: () => VoiceCallState
  dispose: () => void
}

export const createVoiceCall = (deps: {
  api: VoiceApi
  onState: (state: VoiceCallState) => void
  /**
   * Fired once the call's record is written, so the feed can refetch.
   * The server publishes a realtime event too, but the record must appear
   * without depending on that arriving — it did not, and the record stayed
   * invisible until the conversation was re-entered.
   */
  onRecordWritten?: (threadId: string) => void
}): VoiceCall => {
  let state: VoiceCallState = { ...IDLE_STATE }
  let socket: WebSocket | null = null
  let capture: VoiceCapture | null = null
  let playback: VoicePlayback | null = null
  let credential: VoiceSessionCredential | null = null
  let resumptionHandle: string | null = null
  let rotateTimer: ReturnType<typeof setTimeout> | null = null
  let pendingCatalogReload = false
  let latestCatalogSequence = 0
  let rotationInFlight = false
  let toolResponsesInFlight = 0
  let resumableAfterToolResponses = true
  let usageSequence = 0
  let disposed = false
  let collector: TranscriptCollector = collectTranscript()
  let handoff: AssistantHandoff | null = null

  const publish = (patch: Partial<VoiceCallState>): void => {
    state = { ...state, ...patch }
    deps.onState(state)
  }

  const send = (payload: Record<string, unknown>): void => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload))
  }

  /**
   * Speaks a line the app produced rather than the person.
   *
   * Used to deliver an assistant reply that arrived after a hand-off; the
   * model reads it out in its own voice instead of the page interrupting with
   * synthetic speech.
   */
  const speakThroughModel = (text: string): void => {
    send(buildTextPayload(text))
  }

  const failCall = (message: string, error?: unknown): void => {
    if (disposed || state.phase === 'ending' || state.phase === 'failed') return
    reportAdminFault(error, 'voice', { faultCode: 'voice_call_failed' })
    publish({ phase: 'failed', error: message })
    void teardown()
  }

  /**
   * Answers one tool call.
   *
   * Everything runs server-side, so the model never holds a credential and
   * cannot reach anything the person could not. `pa_send` takes its own route
   * because it does not answer here and now: it starts a real run and the
   * reply arrives minutes later, as its own spoken turn.
   */
  const handleToolCall = async (call: GeminiToolCall): Promise<unknown> => {
    if (call.name === 'pa_send') {
      if (!credential?.functionDeclarations.some((item) => item['name'] === 'pa_send')) {
        return { ok: false, error: 'Load longer-work with tool_catalog first.' }
      }
      if (!handoff) return { ok: false, error: 'Hand-off is unavailable on this call.' }
      const text = typeof call.args['text'] === 'string' ? call.args['text'] : ''
      if (text.trim().length === 0) return { ok: false, error: 'No request text was provided.' }
      return handoff.dispatch(text, call.id)
    }
    if (!credential) return { ok: false, error: 'The call is not connected.' }
    try {
      const answer = await deps.api.runTool(credential.voiceSessionId, {
        providerCallId: call.id,
        name: call.name,
        args: call.args,
      })
      if (answer.catalog && answer.catalog.sequence > latestCatalogSequence) {
        latestCatalogSequence = answer.catalog.sequence
        const changed = answer.catalog.revision !== credential.catalogRevision
        credential = { ...credential, catalogRevision: answer.catalog.revision,
          catalogSequence: answer.catalog.sequence,
          functionDeclarations: answer.catalog.functionDeclarations }
        if (changed) {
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

  const handleEvent = (event: GeminiServerEvent): void => {
    switch (event.kind) {
      case 'setup-complete': {
        // Seed only on the first connect: a resumed session already holds the
        // conversation, and re-seeding would duplicate it into the context
        // Gemini re-bills on every turn.
        if (!resumptionHandle && credential && credential.seedTurns.length > 0) {
          send(buildSeedPayload(credential.seedTurns))
        }
        publish({ phase: 'live', startedAt: state.startedAt ?? Date.now() })
        break
      }
      case 'audio': {
        playback?.enqueue(decodePcmChunk(event.base64))
        if (!state.assistantSpeaking) publish({ assistantSpeaking: true })
        break
      }
      case 'user-transcript': {
        collector.appendUser(event.text)
        publish({ liveUserText: collector.liveUserText() })
        break
      }
      case 'assistant-transcript': {
        collector.appendAssistant(event.text)
        publish({ liveAssistantText: collector.liveAssistantText() })
        break
      }
      case 'turn-complete': {
        collector.finalise(Date.now())
        stashCurrentTranscript()
        publish({
          transcript: collector.lines(),
          liveUserText: '',
          liveAssistantText: '',
          assistantSpeaking: false,
        })
        break
      }
      case 'interrupted': {
        // The person talked over the model: drop what is already scheduled,
        // or it keeps talking for however much audio was buffered ahead.
        playback?.flush()
        collector.finalise(Date.now())
        publish({
          transcript: collector.lines(),
          liveAssistantText: '',
          assistantSpeaking: false,
        })
        break
      }
      case 'tool-calls': {
        // A handle issued before a function call may omit its response on
        // resumption. Wait for a fresh resumable update after answering.
        resumableAfterToolResponses = false
        for (const call of event.calls) {
          // Never await inside the socket handler: a hand-off does a network
          // round trip, and blocking here would stall incoming audio.
          toolResponsesInFlight += 1
          void handleToolCall(call).then((result) => {
            send(buildToolResponsePayload([{ id: call.id, name: call.name, result }]))
            toolResponsesInFlight -= 1
            if (pendingCatalogReload && toolResponsesInFlight === 0
              && resumableAfterToolResponses && resumptionHandle
              && !disposed && state.phase === 'live') {
              void rotate()
            }
          })
        }
        break
      }
      case 'resumption-handle': {
        resumptionHandle = event.handle
        if (toolResponsesInFlight === 0) resumableAfterToolResponses = true
        if (pendingCatalogReload && toolResponsesInFlight === 0
          && !disposed && state.phase === 'live') {
          void rotate()
        }
        break
      }
      case 'go-away': {
        // Google is rotating this socket. Reconnect on the same credential.
        void reconnect()
        break
      }
      case 'usage': {
        recordUsage(event.metadata)
        break
      }
    }
  }

  /**
   * Snapshots the transcript so far.
   *
   * The lines exist only on this device, so a tab that dies mid-call is the
   * one case where the record is unrecoverable. Written at each turn boundary
   * and cleared once the server has it.
   */
  const stashCurrentTranscript = (): void => {
    if (!credential || !state.startedAt) return
    const lines = collector.lines()
    if (lines.length === 0) return
    stashTranscript({
      voiceSessionId: credential.voiceSessionId,
      lines,
      durationMs: Date.now() - state.startedAt,
    })
  }

  const recordUsage = (metadata: Record<string, unknown>): void => {
    if (!credential) return
    usageSequence += 1
    enqueueUsageReport({
      voiceSessionId: credential.voiceSessionId,
      sequence: usageSequence,
      model: credential.model,
      usage: normaliseUsage(metadata),
      complete: false,
    })
    void drainUsageOutbox({ send: (report) => deps.api.reportUsage(report).then(() => undefined) })
  }

  const openSocket = (accessToken: string, websocketUrl: string): Promise<void> =>
    new Promise((resolve, reject) => {
      const previousSocket = socket
      // A browser cannot set request headers on a WebSocket, so the ephemeral
      // credential travels in the query string. It must be `access_token`,
      // not `key`: an ephemeral `auth_tokens/…` credential is not an API key,
      // and Google closes a `?key=` socket with 1007 "Obtain one from
      // CreateAuthToken and pass it in an `access_token` query param".
      // Verified against the live service, which is the only place the
      // difference shows.
      const url = `${websocketUrl}?access_token=${encodeURIComponent(accessToken)}`
      const next = new WebSocket(url)
      // Gemini Live answers in BINARY frames, so `message.data` would arrive
      // as a Blob and every frame would die in the parser's catch — the socket
      // opens, setup is sent, `setupComplete` comes back, and the client
      // ignores all of it with no error anywhere. Node's `ws` hides this
      // because a Buffer stringifies, which is why probes passed while the
      // browser could never work. ArrayBuffer decodes synchronously; a Blob
      // would need an await inside the frame handler.
      next.binaryType = 'arraybuffer'
      socket = next
      let settled = false

      next.onopen = () => {
        if (!credential || disposed || state.phase === 'ending') {
          next.close()
          reject(new Error('The call ended before reconnecting.'))
          return
        }
        send(
          buildSetupPayload({
            model: credential.model,
            voiceName: credential.voiceName,
            systemInstruction: credential.systemInstruction,
            functionDeclarations: credential.functionDeclarations,
            ...(resumptionHandle ? { sessionResumptionHandle: resumptionHandle } : {}),
          }),
        )
        if (previousSocket && previousSocket !== next) previousSocket.close()
        settled = true
        resolve()
      }
      next.onmessage = (message: MessageEvent<ArrayBuffer | string>) => {
        const raw =
          typeof message.data === 'string'
            ? message.data
            : new TextDecoder().decode(message.data)
        try {
          for (const event of parseServerFrame(raw)) handleEvent(event)
        } catch (error) {
          failCall('The voice service sent a response the call could not handle.', error)
        }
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
        // A close during a live call is recoverable only while the credential
        // is still valid and Gemini gave us a handle to resume with. A close
        // while still connecting is not recoverable and must say so — leaving
        // the dialog on "Connecting…" forever is how the binary-frame bug
        // presented, and an honest failure would have named it immediately.
        if (state.phase === 'live') {
          void reconnect()
        } else if (state.phase === 'connecting') {
          failCall('The voice service closed the connection during setup.')
        }
      }
    })

  /** Re-opens the socket on the current credential, resuming the conversation. */
  const reconnect = async (): Promise<void> => {
    if (disposed || !credential || state.phase === 'ending') return
    if (Date.parse(credential.expiresAt) - Date.now() < 5_000) {
      await rotate()
      return
    }
    try {
      await openSocket(credential.accessToken, credential.websocketUrl)
    } catch (error) {
      failCall('The call dropped and could not reconnect.', error)
    }
  }

  /**
   * Swaps in a fresh credential without ending the call.
   *
   * The voice session id survives, so the usage stream and the transcript slot
   * stay attached to this one call; only Google's 30-minute credential moves.
   */
  const rotate = async (): Promise<void> => {
    if (disposed || !credential || state.phase !== 'live' || rotationInFlight) return
    rotationInFlight = true
    try {
      const rotated = await deps.api.rotateSession(credential.voiceSessionId)
      if (disposed || !credential || state.phase !== 'live') return
      if (rotated.catalogSequence >= latestCatalogSequence) {
        latestCatalogSequence = rotated.catalogSequence
        credential = { ...credential, ...rotated }
      } else {
        credential = { ...credential, ...rotated,
          catalogRevision: credential.catalogRevision,
          catalogSequence: credential.catalogSequence,
          functionDeclarations: credential.functionDeclarations }
      }
      await openSocket(rotated.accessToken, rotated.websocketUrl)
      if (rotated.catalogSequence >= latestCatalogSequence) {
        pendingCatalogReload = false
      }
      scheduleRotation()
    } catch (error) {
      if (state.phase === 'live') failCall('The call reached its limit and ended.', error)
    } finally {
      rotationInFlight = false
      if (pendingCatalogReload && !disposed && state.phase === 'live'
        && toolResponsesInFlight === 0 && resumableAfterToolResponses && resumptionHandle) {
        queueMicrotask(() => void rotate())
      }
    }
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
    handoff?.stop()
    handoff = null
    const closing = socket
    socket = null
    closing?.close()
    await capture?.stop()
    capture = null
    await playback?.stop()
    playback = null
  }

  const getState = () => state

  return {
    getState,

    start: async () => {
      if (state.phase !== 'idle' && state.phase !== 'failed') return
      publish({ ...IDLE_STATE, phase: 'connecting' })
      collector = collectTranscript()
      usageSequence = 0
      resumptionHandle = null

      try {
        // Prove the microphone before minting: a credential is one-use and
        // holds a Ledger budget slot, so burning one on a browser that then
        // refuses audio wastes it until it expires.
        playback = createVoicePlayback()
        capture = await startVoiceCapture({
          onFrame: (frame) => send(buildAudioPayload(encodePcmFrame(frame))),
        })

        const installationId = await deps.api.ensureInstallation()
        credential = await deps.api.startSession(installationId)
        latestCatalogSequence = credential.catalogSequence
        publish({ agentName: credential.agentName })
        handoff = createAssistantHandoff({
          api: deps.api,
          speak: speakThroughModel,
          voiceSessionId: credential.voiceSessionId,
        })

        await openSocket(credential.accessToken, credential.websocketUrl)
        scheduleRotation()
      } catch (error) {
        const name = (error as { name?: unknown } | null)?.name
        const expected = name === 'NotAllowedError' || name === 'NotFoundError' || name === 'NotSupportedError'
        if (!expected && !disposed && getState().phase === 'connecting') {
          reportAdminFault(error, 'voice', { faultCode: 'voice_call_failed' })
        }
        await teardown()
        publish({
          phase: 'failed',
          error: error instanceof Error ? error.message : 'The call could not be started.',
        })
      }
    },

    end: async () => {
      if (state.phase === 'idle' || state.phase === 'ending') return
      const active = credential
      const startedAt = state.startedAt
      publish({ phase: 'ending' })
      await teardown()

      collector.finalise(Date.now())
      const lines = collector.lines()

      if (active) {
        // The final usage report closes Ledger's session; it is queued rather
        // than fire-and-forget so a failure here replays on the next call
        // instead of losing the call's last turn of spend.
        if (usageSequence > 0) {
          usageSequence += 1
          enqueueUsageReport({
            voiceSessionId: active.voiceSessionId,
            sequence: usageSequence,
            model: active.model,
            usage: null,
            complete: true,
          })
        }
        await drainUsageOutbox({
          send: (report) => deps.api.reportUsage(report).then(() => undefined),
        }).catch(() => undefined)

        try {
          if (lines.length > 0) {
            await deps.api.submitTranscript(
              active.voiceSessionId,
              lines,
              startedAt ? Date.now() - startedAt : 0,
            )
            clearTranscript(active.voiceSessionId)
            deps.onRecordWritten?.(active.threadId)
          } else {
            await deps.api.endSession(active.voiceSessionId)
          }
        } catch {
          // The call is over either way; a missing record is not worth
          // holding the UI in an ending state for.
        }
      }

      credential = null
      publish({ ...IDLE_STATE, transcript: lines })
    },

    setMuted: (muted: boolean) => {
      capture?.setMuted(muted)
      publish({ muted })
    },

    dispose: () => {
      disposed = true
      void teardown()
    },
  }
}
