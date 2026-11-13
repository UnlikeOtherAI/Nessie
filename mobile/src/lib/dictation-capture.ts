type Microphone = {
  startRecording(): Promise<void>
  stopRecording(): Promise<string>
  cancelRecording(): Promise<void>
}
type Phase = 'idle' | 'starting' | 'recording' | 'stopping'

/** Permission and native callbacks can outlive the screen that requested them. */
export class DictationCapture {
  private generation = 0
  private phase: Phase = 'idle'
  constructor(private microphone: Microphone, private foreground: () => boolean,
    private changed: (phase: Phase) => void) {}
  private is(phase: Phase) { return this.phase === phase }
  private set(phase: Phase) { this.phase = phase; this.changed(phase) }
  async start(permission: () => Promise<void>): Promise<boolean> {
    if (this.phase !== 'idle' || !this.foreground()) return false
    const generation = ++this.generation
    this.set('starting')
    try {
      await permission()
      if (generation !== this.generation || !this.foreground()) return false
      await this.microphone.startRecording()
      if (generation !== this.generation) return false
      if (!this.foreground()) { await this.cancel(); return false }
      this.set('recording')
      return true
    } catch (error) {
      if (generation !== this.generation) return false
      throw error
    } finally {
      if (generation === this.generation && this.is('starting')) this.set('idle')
    }
  }
  async stop(): Promise<string | null> {
    if (this.phase !== 'recording') return null
    const generation = this.generation
    this.set('stopping')
    try {
      const pcm = await this.microphone.stopRecording()
      return generation === this.generation && this.foreground() ? pcm : null
    } finally { if (generation === this.generation) this.set('idle') }
  }
  async cancel(): Promise<void> {
    const generation = ++this.generation
    this.set('stopping')
    try { await this.microphone.cancelRecording() }
    finally { if (generation === this.generation) this.set('idle') }
  }
}
