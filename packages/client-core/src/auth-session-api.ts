import {
  ACCOUNT_SLOT_HEADER,
  type MeResponse,
  type SignedInAccount,
} from '@nessie/schemas'
import type { AuthProviderDescriptor, BootstrapModeResponse } from './api-types.js'
import type {
  AccountSlotChoice,
  BootstrapInput,
  LoginInput,
  RecoverTeamSessionInput,
  SessionPayload,
  SwitchContextInput,
  SwitchUoaTeamInput,
} from './auth-session.js'
import { isAdmissionRefusal, type AdmissionRefusalCode } from './request-admission.js'
import { SessionMutationLoss } from './session-mutation-errors.js'

export class AuthSessionApiError extends Error {
  constructor(
    message: string,
    public readonly code: string | undefined,
    public readonly status: number,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message)
    this.name = 'AuthSessionApiError'
  }
}

// These delivered refusals require a new interactive UOA proof. Retrying the
// same cookie cannot supply it; only outages and unknown failures are retryable.
const requiresInteractiveSession = (error: AuthSessionApiError): boolean =>
  error.status === 403 && (error.code === 'UOA_SESSION_REQUIRED' || error.code === 'SSO_TEAM_REAUTH_REQUIRED')

// Result of fetching the current session: either an authenticated user, the
// bootstrap flow, unauthenticated, or a bearer request admission refused
// (request-admission.ts) — which no retry with that bearer will change.
export type SessionSnapshot =
  | { kind: 'authenticated'; me: MeResponse }
  | { kind: 'bootstrap'; bootstrap: BootstrapModeResponse }
  | { kind: 'refused'; code: AdmissionRefusalCode }
  | { kind: 'unauthenticated'; code?: string }

export type AuthSessionApi = {
  bootstrap: (input: BootstrapInput, choice?: AccountSlotChoice) => Promise<SessionPayload>
  devLogin: (choice?: AccountSlotChoice) => Promise<SessionPayload>
  fetchProviders: () => Promise<AuthProviderDescriptor[]>
  fetchSession: (token: string | null) => Promise<SessionSnapshot>
  /**
   * The accounts this browser is signed into, read from its refresh cookies
   * without rotating any. A named slot whose sign-in has ended is forgotten
   * by the same response.
   */
  listAccounts: () => Promise<SignedInAccount[]>
  login: (input: LoginInput, choice?: AccountSlotChoice) => Promise<SessionPayload>
  logout: (token: string | null, choice?: AccountSlotChoice & { requireConfirmation?: boolean }) => Promise<void>
  // Reauthorize an already-authenticated session onto an exact external
  // team. `token` is read at call time and sent as the current Bearer
  // proof beside the PKCE exchange. An HTTP refusal is typed
  // (AuthSessionApiError); a transport failure or unreadable body is opaque
  // (SessionMutationLoss) so the guarded coordinator can decide whether one
  // refresh winner is warranted.
  recoverTeamSession: (
    token: string,
    input: RecoverTeamSessionInput,
  ) => Promise<SessionPayload>
  // Renew the access token from the httpOnly refresh cookie. Returns the new
  // session, or null when there is no valid refresh cookie. A named slot
  // renews that sign-in instead of the current one — the account switch.
  refresh: (choice?: AccountSlotChoice) => Promise<SessionPayload | null>
  refreshWithLocale: (locale: string) => Promise<SessionPayload>
  // Switch the active team (org/project/team); returns the re-scoped session.
  switchContext: (token: string | null, input: SwitchContextInput) => Promise<SessionPayload>
  // Switch a renewable UOA session without leaving Nessie.
  switchUoaTeam: (
    token: string | null,
    input: SwitchUoaTeamInput,
  ) => Promise<SessionPayload>
}

type AuthSessionApiOptions = {
  /**
   * The host's current refresh-cookie slot, read at call time, for a host
   * that keeps several signed-in accounts (docs/deployment-modes-and-auth-spec/
   * multiple-accounts.md). `null` is the original
   * cookie. Omitted, every call is about the original cookie and payloads
   * carry no slot.
   */
  accountSlot?: () => string | null
  /** Display-only shell metadata persisted when a refresh family is issued. */
  sessionClient?: () => string | null
}

const normaliseBaseUrl = (baseUrl: string): string => baseUrl.trim().replace(/\/$/, '')

const parseResponse = async <TData>(response: Response): Promise<TData> => {
  const payload = (await response.json()) as { data: TData }
  return payload.data
}

