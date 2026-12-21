import type { DictationSegments } from '../../../native/dictation/transcription'

type Microphone = {
  startRecording(): Promise<void>
  stopRecording(): Promise<{ tail: string; segments: number }>
  cancelRecording(): Promise<void>
}
const LAST_SEGMENT_WAIT_MS = 3000
type Phase = 'idle' | 'starting' | 'recording' | 'stopping'
/** A stopped recording: its closed segments (recognized or still recognizing) and the open tail. */
export type Recording = { segments: DictationSegments; tail: string }

/**
 * Permission and native callbacks can outlive the screen that requested them.
 * One continuous recording: native `recordingSegment` events go to `segment`,
 * and each recording gets its own `DictationSegments` from `segments()`.
 */
export class DictationCapture {
  private generation = 0
  private phase: Phase = 'idle'
  private current: DictationSegments | null = null
  private expected = 0
  constructor(private microphone: Microphone, private foreground: () => boolean,
    private changed: (phase: Phase) => void, private segments: () => DictationSegments,
    private failed: (error: unknown) => void = () => undefined) {}
  private is(phase: Phase) { return this.phase === phase }
  get recording() { return this.phase === 'recording' }
  private set(phase: Phase) { this.phase = phase; this.changed(phase) }
  private drop() { this.current?.cancel(); this.current = null }
  async start(permission: () => Promise<void>, segments = this.segments): Promise<boolean> {
    if (this.phase !== 'idle' || !this.foreground()) return false
    const generation = ++this.generation
    this.set('starting')
    try {
      await permission()
      if (generation !== this.generation || !this.foreground()) return false
      this.current = segments(); this.expected = 0
      await this.microphone.startRecording()
      if (generation !== this.generation) return false
      if (!this.foreground()) { await this.cancel(); return false }
      this.set('recording')
      return true
    } catch (error) {
      if (generation !== this.generation) return false
      this.drop()
      throw error
    } finally {
      if (generation === this.generation && this.is('starting')) this.set('idle')
    }
  }
  /** One native `recordingSegment` event. A gap or a recognizer that fell behind fails the recording. */
  segment(event: { audioBase64: string; index: number }) {
    const segments = this.current
    if (!segments || (this.phase !== 'recording' && this.phase !== 'stopping')) return
    try {
      if (event.index !== this.expected) throw new Error('segment')
      this.expected += 1
      segments.add(event.audioBase64)
    } catch (error) { this.failed(error) }
  }
  async stop(): Promise<Recording | null> {
    if (this.phase !== 'recording') return null
    const generation = this.generation
    this.set('stopping')
    try {
      const { tail, segments: emitted } = await this.microphone.stopRecording()
      // Events and the promise travel separately across the bridge: wait for any segment still in flight.
      for (let waited = 0; this.expected < emitted && waited < LAST_SEGMENT_WAIT_MS; waited += 20) {
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      if (this.expected < emitted) throw new Error('segment')
      const segments = this.current
      this.current = null
      if (!segments || generation !== this.generation || !this.foreground()) { segments?.cancel(); return null }
      return { segments, tail }
    } catch (error) {
      if (generation === this.generation) this.drop()
      throw error
    } finally { if (generation === this.generation) this.set('idle') }
  }
  async cancel(): Promise<void> {
    const generation = ++this.generation
    this.drop()
    this.set('stopping')
    try { await this.microphone.cancelRecording() }
    finally { if (generation === this.generation) this.set('idle') }
  }
}
