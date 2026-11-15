type Core = (action: string, value?: string, session?: string) => Promise<unknown>

/** Cancellation invalidates pending admission and an admitted core session. */
export class DictationRecognition {
  private generation = 0
  private session: string | null = null
  private busy = false
  constructor(private core: Core) {}
  async cancel(): Promise<void> {
    this.generation += 1
    const session = this.session
    this.session = null
    if (session) await this.core('cancel', '', session)
  }
  async run(sampleCount: number, recognize: () => Promise<string>): Promise<string> {
    if (this.busy) throw new Error('busy')
    this.busy = true
    const generation = ++this.generation
    let session: string | null = null
    try {
      const admitted = await this.core('begin', String(sampleCount)) as { session: string }
      session = admitted.session
      if (generation !== this.generation) throw new Error('cancelled')
      this.session = session
      const text = await recognize()
      if (generation !== this.generation) throw new Error('cancelled')
      const completed = await this.core('complete', text, session) as { transcript: string }
      session = null
      if (generation !== this.generation) throw new Error('cancelled')
      return completed.transcript
    } finally {
      if (session) await this.core('cancel', '', session).catch(() => undefined)
      if (generation === this.generation) this.session = null
      this.busy = false
    }
  }
}
