import type { DictationRequest } from './contract'

type Request = (request: DictationRequest) => Promise<unknown>

const samplesOf = (audioBase64: string) => {
  const padding = audioBase64.endsWith('==') ? 2 : audioBase64.endsWith('=') ? 1 : 0
  return (audioBase64.length / 4 * 3 - padding) / 2
}

/** Each caller owns one core token, including when cancellation races admission. */
export const transcribeWithCancellation = async (
  request: Request, audioBase64: string, signal: AbortSignal,
  whole?: { prefix: string, sampleCount: number },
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
    const sampleCount = whole?.sampleCount ?? samplesOf(audioBase64)
    const admitted = await request({ action: 'beginTranscription', sampleCount }) as { session: string }
    session = admitted.session
    if (cancelled) throw new Error('cancelled')
    const value = await request(whole
      ? { action: 'transcribe', audioBase64, session, prefix: whole.prefix }
      : { action: 'transcribe', audioBase64, session })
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

export const joinTranscripts = (parts: readonly string[]) =>
  parts.map(part => part.trim()).filter(Boolean).join(' ')

/**
 * One continuous dictation. Closed segments are recognized in order while the
 * person keeps talking (`transcribeSegment`, no history). Stop admits one core
 * session for the whole dictation and completes it with every segment's text
 * plus the tail, so history and the dictionary see one transcript.
 */
export class DictationSegments {
  private readonly texts: string[] = []
  private chain: Promise<void> = Promise.resolve()
  private failure: unknown = null
  private pending = 0
  private samples = 0
  private readonly controller = new AbortController()

  /** `recognized` receives the joined text of every segment recognized so far, for a live preview. */
  constructor(private readonly request: Request | { team: (pcm: string) => Promise<string> },
    private readonly maxPending = 2,
    private readonly recognized?: (text: string) => void) {}

  /** Throws when recognition has fallen behind or failed; audio is never dropped silently. */
  add(audioBase64: string) {
    if (this.failure) throw this.failure
    // Falling behind fails the whole dictation, so finish() can never complete without this audio.
    if (this.pending >= this.maxPending) {
      this.failure = new Error('busy')
      throw this.failure
    }
    this.samples += samplesOf(audioBase64)
    const index = this.texts.length
    this.texts.push('')
    this.pending += 1
    this.chain = this.chain.then(async () => {
      if (this.failure || this.controller.signal.aborted) return
      const value = typeof this.request === 'function'
        ? await this.request({ action: 'transcribeSegment', audioBase64 })
        : { text: await this.request.team(audioBase64) }
      if (!value || typeof value !== 'object' || !('text' in value) || typeof value.text !== 'string') {
        throw new Error('transcription')
      }
      this.texts[index] = value.text
      if (!this.controller.signal.aborted) this.recognized?.(joinTranscripts(this.texts))
    }).catch((error: unknown) => { this.failure ??= error }).finally(() => { this.pending -= 1 })
  }

  get failed() { return this.failure !== null }

  async finish(tailBase64: string, signal: AbortSignal): Promise<{ transcript: string }> {
    const abort = () => this.controller.abort()
    signal.addEventListener('abort', abort, { once: true })
    try {
      await this.chain
      if (signal.aborted) throw new Error('cancelled')
      if (this.failure) throw this.failure
      const prefix = joinTranscripts(this.texts)
      // A team model sees only the captured PCM, never the local dictionary or history.
      if (typeof this.request !== 'function') {
        const tail = tailBase64 ? await this.request.team(tailBase64) : ''
        if (signal.aborted || this.controller.signal.aborted) throw new Error('cancelled')
        return { transcript: joinTranscripts([prefix, tail]) }
      }
      if (!tailBase64) {
        if (!prefix) return { transcript: '' }
        // Every sample has already been recognized: complete with silence-free text only.
        return await transcribeWithCancellation(this.request, '', signal, { prefix, sampleCount: this.samples })
      }
      return await transcribeWithCancellation(this.request, tailBase64, signal,
        { prefix, sampleCount: this.samples + samplesOf(tailBase64) })
    } finally { signal.removeEventListener('abort', abort) }
  }

  cancel() { this.controller.abort() }
}
