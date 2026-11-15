import type { DictationRequest } from './contract'

type Request = (request: DictationRequest) => Promise<unknown>

/** Each caller owns one core token, including when cancellation races admission. */
export const transcribeWithCancellation = async (
  request: Request, audioBase64: string, signal: AbortSignal,
): Promise<{ transcript: string }> => {
  let session: string | undefined
  let cancelled = signal.aborted
  const cancel = () => {
    cancelled = true
    if (session) void request({ action: 'cancelTranscription', session }).catch(() => undefined)
  }
  // No overall limit: slow catalogue models legitimately take longer than the
  // recording itself. Stop and Cancel arrive through the signal.
  signal.addEventListener('abort', cancel, { once: true })
  try {
    if (cancelled) throw new Error('cancelled')
    const padding = audioBase64.endsWith('==') ? 2 : audioBase64.endsWith('=') ? 1 : 0
    const sampleCount = (audioBase64.length / 4 * 3 - padding) / 2
    const admitted = await request({ action: 'beginTranscription', sampleCount }) as { session: string }
    session = admitted.session
    if (cancelled) throw new Error('cancelled')
    const value = await request({ action: 'transcribe', audioBase64, session })
    if (cancelled) throw new Error('cancelled')
    if (!value || typeof value !== 'object' || !('transcript' in value) || typeof value.transcript !== 'string') {
      throw new Error('transcription')
    }
    return { transcript: value.transcript }
  } finally {
    signal.removeEventListener('abort', cancel)
    if (session) await request({ action: 'cancelTranscription', session }).catch(() => undefined)
  }
}
