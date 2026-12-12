import { createContext, useContext } from 'react'
import type { MeResponse, SignedInAccount } from '@nessie/schemas'
import type { AdmissionRecovery, AuthSessionState, BootstrapInput, BootstrapModeResponse, ExpectedTeamTarget,
  ExternalLoginInput, LoginInput, SessionPayload, SwitchContextInput, SwitchUoaTeamInput } from '@nessie/client-core'
import type { StoredTokenMode } from '../lib/storage'
import type { SessionCredentialSnapshot } from '../lib/imported-session-policy'
import type { SignedOutReason } from './session-startup'
import type { SignOutOutcome } from './useSessionLogout'

export type AuthSessionContextValue = {
  /**
   * Sign another account in beside the current one — the completion of "Add
   * another account" — and make it current. Nothing already signed in on this
   * device is signed out by it.
   */
  addAccount: (input: LoginInput) => Promise<void>
  /**
   * Answers the API's refusal of a bearer (request admission): one renewal for
   * UnlikeOtherAI's live check, otherwise the session ends and the sign-in
   * screen says why. Every API client of this session reports through it.
   */
  admission: AdmissionRecovery
  applyMeResponse: (nextMe: MeResponse) => Promise<void>
  bootstrap: (input: BootstrapInput) => Promise<void>
  bootstrapState: BootstrapModeResponse | null
  devLogin: () => Promise<void>
  redeemLoginCode: (code: string, siteAgent?: { installationId: string; hostOrigin: string }) => Promise<void>
  /** Every account this device is signed into, the current one included. */
  listSignedInAccounts: () => Promise<SignedInAccount[]>
  /** Returns the applied payload, including any verified `tenantHandoff`. */
  login: (input: LoginInput) => Promise<SessionPayload>
  /** Sign out of the current account; with others here, continue as the next. */
  logout: () => Promise<SignOutOutcome>
  me: MeResponse | null
  /**
   * The explicit entry this document arrived with — a tenant handoff or a
   * homepage landing entry — noted when the provider mounted, before the
   * address was cleaned. `isPending` stays true until the entry applies or
   * definitively fails, so a tenant gate hides its Sign in door while the
   * entry is still being redeemed and shows it once redemption has failed.
   * `sign-in` is a sign-in whose code the provider delivered to this team's
   * own address, exchanged here.
   */
  incomingEntry?: {
    kind?: 'handoff' | 'landing-entry' | 'sign-in'
    isPending: () => boolean
    retry: () => Promise<void>
  }
  /**
   * The bearer as of this instant, for work that continues after a switch
   * within one handler: `token` is the value of the render that started it.
   */
  readCurrentAccountSlot: () => string | null
  readCurrentUserId: () => string | null
  readCurrentToken: () => string | null
  readCurrentSessionScope: () => string | null
  reconcileSession: () => Promise<SessionPayload | null>
  /**
   * Complete an external-auth code exchange for a team-switch
   * reauthorization. Unlike `login` this never applies the exchanged session
   * until the payload proves it is scoped to exactly `expectedTeam`; a
   * mismatch leaves the current session, token, and query cache untouched.
   * Returns the applied payload. `{ teamSession: true }` asks UOA for the
   * target's session from the sign-in this session already holds, with no
   * browser (`POST /api/auth/session`, `teamSession`).
   */
  recoveryExchange: (
    input: ExternalLoginInput | { teamSession: true; activeTeamHandoff?: true },
    expectedTeam: ExpectedTeamTarget,
    sourceUserId: string,
  ) => Promise<SessionPayload>
  refreshAccessToken: (expected?: SessionCredentialSnapshot) => Promise<string | null>
  refreshSession: () => Promise<void>
  /** Retire a pending ambient startup so the person can explicitly sign in again. */
  restartSignIn: () => Promise<void>
  setUoaLocale: (locale: string) => Promise<void>
  sessionMode: StoredTokenMode
  sessionState: AuthSessionState
  /** Whether the initial live session reconciliation has settled (a snapshot is only a display hint). */
  startupSettled?: boolean
  /** Why the sign-in screen is showing, when the person did not just sign out. */
  signedOutReason: SignedOutReason | null
  /** Make another of this device's sign-ins current (its refresh-cookie slot). */
  switchAccount: (slot: string | null) => Promise<void>
  switchContext: (input: SwitchContextInput) => Promise<void>
  /**
   * `browserHandoff` asks the server for the new team's address with a ready
   * handoff (`tenantHandoff`); it is never sent from a native shell.
   */
  switchUoaTeam: (input: SwitchUoaTeamInput) => Promise<SessionPayload>
  token: string | null
}

export const AuthSessionContext = createContext<AuthSessionContextValue | null>(null)

export const useAuthSession = (): AuthSessionContextValue => {
  const context = useContext(AuthSessionContext)
  if (!context) {
    throw new Error('useAuthSession must be used within AuthSessionProvider')
  }

  return context
}

/** For read-only facades that can also render inside isolated component tests. */
export const useOptionalAuthSession = (): AuthSessionContextValue | null =>
  useContext(AuthSessionContext)
