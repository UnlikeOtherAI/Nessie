import { useCallback } from 'react'
import type { MeResponse, SignedInAccount } from '@nessie/schemas'
import type {
  AuthSessionApi,
  SessionMutationCoordinator,
  SessionPayload,
} from '@nessie/client-core'
import { rememberSignedOutSlot } from '../lib/account-slots'
import { endOtherSignInsOf } from './useAccountSessions'
import { createApiClient } from '../lib/api-client'
import {
  createImportedSessionApplyTracker,
  resolveTerminatingSessionCredential,
  type SessionCredentialSnapshot,
} from '../lib/imported-session-policy'
import { NATIVE_PUSH_UNREGISTER_EVENT } from '../lib/native-push-registration'
import { isReactNativeWebView } from '../lib/native-shell'
import { removeBrowserPushEnrollmentsOnLogout } from '../lib/web-push'
import {
  NATIVE_CLEANUP_LOGOUT_TIMEOUT_MS,
  performTerminalSessionLogout,
} from './terminal-session-logout'

/** Where signing out left this device: signed out, or on the next account. */
export type SignOutOutcome = 'signed-out' | 'switched'

const unregisterNativePushDevice = (): Promise<void> =>
  new Promise((resolve) => {
    window.dispatchEvent(
      new CustomEvent(NATIVE_PUSH_UNREGISTER_EVENT, { detail: { complete: resolve } }),
    )
  })

/** The native bridge normally settles at once; never let it hold a sign-out. */
const unregisterNativePushDeviceBounded = (): Promise<void> =>
  new Promise((resolve) => {
    const timeout = setTimeout(resolve, NATIVE_CLEANUP_LOGOUT_TIMEOUT_MS)
    void unregisterNativePushDevice().then(() => {
      clearTimeout(timeout)
      resolve()
    })
  })

type UseSessionLogoutInput = {
  accountSlotRef: { current: string | null }
  authApi: AuthSessionApi
  importedApplyTracker: ReturnType<typeof createImportedSessionApplyTracker>
  listSignedInAccounts: () => Promise<SignedInAccount[]>
  meRef: { current: MeResponse | null }
  readSessionCredential: () => SessionCredentialSnapshot
  sessionMutations: SessionMutationCoordinator
  switchAccount: (slot: string | null) => Promise<SessionPayload>
}

/**
 * Signing out of the current account.
 *
 * With another account signed in on this device, signing out of one is not
 * leaving: the person continues as the next account instead of landing on the
 * sign-in screen. Its push registrations are removed while its own bearer can
 * still prove them, the next account is applied through the session
 * coordinator as any switch is, and only then is the ended sign-in revoked —
 * by its own bearer, in its own slot. Alone, it is the terminal logout it has
 * always been. Either way the slot is marked signed out first, so a revocation
 * that never lands cannot bring the account back as a one-click row.
 *
 * Somebody signed in more than once on this device is signed out of every one
 * of those sign-ins (`endOtherSignInsOf`): signing out is leaving the device,
 * and a second sign-in left behind would offer them as still signed in.
 */
export const useSessionLogout = ({
  accountSlotRef,
  authApi,
  importedApplyTracker,
  listSignedInAccounts,
  meRef,
  readSessionCredential,
  sessionMutations,
  switchAccount,
}: UseSessionLogoutInput) => {
  const terminalLogout = useCallback(async (
    initiating: SessionCredentialSnapshot,
    endingSlot: string | null,
    remoteRevoked = false,
  ): Promise<void> => {
    // Capture the ending credential before terminate synchronously clears
    // tokenRef; the terminal payload's bearer (if any) still wins. Native
    // cleanup must start while the authenticated bridge is still mounted, so
    // its gate reads the initiating snapshot (an imported bearer never
    // registered native push and never revokes a remote session).
    const pendingImportedTokens = importedApplyTracker.tokens()
    await performTerminalSessionLogout({
      currentBearer: initiating.token,
      isNative: isReactNativeWebView() && initiating.mode !== 'imported' && !remoteRevoked,
      logout: async (bearer) => {
        const ending = resolveTerminatingSessionCredential({
          initiating,
          pendingImportedTokens,
          terminalToken: bearer,
        })
        if (ending.mode === 'imported' || remoteRevoked) return
        await authApi.logout(ending.token, { accountSlot: endingSlot })
      },
      terminate: (finalize) => sessionMutations.terminate(finalize),
      unregisterNative: unregisterNativePushDevice,
      unregisterBrowser: remoteRevoked ? undefined
        : () => removeBrowserPushEnrollmentsOnLogout(createApiClient(initiating.token)),
    })
  }, [authApi, importedApplyTracker, sessionMutations])

  return useCallback(async (): Promise<SignOutOutcome> => {
    const initiating = readSessionCredential()
    const endingSlot = accountSlotRef.current
    const endingUserId = meRef.current?.user.id ?? null
    const endingSessionId = meRef.current?.session.sessionId ?? null
    // UOA must end its family before local credentials disappear, so a failed
    // upstream logout remains retryable and unused login grants cannot survive.
    const remoteRevoked = initiating.mode !== 'imported' && meRef.current?.auth.providerType === 'uoa'
    if (remoteRevoked) {
      if (isReactNativeWebView()) await unregisterNativePushDeviceBounded()
      else await removeBrowserPushEnrollmentsOnLogout(createApiClient(initiating.token)).catch(() => undefined)
      await authApi.logout(initiating.token, { accountSlot: endingSlot, requireConfirmation: true })
      if (accountSlotRef.current !== endingSlot || meRef.current?.session.sessionId !== endingSessionId) {
        return 'switched'
      }
    }
    let listed: SignedInAccount[]
    try {
      listed = await listSignedInAccounts()
    } catch {
      listed = []
    }
    const next = listed.find((account) => account.slot !== endingSlot && account.user.id !== endingUserId)
    if (remoteRevoked && (accountSlotRef.current !== endingSlot
      || meRef.current?.session.sessionId !== endingSessionId)) return 'switched'
    // A legacy imported bearer owns no sign-in of its own to mark.
    if (initiating.mode !== 'imported') {
      rememberSignedOutSlot(endingSlot)
      await endOtherSignInsOf(authApi, { slot: endingSlot, userId: endingUserId }, listed)
    }
    if (!next) {
      await terminalLogout(initiating, endingSlot, remoteRevoked)
      return 'signed-out'
    }

    if (initiating.mode !== 'imported' && !remoteRevoked) {
      if (isReactNativeWebView()) await unregisterNativePushDeviceBounded()
      else {
        await removeBrowserPushEnrollmentsOnLogout(createApiClient(initiating.token))
          .catch(() => undefined)
      }
    }
    try {
      await switchAccount(next.slot)
    } catch {
      // The next account had ended too: sign out of this one as if alone.
      await terminalLogout(initiating, endingSlot, remoteRevoked)
      return 'signed-out'
    }
    if (initiating.mode !== 'imported' && !remoteRevoked) {
      await authApi.logout(initiating.token, { accountSlot: endingSlot })
    }
    return 'switched'
  }, [
    accountSlotRef,
    authApi,
    listSignedInAccounts,
    meRef,
    readSessionCredential,
    switchAccount,
    terminalLogout,
  ])
}
