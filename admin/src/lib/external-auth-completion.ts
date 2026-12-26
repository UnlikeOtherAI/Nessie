import { AuthSessionApiError, type AuthSessionState, type SessionPayload } from '@nessie/client-core'
import { readTeamAddressHandoffUrl, readTenantHandoffUrl } from './browser-handoff'
import { parseTenantReturn } from './tenant-return'
import { programApprovalTeam } from './program-approval-team'
import { readChatMessageTarget } from './chat-message-link'
import { readInvitationTarget } from './invitation-return'
import { CHOOSE_USE_PATH } from './family-sign-up'
import { claimPendingExternalAuth, clearPendingExternalAuthMatching,
  clearTeamAuthorizationRetry, readPendingExternalAuth, rememberTeamAuthorizationRetry } from './pkce'
import type {
  ExternalAuthCallbackEnvelope,
} from './external-auth-callback'

export type ExternalAuthCompletionResult =
  | { claimed: true; messageKey: 'cancelled'; outcome: 'cancelled'; returnPath: string }
  | { claimed: true; outcome: 'completed'; returnPath: string; tenantHandoffUrl?: string }
  | { claimed: true; messageKey: 'failed' | 'serviceAccessDenied' | 'serviceAccessUnavailable'; outcome: 'failed'; returnPath: string }
  | { claimed: false; messageKey: 'expired'; outcome: 'ignored'; returnPath: string }
  | { claimed: false; messageKey: 'verificationFailed'; outcome: 'state-mismatch'; returnPath: string }

const DEFAULT_RETURN_PATH = '/channels'
const LOGIN_PATH = '/login'
const MAX_RETURN_PATH_LENGTH = 512
const safeReturnPath = (value: string | undefined, fallback: string): string =>
  value
  && value.startsWith('/')
  && !value.startsWith('//')
  && !/[\\\u0000-\u001f\u007f]/.test(value)
  && value.length <= MAX_RETURN_PATH_LENGTH
    ? value
    : fallback

/**
 * Where the server may hand the new session: the validated tenant address the
 * sign-in started from, or the address of the team the exchange signs into.
 */
type BrowserHandoffRequest = { browserHandoff?: { targetUrl: string }; activeTeamHandoff?: true }

type ExternalAuthExchangeInput = {
  code: string
  codeVerifier: string
  providerId: string
  redirectUri: string
  organizationId?: string
  theme?: string
} & BrowserHandoffRequest

export type ExternalAuthRecoveryExchange = (
  input: ExternalAuthExchangeInput,
  expectedTeam: { organizationId: string; teamId: string },
  sourceUserId: string,
) => Promise<SessionPayload>

/**
 * One terminal callback path for web, Tauri, iOS and Android. The callback hub
 * serializes process-local replays, while the pending record remains durable
 * until this completion clears it. A stale state does not consume a newer launch.
 */
type ExternalAuthExchange = (input: ExternalAuthExchangeInput) => Promise<SessionPayload | void>

