import type { DictationEngine } from './dictation-engine'

/** The recognition gate admits a single transcriber. Pressure during loading or
 * transcription retires the decoder as soon as its last user has finished. */
export class DictationEngineLifetime {
  private loaded: Promise<DictationEngine> | null = null
  private retiring: Promise<void> = Promise.resolve()
  private users = 0
  private requested = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private pinned = false

  constructor(private create: () => Promise<DictationEngine>, private idleMs: number | null) {}

  private cancelTimer() {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  private schedule() {
    this.cancelTimer()
    if (this.idleMs !== null && this.loaded && !this.pinned && !this.users) {
      this.timer = setTimeout(() => { void this.release() }, this.idleMs)
    }
  }

  pinKeyboard(active: boolean) {
    this.pinned = active
    this.schedule()
  }

  async use<T>(work: (engine: DictationEngine) => Promise<T>): Promise<T> {
    this.cancelTimer()
    this.users++
    try {
      this.loaded ??= this.retiring.then(this.create).catch((error: unknown) => {
        this.loaded = null
        throw error
      })
      return await work(await this.loaded)
    } finally {
      this.users--
      if (this.requested) await this.release()
      else this.schedule()
    }
  }

  async release() {
    this.cancelTimer()
    this.requested = this.users > 0
    if (this.requested || !this.loaded) return
    const previous = this.loaded
    this.loaded = null
    this.retiring = previous.then((engine) => engine.destroy()).catch(() => undefined)
    await this.retiring
  }
}
