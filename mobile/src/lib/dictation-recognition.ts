/** A timed-out native decoder cannot be reused until its in-flight call settles.
 * Cancellation releases the caller immediately, but keeps the engine quarantined.
 * The owner then destroys/reloads it before admitting another request. */
export class DictationRecognition {
  private active: { id: string; invalid: boolean; timedOut: boolean; reject: (error: Error) => void } | null = null
  constructor(private blocked: () => void, private recover: () => Promise<void>, private timeoutMs = 60_000) {}
  get busy(): boolean { return this.active !== null }
  cancel(id: string, timedOut = false): void {
    const active = this.active
    if (!active || active.id !== id) return
    active.invalid = true
    if (timedOut && !active.timedOut) { active.timedOut = true; this.blocked() }
    active.reject(new Error(timedOut ? 'recognition_timeout' : 'cancelled'))
  }
  async run(id: string, recognize: () => Promise<string>): Promise<string> {
    if (this.active) throw new Error('busy')
    let reject!: (error: Error) => void
    const cancellation = new Promise<never>((_resolve, fail) => { reject = fail })
    const active = { id, invalid: false, timedOut: false, reject }
    this.active = active
    const timer = setTimeout(() => this.cancel(id, true), this.timeoutMs)
    const work = (async () => {
      try {
        const text = await recognize()
        if (active.invalid) throw new Error('cancelled')
        return text
      } finally {
        clearTimeout(timer)
        try { if (active.timedOut) await this.recover() }
        finally { if (this.active === active) this.active = null }
      }
    })()
    return Promise.race([work, cancellation])
  }
}
