import type { SessionMutationCoordinator, SessionPayload } from '@nessie/client-core'
import {
  blockAmbientRefresh,
  isAmbientRefreshBlocked,
  unblockAmbientRefresh,
} from './ambient-refresh-gate'

// The provider-side host wiring for the terminal ambient-refresh gate: one
// ref per mounted provider, initialized from the persisted marker, plus the
// coordinator hooks that set it. Kept outside AuthSessionProvider so the
// provider stays under its line cap and the gate lifecycle lives in one
// cohesive module.
export type AmbientRefreshGateHost = {
  /** Synchronous in-memory gate, exact even before a React commit. */
  ref: { current: boolean }
  /**
   * Coordinator `onTerminalStart`: persists the marker and sets the ref the
   * instant a logout or foreign fence BEGINS — before any awaited DELETE or
   * revocation — so a page/Tauri/WebView remount during that pending work
   * still starts fenced.
   */
  onTerminalStart: () => void
  /**
   * Coordinator `onTerminal`: the post-clear notification. The gate is
   * already set by `onTerminalStart`; nothing further to do here.
   */
  onTerminal: () => void
  /** Reads the ref at call time for the coordinator's ambient facades. */
  isBlocked: () => boolean
  /**
   * Clears ref and marker after a successfully APPLIED explicit sign-in
   * (`applyExplicitSignIn`) or validated explicit recovery.
   */
  reopen: () => void
  /**
   * Drops this mount's in-memory copy once the persisted marker is gone. A
   * peer tab's applied explicit sign-in removes the marker but cannot reach
   * this ref, and the session this tab then adopts from that peer has to be
   * able to renew here too. A marker that is still persisted keeps it shut.
   */
  followPeerSignIn: () => void
}

/**
 * How every explicit sign-in applies its session: through the session
 * coordinator and, only once that session has applied, reopening the gate.
 * One doorway rather than a `run` followed by a `reopen` at each call site:
 * the one-off login code ran the coordinator itself and skipped the reopen,
 * which left a person signed in behind a persisted fence — nothing renewed,
 * and the next page load refused to restore the session it had just stored.
 */
export const applyExplicitSignIn = async (
  host: {
    ambientRefreshGate: Pick<AmbientRefreshGateHost, 'reopen'>
    sessionMutations: Pick<SessionMutationCoordinator, 'run'>
  },
  signIn: () => Promise<SessionPayload>,
): Promise<SessionPayload> => {
  const payload = await host.sessionMutations.run(signIn)
  host.ambientRefreshGate.reopen()
  return payload
}

export const createAmbientRefreshGateHost = (): AmbientRefreshGateHost => {
  const ref = { current: isAmbientRefreshBlocked() }
  return {
    ref,
    onTerminalStart: () => {
      // Fail closed in memory even when browser storage is denied.
      ref.current = true
      blockAmbientRefresh()
    },
    onTerminal: () => undefined,
    isBlocked: () => {
      if (ref.current) return true
      const persisted = isAmbientRefreshBlocked()
      if (persisted) ref.current = true
      return persisted
    },
    reopen: () => {
      ref.current = false
      unblockAmbientRefresh()
    },
    followPeerSignIn: () => {
      if (!isAmbientRefreshBlocked()) ref.current = false
    },
  }
}
