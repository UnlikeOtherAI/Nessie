/**
 * OpenAI GPT-Live (`gpt-live-1.1`) WebRTC `"oai-events"` data-channel protocol helpers.
 *
 * The browser never holds an OpenAI credential or configures models/voices
 * directly: Ledger creates the upstream session server-side via
 * `POST /v1/live/sessions` and returns only the WebRTC SDP answer. Over the
 * direct data channel, the client handles transcripts, client-side delegation
 * notices (`session.delegation.created`), spoken hand-off results
 * (`session.commentary.append`), mute control, usage updates, and closure.
 */

export type OpenAiLiveUsageUpdate = {
  seconds?: number
  standbySeconds?: number
}

export type OpenAiLiveServerEvent =
  | { kind: 'session-started'; sessionId: string | null }
  | { kind: 'user-transcript-delta'; text: string; isFinal: boolean }
  | { kind: 'assistant-transcript-delta'; text: string; isFinal: boolean }
  | { kind: 'delegation-created'; delegationId: string; status: string | null }
  | { kind: 'input-audio-muted'; muted: boolean }
  | { kind: 'usage-updated'; usage: OpenAiLiveUsageUpdate }
  | { kind: 'session-closed'; reason: string | null }
  | { kind: 'error'; message: string; code: string | null }

/** Preserved alias for test callers importing `OpenAiRealtimeServerEvent`. */
export type OpenAiRealtimeServerEvent = OpenAiLiveServerEvent

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const nonNegativeNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined

const extractTextField = (event: Record<string, unknown>): string => {
  if (typeof event['delta'] === 'string') return event['delta']
  if (typeof event['transcript'] === 'string') return event['transcript']
  if (typeof event['text'] === 'string') return event['text']
  return ''
}

export const parseOpenAiLiveEvent = (raw: string): OpenAiLiveServerEvent | null => {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  const event = asRecord(parsed)
  const type = event?.['type']
  if (!event || typeof type !== 'string') return null

  switch (type) {
    case 'session.started': {
      const session = asRecord(event['session'])
      const sessionId = typeof session?.['id'] === 'string'
        ? session['id']
        : typeof event['session_id'] === 'string'
          ? event['session_id']
          : null
      return { kind: 'session-started', sessionId }
    }
    case 'session.input_transcript.delta':
    case 'session.input_transcript.completed': {
      const text = extractTextField(event)
      const isFinal = type === 'session.input_transcript.completed' || event['final'] === true
      if (!text && !isFinal) return null
      return { kind: 'user-transcript-delta', text, isFinal }
    }
    case 'session.output_transcript.delta':
    case 'session.output_transcript.completed':
    case 'session.output_transcript.done': {
      const text = extractTextField(event)
      const isFinal = type !== 'session.output_transcript.delta' || event['final'] === true
      if (!text && !isFinal) return null
      return { kind: 'assistant-transcript-delta', text, isFinal }
    }
    case 'session.delegation.created': {
      const delegation = asRecord(event['delegation'])
      const delegationId =
        typeof delegation?.['id'] === 'string'
          ? delegation['id']
          : typeof event['delegation_id'] === 'string'
            ? event['delegation_id']
            : typeof event['id'] === 'string'
              ? event['id']
              : null
      if (!delegationId || delegationId.length === 0) return null
      const status = typeof delegation?.['status'] === 'string' ? delegation['status'] : null
      return { kind: 'delegation-created', delegationId, status }
    }
    case 'session.input_audio.muted':
      return { kind: 'input-audio-muted', muted: true }
    case 'session.input_audio.unmuted':
      return { kind: 'input-audio-muted', muted: false }
    case 'session.usage.updated': {
      const usageObj = asRecord(event['usage']) ?? event
      const seconds =
        nonNegativeNumber(usageObj['active_seconds']) ??
        nonNegativeNumber(usageObj['activeSeconds']) ??
        nonNegativeNumber(usageObj['seconds']) ??
        nonNegativeNumber(usageObj['total_seconds'])
      const standbySeconds =
        nonNegativeNumber(usageObj['standby_seconds']) ??
        nonNegativeNumber(usageObj['standbySeconds'])
      return {
        kind: 'usage-updated',
        usage: {
          ...(seconds !== undefined ? { seconds } : {}),
          ...(standbySeconds !== undefined ? { standbySeconds } : {}),
        },
      }
    }
    case 'session.closed': {
      const reason = typeof event['reason'] === 'string' ? event['reason'] : null
      return { kind: 'session-closed', reason }
    }
    case 'error': {
      const err = asRecord(event['error'])
      const message = typeof err?.['message'] === 'string'
        ? err['message']
        : typeof event['message'] === 'string'
          ? event['message']
          : 'OpenAI live voice session error.'
      const code = typeof err?.['code'] === 'string' ? err['code'] : null
      return { kind: 'error', message, code }
    }
    default:
      return null
  }
}

export const parseOpenAiRealtimeEvent = parseOpenAiLiveEvent

export const buildGptLiveCommentAppend = (
  content: string,
  delegationId?: string,
): Record<string, unknown> => ({
  type: 'session.commentary.append',
  item: {
    content,
    ...(delegationId ? { delegation_id: delegationId } : {}),
  },
})

export const buildGptLiveThinkingAppend = (
  content: string,
  delegationId?: string,
): Record<string, unknown> => ({
  type: 'session.thinking.append',
  item: {
    content,
    ...(delegationId ? { delegation_id: delegationId } : {}),
  },
})

export const buildGptLiveInputAudioMute = (): Record<string, unknown> => ({
  type: 'session.input_audio.mute',
})

export const buildGptLiveInputAudioUnmute = (): Record<string, unknown> => ({
  type: 'session.input_audio.unmute',
})

export const buildGptLiveClose = (): Record<string, unknown> => ({
  type: 'session.close',
})
