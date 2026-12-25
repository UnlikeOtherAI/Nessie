import { HELP_ADDRESS } from './history-bar'

export type ShakeHost = {
  /** The session that is open, or null when nobody is signed in. */
  session(): string | null
  /** False when the native side has something on screen that nobody may photograph. */
  photograph(session: string): Promise<boolean>
  open(address: string): void
  failed(error: unknown): void
}

/** Feedback itself is not reported about: the picture in it would be replaced. */
export const reportsAt = (address: string | null): boolean =>
  address !== null && address.split(/[?#]/, 1)[0] !== HELP_ADDRESS

/** Answers a shake: the picture first, then Feedback, which takes it. A second shake meanwhile does nothing. */
export const shakeReporter = (host: ShakeHost): () => Promise<void> => {
  let busy = false
  return async () => {
    const session = host.session()
    if (busy || session === null) return
    busy = true
    try {
      if (await host.photograph(session) && host.session() === session) host.open(HELP_ADDRESS)
    } catch (error) {
      host.failed(error)
    } finally {
      busy = false
    }
  }
}