const parseApiError = async (response: Response): Promise<AuthSessionApiError> => {
  const retryAfter = Number(response.headers.get('retry-after'))
  const retryAfterSeconds = response.status === 429 && Number.isFinite(retryAfter) && retryAfter > 0
    ? retryAfter : undefined
  const text = await response.text()
  if (!text) {
    return new AuthSessionApiError(
      `${response.status} ${response.statusText}`,
      undefined,
      response.status,
      retryAfterSeconds,
    )
  }
  try {
    const payload = JSON.parse(text) as { error?: { code?: string; message?: string } }
    return new AuthSessionApiError(
      payload.error?.message ?? text,
      payload.error?.code,
      response.status,
      retryAfterSeconds,
    )
  } catch {
    return new AuthSessionApiError(text, undefined, response.status, retryAfterSeconds)
  }
}

export const createAuthSessionApi = (
  baseUrl: string,
  options: AuthSessionApiOptions = {},
): AuthSessionApi => {
  const resolvedBaseUrl = normaliseBaseUrl(baseUrl)
  const refreshLimits = new Map<string | null | undefined, {
    until: number; error: AuthSessionApiError
  }>()
  const checkRefreshLimit = (slot: string | null | undefined): void => {
    const limit = refreshLimits.get(slot)
    if (limit && Date.now() < limit.until) throw limit.error
  }
  const parseRefreshError = async (
    response: Response, slot: string | null | undefined,
  ): Promise<AuthSessionApiError> => {
    const error = await parseApiError(response)
    if (error.status === 429) {
      refreshLimits.set(slot, { until: Date.now() + (error.retryAfterSeconds ?? 600) * 1_000, error })
    }
    return error
  }
  const sessionClientHeaders = (): Record<string, string> => {
    const clientType = options.sessionClient?.()
    return clientType ? { 'x-nessie-session-client': clientType } : {}
  }
  // `undefined` means this host manages no slots: the call is about the
  // original cookie and its payload is returned untouched.
  const resolveSlot = (choice?: AccountSlotChoice): string | null | undefined =>
    choice?.accountSlot !== undefined ? choice.accountSlot : options.accountSlot?.()
  const slotHeaders = (slot: string | null | undefined): Record<string, string> =>
    slot ? { [ACCOUNT_SLOT_HEADER]: slot } : {}
  const withSlot = (payload: SessionPayload, slot: string | null | undefined): SessionPayload =>
    slot === undefined ? payload : { ...payload, accountSlot: slot }

  const fetchProviders = async (): Promise<AuthProviderDescriptor[]> => {
    const response = await fetch(`${resolvedBaseUrl}/api/auth/providers`, {
      credentials: 'include',
    })
    if (!response.ok) {
      throw await parseApiError(response)
    }
    return parseResponse<AuthProviderDescriptor[]>(response)
  }

  const fetchSession = async (token: string | null): Promise<SessionSnapshot> => {
    const headers = token ? { authorization: `Bearer ${token}` } : undefined
    const response = await fetch(`${resolvedBaseUrl}/api/auth/me`, {
      headers,
      credentials: 'include',
    })

    if (response.status === 401) {
      const error = await parseApiError(response)
      return { kind: 'unauthenticated', ...(error.code ? { code: error.code } : {}) }
    }

    if (!response.ok) {
      const error = await parseApiError(response)
      if (requiresInteractiveSession(error)) return { kind: 'unauthenticated', code: error.code }
      if (isAdmissionRefusal(response.status, error.code)) return { kind: 'refused', code: error.code }
      throw error
    }

    const payload = (await response.json()) as { data: BootstrapModeResponse | MeResponse }
    if ('bootstrapMode' in payload.data) {
      return { kind: 'bootstrap', bootstrap: payload.data }
    }

    return { kind: 'authenticated', me: payload.data }
  }

  // Bearer-free session creation (login/bootstrap). The response may already
  // have Set-Cookie'd the renewed family even when the body never arrives, so
  // opaque failures — transport errors, unreadable bodies — surface as
  // SessionMutationLoss; the guarded coordinator then lets one refresh winner
  // decide. A delivered HTTP status is a typed AuthSessionApiError and never
  // triggers that refresh.
  const postSession = async (
    path: string,
    body: unknown,
    slot: string | null | undefined,
    token?: string | null,
  ): Promise<SessionPayload> => {
    let response: Response
    try {
      response = await fetch(`${resolvedBaseUrl}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...sessionClientHeaders(),
          ...slotHeaders(slot),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
        // Required so the browser stores the httpOnly refresh cookie returned
        // by a cross-origin login.
        credentials: 'include',
      })
    } catch (error: unknown) {
      throw new SessionMutationLoss('The session response was lost in transit.', error)
    }

    if (!response.ok) {
      throw await parseApiError(response)
    }

    try {
      const payload = withSlot(await parseResponse<SessionPayload>(response), slot)
      refreshLimits.delete(slot)
      return payload
    } catch (error: unknown) {
      throw new SessionMutationLoss('The session response body could not be read.', error)
    }
  }

  // A cookie-bearing call on the current sign-in (team switches), with the
  // bearer beside it as the second proof.
  const postScoped = async (
    path: string,
    token: string | null,
    body: unknown,
  ): Promise<SessionPayload> => {
    const slot = resolveSlot()
    const response = await fetch(`${resolvedBaseUrl}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...sessionClientHeaders(),
        ...slotHeaders(slot),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
      credentials: 'include',
    })
    if (!response.ok) {
      throw await parseApiError(response)
    }
    return withSlot(await parseResponse<SessionPayload>(response), slot)
  }

  return {
    bootstrap: (input, choice) => postSession('/api/auth/bootstrap', input, resolveSlot(choice)),
    devLogin: async (choice) => {
      const slot = resolveSlot(choice)
      const response = await fetch(`${resolvedBaseUrl}/api/auth/dev-login`, {
        headers: { ...sessionClientHeaders(), ...slotHeaders(slot) },
        credentials: 'include',
      })
      if (!response.ok) {
        throw await parseApiError(response)
      }
      return withSlot(await parseResponse<SessionPayload>(response), slot)
    },
    fetchProviders,
    fetchSession,
    listAccounts: async () => {
      const response = await fetch(`${resolvedBaseUrl}/api/auth/accounts`, {
        credentials: 'include',
      })
      if (!response.ok) {
        throw await parseApiError(response)
      }
      return (await parseResponse<{ accounts: SignedInAccount[] }>(response)).accounts
    },
    // Ordinary login stays bearer-free: the caller has no session to prove.
    login: (input, choice) => postSession('/api/auth/session', input, resolveSlot(choice)),
    logout: async (token, choice) => {
      const slot = resolveSlot(choice)
      const response = await fetch(`${resolvedBaseUrl}/api/auth/session`, {
        method: 'DELETE',
        headers: {
          ...slotHeaders(slot),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        // Bind logout to this exact signed session. The original cookie is
        // omitted so a delayed old logout cannot revoke a newly signed-in
        // session. A named slot holds one sign-in for its lifetime, so its
        // cookie is sent — letting the server revoke it without a bearer —
        // and the response that forgets it can be stored.
        credentials: slot ? 'include' : 'omit',
      }).catch((error: unknown) => {
        if (choice?.requireConfirmation) throw error
        return undefined
      })
      if (choice?.requireConfirmation && response && !response.ok) throw await parseApiError(response)
    },
    // Team-switch reauthorization goes to the same session route but is
    // a distinct, authenticated operation: the expectedTeam discriminant
    // is valid only beside the current Bearer proof, and the exchange is
    // fenced by the guarded coordinator's exact-target check.
    recoverTeamSession: async (token, input) => {
      if (typeof token !== 'string' || token.length === 0) {
        throw new Error('Team session recovery requires an authenticated bearer token.')
      }
      return postSession('/api/auth/session', input, resolveSlot(), token)
    },
    refresh: async (choice) => {
      const slot = resolveSlot(choice)
      checkRefreshLimit(slot)
      const response = await fetch(`${resolvedBaseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: { ...sessionClientHeaders(), ...slotHeaders(slot) },
        credentials: 'include',
      })
      if (response.status === 401) {
        return null
      }
      if (!response.ok) {
        const error = await parseRefreshError(response, slot)
        if (requiresInteractiveSession(error)) return null
        throw error
      }
      return withSlot(await parseResponse<SessionPayload>(response), slot)
    },
    refreshWithLocale: async (locale) => {
      const slot = resolveSlot()
      checkRefreshLimit(slot)
      const response = await fetch(`${resolvedBaseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...sessionClientHeaders(),
          ...slotHeaders(slot),
        },
        body: JSON.stringify({ locale }),
        credentials: 'include',
      })
      if (!response.ok) throw await parseRefreshError(response, slot)
      return withSlot(await parseResponse<SessionPayload>(response), slot)
    },
    // Rotate the refresh cookie to the newly scoped session.
    switchContext: (token, input) => postScoped('/api/auth/switch-context', token, input),
    switchUoaTeam: (token, input) => postScoped('/api/auth/uoa/team', token, input),
  }
}
