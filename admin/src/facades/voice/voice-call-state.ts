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
}
