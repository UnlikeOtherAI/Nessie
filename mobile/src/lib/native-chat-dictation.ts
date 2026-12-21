import { DictationSegments } from '../../../native/dictation/transcription'
import { isDictationStatus, type DictationRequest } from '../../../native/dictation/contract'
import { DictationCapture } from './dictation-capture'

/**
 * The native chat composer's doorway to the phone's dictation. The recognizer, the model setup and the
 * saved choice (`enabled`) all live in `local-dictation.ts`; the native recorder and its segment rule live in the
 * `nessie-dictation` module. This file lets SwiftUI and Compose drive that same flow, the way
 * `NativeDictation.tsx` and the hosted composer do, so there is one engine, one dictionary and one history.
 *
 * Swift sends a command and gets one reply; what follows a Stop (the transcript, or a failure) and anything that
 * ends a recording on its own (an interruption, the hour limit, a recognizer that fell behind) arrives as an event.
 * Local capture stays on the phone. An explicitly selected team recording uses the page that started it
 * to transcribe each segment and returns the joined transcript only to that composer.
 */
export type ChatDictationCommand = 'status' | 'setup' | 'start' | 'startTeam' | 'stop' | 'cancel'
export type ChatDictationMessage = { id: string; command: ChatDictationCommand }

export type ChatDictationFailure =
  | 'permission' | 'unavailable' | 'busy' | 'not_ready' | 'background' | 'interrupted' | 'cancelled' | 'failed'

/** What Swift hears after Stop, or when a recording ends by itself. */
export type ChatDictationEvent =
  | { type: 'finished'; text: string }
  | { type: 'failed'; code: ChatDictationFailure }

type Microphone = ConstructorParameters<typeof DictationCapture>[0]
export type ChatDictationDeps = {
  microphone: Microphone
  local: (request: DictationRequest) => Promise<unknown>
  foreground: () => boolean
  segments: () => DictationSegments
  teamSegment?: (id: string, pcm: string) => Promise<string>
  reply: (id: string, value: Record<string, unknown>) => void
  event: (value: ChatDictationEvent) => void
}

export const dictationFailure = (error: unknown): ChatDictationFailure => {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase()
  if (message.includes('permission')) return 'permission'
  if (message.includes('unavailable')) return 'unavailable'
  if (message.includes('not_ready')) return 'not_ready'
  if (message.includes('busy')) return 'busy'
  if (message.includes('cancel')) return 'cancelled'
  return 'failed'
}

export class NativeChatDictation {
  private readonly capture: DictationCapture
  private generation = 0
  private controller: AbortController | null = null
  private finishing = false

  constructor(private readonly deps: ChatDictationDeps) {
    this.capture = new DictationCapture(deps.microphone, deps.foreground, () => undefined, deps.segments,
      (error) => this.endsBy(dictationFailure(error)))
  }

  /** One command from Swift. A reply is always sent, so a request never waits for its own timeout. */
  async handle({ id, command }: ChatDictationMessage): Promise<void> {
    try {
      this.deps.reply(id, await this.run(command, id))
    } catch (error) {
      this.deps.reply(id, { error: dictationFailure(error) })
    }
  }

  private async run(command: ChatDictationCommand, id: string): Promise<Record<string, unknown>> {
    if (command === 'status') {
      const status = await this.deps.local({ action: 'status' })
      if (!isDictationStatus(status)) throw new Error('failed')
      return { phase: status.phase, enabled: status.enabled }
    }
    if (command === 'setup') {
      await this.deps.local({ action: 'open' })
      return {}
    }
    if (command === 'cancel') {
      await this.cancel()
      return {}
    }
    if (command === 'stop') {
      if (this.finishing) return {}
      if (!this.capture.recording) return { error: 'cancelled' }
      void this.finish()
      return {}
    }
    const generation = this.generation
    const team = this.deps.teamSegment
    if (command === 'startTeam') {
      if (!team) return { error: 'unavailable' }
    } else {
      const status = await this.deps.local({ action: 'status' })
      if (!isDictationStatus(status) || status.phase !== 'ready' || !status.enabled) return { error: 'not_ready' }
    }
    if (generation !== this.generation) return { error: 'cancelled' }
    if (this.finishing) return { error: 'busy' }
    const started = await this.capture.start(async () => undefined,
      command === 'startTeam' && team ? () => new DictationSegments({ team: pcm => team(id, pcm) }) : undefined)
    if (!started) return { error: this.deps.foreground() ? 'busy' : 'background' }
    if (generation !== this.generation) return { error: 'cancelled' }
    return {}
  }

  /** The hosted flow's Stop: the open tail is recognised, one core session completes, the joined text is returned. */
  private async finish(): Promise<void> {
    if (this.finishing) return
    this.finishing = true
    const generation = this.generation
    const controller = new AbortController()
    this.controller = controller
    try {
      const recording = await this.capture.stop()
      if (generation !== this.generation) return
      if (!recording) throw new Error('interrupted')
      const result = await recording.segments.finish(recording.tail, controller.signal)
      if (controller.signal.aborted || generation !== this.generation) return
      this.deps.event({ type: 'finished', text: result.transcript })
    } catch (error) {
      if (controller.signal.aborted || generation !== this.generation) return
      this.deps.event({ type: 'failed', code: dictationFailure(error) })
    } finally {
      this.finishing = false
      if (this.controller === controller) this.controller = null
    }
  }

  /** Native closed a segment. */
  segment(event: { audioBase64: string; index: number }) { this.capture.segment(event) }

  /** An hour has been captured: native stopped capturing and waits for Stop, which the person did not press. */
  limit() { if (this.capture.recording) void this.finish() }

  /** A call, another app or a route change took the microphone. */
  interrupted() { void this.endsBy('interrupted') }

  /** Stops without a transcript; the recording and any recognition under way are dropped. */
  async cancel(): Promise<void> {
    this.generation += 1
    this.controller?.abort()
    await this.capture.cancel()
  }

  /** A recording that ends by itself: tell Swift, which keeps what the person had typed and shows why. */
  private async endsBy(code: ChatDictationFailure): Promise<void> {
    const wasActive = this.capture.recording || this.finishing
    await this.cancel().catch(() => undefined)
    if (wasActive) this.deps.event({ type: 'failed', code })
  }
}
