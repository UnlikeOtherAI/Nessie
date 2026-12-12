import { useCallback } from 'react'
import type { SignedInAccount } from '@nessie/schemas'
import type {
  AuthSessionApi,
  BootstrapInput,
  LoginInput,
  SessionMutationCoordinator,
  SessionPayload,
} from '@nessie/client-core'
import {
  forgetEndedSignedOutSlots,
  isSignedOutSlot,
  mintAccountSlot,
  rememberSignedOutSlot,
} from '../lib/account-slots'
import { redeemSessionDebugCode } from '../lib/session-debug-import'
import { applyExplicitSignIn, type AmbientRefreshGateHost } from './ambient-refresh-gate-host'

/** The account a switch named is no longer signed in on this device. */
export class SignedInAccountEndedError extends Error {
  constructor() {
    super('That account is no longer signed in on this device.')
    this.name = 'SignedInAccountEndedError'
  }
}

/**
 * One person can be signed in more than once on a device. A sign-in never
 * ends another: a tab on another team's address may be using the earlier one,
 * and ending it there is what used to send people round the sign-in pages
 * again. Lists show a person once (lib/signed-in-accounts.ts).
 *
 * Signing out is where they end together, because the person is leaving this
 * device and not one of its tabs. Each is marked signed out first, so one whose
 * revocation is lost is revoked again by the next list read rather than coming
 * back as a one-click row.
 */
export const endOtherSignInsOf = async (
  authApi: Pick<AuthSessionApi, 'logout'>,
  ending: { slot: string | null; userId: string | null },
  listed: readonly SignedInAccount[],
): Promise<void> => {
  for (const account of listed) {
    if (ending.userId === null || account.user.id !== ending.userId || account.slot === ending.slot) continue
    rememberSignedOutSlot(account.slot)
    // Only a named slot's cookie may be sent to be revoked; the original one
    // stays hidden until its family ends (lib/account-slots.ts).
    if (account.slot !== null) await authApi.logout(null, { accountSlot: account.slot }).catch(() => undefined)
  }
}

type UseAccountSessionsInput = {
  ambientRefreshGate: AmbientRefreshGateHost
  authApi: AuthSessionApi
  // Counts login-code redemptions in flight, so no ambient refresh joins one
  // and takes its bearer for a refresh result.
  importedMutationsInFlightRef: { current: number }
  sessionMutations: SessionMutationCoordinator
}

/**
 * The several sign-ins one device can hold (docs/deployment-modes-and-auth-spec/
 * multiple-accounts.md): listing them, every way a new one is made, and
 * switching between them. Every change still queues through the one session
 * coordinator, so a switch can never interleave with a refresh of the account
 * it replaces.
 */
export const useAccountSessions = ({
  ambientRefreshGate,
  authApi,
  importedMutationsInFlightRef,
  sessionMutations,
}: UseAccountSessionsInput) => {
  /**
   * The server's list, minus anything signed out on this device. A signed-out
   * named slot the server still lists had its revocation lost; it is asked
   * again, and dropped from the markers once the server stops listing it.
   */
  const listSignedInAccounts = useCallback(async (): Promise<SignedInAccount[]> => {
    const listed = await authApi.listAccounts()
    forgetEndedSignedOutSlots(listed.map((account) => account.slot))
    for (const account of listed) {
      if (account.slot !== null && isSignedOutSlot(account.slot)) {
        void authApi.logout(null, { accountSlot: account.slot })
      }
    }
    return listed.filter((account) => !isSignedOutSlot(account.slot))
  }, [authApi])

  // Every sign-in below applies through this, so none can leave the terminal
  // fence set behind the session it made (ambient-refresh-gate-host.ts).
  const signIn = useCallback(
    (request: () => Promise<SessionPayload>): Promise<SessionPayload> =>
      applyExplicitSignIn({ ambientRefreshGate, sessionMutations }, request),
    [ambientRefreshGate, sessionMutations],
  )

  /**
   * Every sign-in gets a slot of its own, so signing in never replaces an
   * account that is already here — the login screen's and "Add another
   * account" alike — and never ends an earlier sign-in by the same person.
   */
  const signInToNewSlot = useCallback((request: LoginInput): Promise<SessionPayload> =>
    signIn(() => authApi.login(request, { accountSlot: mintAccountSlot() })), [authApi, signIn])

  const bootstrap = useCallback(async (input: BootstrapInput): Promise<void> => {
    await signIn(() => authApi.bootstrap(input, { accountSlot: mintAccountSlot() }))
  }, [authApi, signIn])

  const devLogin = useCallback(async (): Promise<void> => {
    await signIn(() => authApi.devLogin({ accountSlot: mintAccountSlot() }))
  }, [authApi, signIn])

  /**
   * A one-off login code (docs/standards/debug-login.md) is a sign-in like the
   * others: it makes a session and a slot of its own.
   */
  const redeemLoginCode = useCallback(async (code: string,
    siteAgent?: { installationId: string; hostOrigin: string }): Promise<void> => {
    importedMutationsInFlightRef.current += 1
    try {
      await signIn(() => redeemSessionDebugCode(code, siteAgent))
    } finally {
      importedMutationsInFlightRef.current -= 1
    }
  }, [importedMutationsInFlightRef, signIn])

  /**
   * Make another of this device's sign-ins the current one. A sign-in that
   * turns out to be over throws instead of signing the current account out:
   * the switch never happened, so nothing about the current session changes.
   */
  const switchAccount = useCallback((slot: string | null): Promise<SessionPayload> =>
    signIn(async () => {
      const next = await authApi.refresh({ accountSlot: slot })
      if (!next) throw new SignedInAccountEndedError()
      return next
    }), [authApi, signIn])

  return {
    bootstrap,
    devLogin,
    listSignedInAccounts,
    redeemLoginCode,
    signInToNewSlot,
    switchAccount,
  }
}
