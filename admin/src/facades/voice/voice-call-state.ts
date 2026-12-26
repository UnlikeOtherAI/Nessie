import type { VoiceApi } from './voice-api'
import type { VoiceTranscriptLine } from '@nessie/schemas'

/** `held` is native-only: a cellular call took audio from this call. */
export type VoiceCallPhase = 'idle' | 'connecting' | 'live' | 'held' | 'ending' | 'failed'

export type VoiceCallState = {
  phase: VoiceCallPhase
  muted: boolean
  error: string | null
  transcript: VoiceTranscriptLine[]
  liveUserText: string
  liveAssistantText: string
  assistantSpeaking: boolean
  startedAt: number | null
  agentName: string | null
  /** Why the app ended the last call itself; null when somebody hung up. */
  endedFor: 'credits_exhausted' | null
}

export const IDLE_STATE: VoiceCallState = {
  phase: 'idle',
  muted: false,
  error: null,
  transcript: [],
  liveUserText: '',
  liveAssistantText: '',
  assistantSpeaking: false,
  startedAt: null,
  agentName: null,
  endedFor: null,
}

export type VoiceCall = {
  start: (target?: { agentId: string; threadId: string }) => Promise<void>
  end: () => Promise<void>
  setMuted: (muted: boolean) => void
  getState: () => VoiceCallState
  dispose: () => void
}

export type VoiceCallDeps = {
  api: VoiceApi
  onState: (state: VoiceCallState) => void
  /**
   * Fired once the call's record is written, so the feed can refetch.
   * The server publishes a realtime event too, but the record must appear
   * without depending on that arriving — it did not, and the record stayed
   * invisible until the conversation was re-entered.
   */
  onRecordWritten?: (threadId: string) => void
  /** Fired when `pa_send` posts into the main chat or a hand-off reply arrives. */
  onChatUpdated?: (threadId: string) => void
  /** Reads the caller's bearer token for authenticating `/api/v1/messaging/voice/sessions/:id/stream`. */
  getStreamToken?: () => string | null
  /** Optional WebSocket factory override for tests. */
  createStreamSocket?: (url: string, protocols?: string | string[]) => WebSocket
}
