import { joinTranscripts } from '../../../../native/dictation/transcription'

type Recognize = (audioBase64: string, signal: AbortSignal) => Promise<{ transcript: string }>

/**
 * One continuous dictation through the configured model. Each closed segment is
 * its own short `/api/v1/messaging/voice/transcriptions` request, sent one at a time while
 * the person keeps talking; Stop sends the tail and returns the joined text.
 * At most `maxPending` segments wait; beyond that the dictation fails rather
 * than dropping or piling up audio.
 */
export class CloudDictationSegments {
  private readonly texts: string[] = []
  private chain: Promise<void> = Promise.resolve()
  private failure: unknown = null
  private pending = 0
  private readonly controller = new AbortController()

  constructor(private readonly recognize: Recognize, private readonly maxPending = 2) {}

  /** Throws when recognition has fallen behind or failed; audio is never dropped silently. */
  add(audioBase64: string) {
    if (this.failure) throw this.failure
    if (this.pending >= this.maxPending) {
      this.failure = new Error('busy')
      throw this.failure
    }
    const index = this.texts.length
    this.texts.push('')
    this.pending += 1
    this.chain = this.chain.then(async () => {
      if (this.failure || this.controller.signal.aborted) return
      this.texts[index] = (await this.recognize(audioBase64, this.controller.signal)).transcript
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
      const tail = tailBase64 ? (await this.recognize(tailBase64, this.controller.signal)).transcript : ''
      if (signal.aborted) throw new Error('cancelled')
      return { transcript: joinTranscripts([...this.texts, tail]) }
    } finally { signal.removeEventListener('abort', abort) }
  }

  /** Aborts the in-flight request and skips every queued one. */
  cancel() { this.controller.abort() }
}
