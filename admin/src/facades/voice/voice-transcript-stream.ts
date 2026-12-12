import type { VoiceTranscriptFragment } from '@nessie/schemas'
import type { VoiceCallState } from './voice-call-state'
import type { VoiceStreamSocket } from './voice-stream-socket'
import type { TranscriptCollector } from './voice-transcript-collector'

export function createTranscriptBatchWriter(hooks: {
  collector: () => TranscriptCollector
  streamSocket: () => VoiceStreamSocket | null
  getState: () => VoiceCallState
  stashTranscript: () => void
}) {
  let syncedLineCount = 0
  return async (final = false, explicitDurationMs?: number): Promise<boolean> => {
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
}
