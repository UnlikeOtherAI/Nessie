import { useEffect } from 'react'
import type { MeResponse } from '@nessie/schemas'
import type { AuthSessionState } from '@nessie/client-core'

import { forgetSessionSnapshot, rememberSessionSnapshot } from '../lib/session-snapshot-storage'
import type { StoredTokenMode } from '../lib/storage'
import { sessionApiOrigin } from './session-startup'

/**
 * Writes the session snapshot a return visit paints from (session-startup.ts):
 * after every applied session and every admitted `/me`, the current `me`
 * beside the bearer and slot it belongs to. `me` and the bearer are committed
 * together, so the pair written is always one session's.
 *
 * Only a renewable session keeps one. An imported bearer, a first-run setup
 * and a withheld session (`me` gone while its bearer waits on renewal) leave
 * none behind; signing out clears it with the bearer (`clearStoredToken`).
 */
export const useSessionSnapshotPersistence = ({ accountSlotRef, me, sessionMode, sessionState, token }: {
  accountSlotRef: { current: string | null }
  me: MeResponse | null
  sessionMode: StoredTokenMode
  sessionState: AuthSessionState
  token: string | null
}): void => {
  useEffect(() => {
    if (sessionState === 'bootstrap' || (token && sessionMode === 'imported')) {
      forgetSessionSnapshot()
      return
    }
    if (sessionState !== 'authenticated' || !me || !token) return
    rememberSessionSnapshot({ accountSlot: accountSlotRef.current, apiOrigin: sessionApiOrigin(), token }, me)
  }, [accountSlotRef, me, sessionMode, sessionState, token])
}
