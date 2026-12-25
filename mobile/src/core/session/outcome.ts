import type { SessionOutcome, SignedInAccount, SignedInSession } from '../contract'

/**
 * Reads what `NessieSession` answers. Outcomes cross the bridge as JSON text,
 * so their shape is checked here once; nothing past this file sees raw text.
 * An answer that cannot be read is an error and never a sign-out: a credential
 * must not be dropped because a build disagrees with itself.
 */
export class SessionOutcomeError extends Error {
  constructor(reason: string) {
    // The text may hold a bearer, so only the reason is ever reported.
    super(`NessieSession answered something this app cannot read: ${reason}`)
    this.name = 'SessionOutcomeError'
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseJson = (json: string): unknown => {
  try { return JSON.parse(json) as unknown } catch { throw new SessionOutcomeError('not JSON') }
}

const optionalText = (value: unknown): string | undefined =>
  typeof value === 'string' && value ? value : undefined

const readSession = (value: unknown): SignedInSession => {
  if (!isRecord(value)) throw new SessionOutcomeError('no session')
  const { slot, token, me, generation, firstSignIn } = value
  if (slot !== null && typeof slot !== 'string') throw new SessionOutcomeError('slot')
  if (typeof token !== 'string' || !token) throw new SessionOutcomeError('token')
  if (typeof generation !== 'string' || !generation) throw new SessionOutcomeError('generation')
  if (!isRecord(me) || !isRecord(me.user) || !isRecord(me.context)
    || typeof me.user.id !== 'string' || typeof me.context.teamId !== 'string'
    || typeof me.context.organizationId !== 'string') throw new SessionOutcomeError('me')
  return {
    slot, token, generation,
    // Native parsed this answer from `GET /api/auth/me`; the ids above are what the core relies on.
    me: me as unknown as SignedInSession['me'],
    ...(firstSignIn === true ? { firstSignIn } : {}),
  }
}

const REAUTHORISE = ['SSO_TEAM_REAUTH_REQUIRED', 'UOA_SESSION_REQUIRED', 'INTERACTION_REQUIRED'] as const

export const parseSessionOutcome = (json: string): SessionOutcome => {
  const value = parseJson(json)
  if (!isRecord(value)) throw new SessionOutcomeError('not an object')
  switch (value.kind) {
    case 'signed-in': return { kind: 'signed-in', session: readSession(value.session) }
    case 'signed-out': {
      const code = optionalText(value.code)
      return code ? { kind: 'signed-out', code } : { kind: 'signed-out' }
    }
    case 'reauthorise': {
      const code = REAUTHORISE.find(known => known === value.code)
      if (!code) throw new SessionOutcomeError('reauthorise code')
      const organizationId = optionalText(value.organizationId)
      const teamId = optionalText(value.teamId)
      return { kind: 'reauthorise', code,
        ...(organizationId ? { organizationId } : {}), ...(teamId ? { teamId } : {}) }
    }
    case 'refused': {
      const code = optionalText(value.code)
      if (!code) throw new SessionOutcomeError('refused code')
      return { kind: 'refused', code }
    }
    case 'unavailable': {
      const status = typeof value.status === 'number' ? value.status : null
      const retry = value.retryAfterSeconds
      return { kind: 'unavailable', status,
        ...(typeof retry === 'number' && Number.isFinite(retry) && retry >= 0 ? { retryAfterSeconds: retry } : {}) }
    }
    default: throw new SessionOutcomeError('kind')
  }
}

export const parseSignedInAccounts = (json: string): SignedInAccount[] => {
  const value = parseJson(json)
  if (!Array.isArray(value) || !value.every(account => isRecord(account) && isRecord(account.user)
    && typeof account.user.id === 'string')) throw new SessionOutcomeError('accounts')
  return value as SignedInAccount[]
}