export const completeExternalAuthCallback = async (input: {
  /** Signs the exchanged account in beside the current one ("Add another account"). */
  addAccount: ExternalAuthExchange
  /**
   * The validated tenant address this sign-in started from, if any. The
   * exchange asks the server to hand the session straight to it; an added
   * account chooses its own team and never carries one.
   */
  browserHandoffTarget?: string | null
  /**
   * The domain team addresses live under, when this is the shared browser
   * entry, which is never where a signed-in browser stays
   * (layouts/tenant/HostedBrowserEntry.tsx). A sign-in there that names no
   * address and lands on the team landing asks the exchange for the address of
   * the team it signs into, instead of asking for it afterwards, and follows
   * the answer only onto a host under this domain.
   */
  sharedEntryTeamDomain?: string | null
  envelope: ExternalAuthCallbackEnvelope
  login: ExternalAuthExchange
  onExchangeError?: (error: unknown) => void
  recoveryExchange: ExternalAuthRecoveryExchange
  waitForSessionReady: () => Promise<AuthSessionState>
}): Promise<ExternalAuthCompletionResult> => {
  const { callback, redirectUri } = input.envelope
  const claim = claimPendingExternalAuth(callback.state, { allowMissingState: callback.kind !== 'code' })
  if (claim.kind === 'absent') {
    return {
      claimed: false,
      messageKey: 'expired',
      outcome: 'ignored',
      returnPath: LOGIN_PATH,
    }
  }

  // The captured route is where switching began. A *successful* switch rescopes
  // the session, and the old team's channels, threads and documents do not
  // exist in the new one — returning there lands on not-found, so a completed
  // switch goes to the home every team has. Cancel or failure changed
  // nothing, so the person stays exactly where they were standing. An added
  // account is the same shape: it opens at its own home, and a cancelled one
  // leaves the current account where it was.
  //
  // A launcher may name a different arrival for the completed flow, and only
  // the completed one: founding an organisation sends the person to the
  // billing-region prompt. It is held to the same in-app-path rules, so it can
  // only ever be a route this app owns, and it must resolve in any team for the
  // same reason `/channels` is the default.
  const capturedPath = safeReturnPath(claim.pending.returnPath, DEFAULT_RETURN_PATH)
  const captured = new URL(capturedPath, 'https://nessie.invalid')
  const invitationReturn = readInvitationTarget(captured.search)
    ?? (captured.pathname === LOGIN_PATH ? readChatMessageTarget(captured.search) : null)
  const leavesCurrentPlace = Boolean(claim.pending.targetTeam || claim.pending.addAccount)
  const arrivalPath = leavesCurrentPlace && !invitationReturn ? DEFAULT_RETURN_PATH : capturedPath
  const successPath = safeReturnPath(claim.pending.successPath, arrivalPath)
  const failurePath = leavesCurrentPlace || invitationReturn ? capturedPath : LOGIN_PATH
  if (claim.kind === 'state-mismatch') {
    return {
      claimed: false,
      messageKey: 'verificationFailed',
      outcome: 'state-mismatch',
      returnPath: failurePath,
    }
  }

  const finish = (result: ExternalAuthCompletionResult): ExternalAuthCompletionResult => {
    // The provider/restore await may outlive a deliberate replacement launch.
    // Only the still-owned state may publish terminal cleanup or retry intent.
    if (!clearPendingExternalAuthMatching(claim.pending.state)) {
      return { claimed: false, messageKey: 'verificationFailed', outcome: 'state-mismatch', returnPath: failurePath }
    }
    if (claim.pending.targetTeam) {
      if (result.outcome === 'completed') clearTeamAuthorizationRetry(claim.pending)
      else rememberTeamAuthorizationRetry(claim.pending)
    } else if (invitationReturn) {
      const intent = { providerId: claim.pending.providerId, targetTeam: invitationReturn }
      if (result.outcome === 'completed') clearTeamAuthorizationRetry(intent)
      else rememberTeamAuthorizationRetry(intent)
    }
    return result
  }

  if (callback.kind === 'cancelled') {
    return finish({
      claimed: true,
      messageKey: 'cancelled',
      outcome: 'cancelled',
      returnPath: failurePath,
    })
  }
  if (callback.kind === 'provider-error') {
    return finish({
      claimed: true, messageKey: 'failed', outcome: 'failed', returnPath: failurePath,
    })
  }

  const pending = claim.pending
  const exchangeInput = {
    code: callback.code,
    codeVerifier: pending.codeVerifier,
    providerId: pending.providerId,
    redirectUri,
    ...(pending.organizationId ? { organizationId: pending.organizationId } : {}),
    ...(pending.theme && !pending.ssoIntent ? { theme: pending.theme } : {}),
  }

  const carriesDestination = !pending.addAccount && !invitationReturn
  // The launch owns a selected program return across the provider round trip.
  // Another remembered tenant must not redirect this callback to its workspace.
  const resume = new URL(successPath, 'https://nessie.invalid')
  const selectedReturn = pending.targetTeam && resume.pathname === LOGIN_PATH
    ? parseTenantReturn(resume.searchParams.get('return'), new URL(redirectUri).origin) : null
  const selection = selectedReturn && programApprovalTeam(selectedReturn)
  if (selection && (selection.organizationId !== pending.targetTeam?.organizationId
    || selection.teamId !== pending.targetTeam?.teamId)) {
    return finish({ claimed: true, messageKey: 'failed', outcome: 'failed', returnPath: failurePath })
  }
  const programReturn = pending.targetTeam && captured.pathname === '/settings/security'
    && captured.searchParams.get('browser') === '1' && captured.searchParams.has('authorize')
  if (programReturn && (!selection || selection.requestId !== captured.searchParams.get('authorize'))) {
    return finish({ claimed: true, messageKey: 'failed', outcome: 'failed', returnPath: failurePath })
  }
  const handoffTarget = carriesDestination
    ? (selection ? selectedReturn?.href : input.browserHandoffTarget) ?? null : null
  // Only the team landing: any other arrival is routed on this origin first,
  // where the router decides whether it is a team's screen at all.
  const teamDomain = carriesDestination && !handoffTarget && successPath === DEFAULT_RETURN_PATH
    ? input.sharedEntryTeamDomain || null : null
  const activeTeamHandoff = teamDomain !== null
  const handoffInput = handoffTarget
    ? { ...exchangeInput, browserHandoff: { targetUrl: handoffTarget } }
    : activeTeamHandoff ? { ...exchangeInput, activeTeamHandoff: true as const } : exchangeInput
  let payload: SessionPayload | void = undefined
  try {
    if (pending.targetTeam) {
      // Restoration owns the source session proof. Never turn a targeted
      // callback into an ordinary login while that proof is still loading or
      // after it has resolved unauthenticated.
      if (!pending.sourceUserId || await input.waitForSessionReady() !== 'authenticated') {
        return finish({
          claimed: true, messageKey: 'failed', outcome: 'failed', returnPath: failurePath,
        })
      }
      if (readPendingExternalAuth()?.state !== pending.state) {
        return finish({ claimed: true, messageKey: 'failed', outcome: 'failed', returnPath: failurePath })
      }
      payload = await input.recoveryExchange(handoffInput, pending.targetTeam, pending.sourceUserId)
    } else if (pending.addAccount) {
      await input.addAccount(exchangeInput)
    } else {
      payload = await input.login(handoffInput)
    }
  } catch (error) {
    input.onExchangeError?.(error)
    const messageKey = error instanceof AuthSessionApiError && error.code === 'SERVICE_ACCESS_DENIED'
      ? 'serviceAccessDenied'
      : error instanceof AuthSessionApiError && error.code === 'SERVICE_ACCESS_UNAVAILABLE'
        ? 'serviceAccessUnavailable' : 'failed'
    return finish({ claimed: true, messageKey, outcome: 'failed', returnPath: failurePath })
  }

  // The server verified the target and minted its handoff with the session:
  // the browser goes straight there instead of asking for the address and a
  // proof one request at a time (docs/standards/team-hosts.md).
  // A person signing in for the first time, from no particular doorway, is
  // asked what they will use Nessie for before they are taken anywhere
  // (docs/plans/2026-11-17-family-teams/overview.md, decision 7).
  if (payload?.firstSignIn && carriesDestination && !handoffTarget && successPath === DEFAULT_RETURN_PATH) {
    return finish({ claimed: true, outcome: 'completed', returnPath: CHOOSE_USE_PATH })
  }
  const tenantHandoffUrl = handoffTarget
    ? readTenantHandoffUrl(payload, new URL(handoffTarget).origin)
    : teamDomain !== null ? readTeamAddressHandoffUrl(payload, teamDomain) : null
  // Teams in an organisation share an origin. A prepared handoff has to
  // preserve the selected team's path and this pending request as well.
  const destination = tenantHandoffUrl && new URL(tenantHandoffUrl)
  if (selection && destination && (destination.pathname !== selectedReturn?.pathname
    || destination.search !== selectedReturn?.search)) {
    return finish({ claimed: true, outcome: 'completed', returnPath: successPath })
  }
  return finish({
    claimed: true, outcome: 'completed', returnPath: successPath,
    ...(tenantHandoffUrl ? { tenantHandoffUrl } : {}),
  })
}
