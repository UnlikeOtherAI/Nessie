import { AsyncLocalStorage } from 'node:async_hooks'

export type TeamScopeAuthorityKind = 'human_session' | 'agent_credential' | 'voice_credential' | 'job_claim' | 'sweep_claim'
export type TeamScopeAdmission = Readonly<{
  organizationId: string
  teamId: string
  principalKind: 'user' | 'agent' | 'service'
  principalId: string
  subjectVersion: string
  authorityKind: TeamScopeAuthorityKind
  authorityRef: string
  authorityFence: string
  externalOrganizationId: string | null
  externalTeamId: string | null
  expiresAt: number
}>

declare const admittedScope: unique symbol
export type AdmittedTeamScope = TeamScopeAdmission & { readonly [admittedScope]: true }

export interface TeamScopeAuthority {
  /** Verify the original issuer/session/fenced-job proof afresh; never trust a body tuple. */
  verify(proof: unknown): Promise<TeamScopeAdmission>
}

const admitted = new WeakSet<object>()
const sources = new WeakMap<object, { authority: TeamScopeAuthority; proof: unknown }>()
const context = new AsyncLocalStorage<AdmittedTeamScope>()
const pinned = new AsyncLocalStorage<{ active: boolean }>()
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const authorityKinds = new Set(['human_session', 'agent_credential', 'voice_credential', 'job_claim', 'sweep_claim'])

export class TeamScopeError extends Error {
  constructor(message = 'An active admitted team scope is required.') {
    super(message)
    this.name = 'TeamScopeError'
  }
}

export const assertAdmittedTeamScope = (scope: AdmittedTeamScope): void => {
  if (!scope || !admitted.has(scope) || scope.expiresAt <= Date.now()) throw new TeamScopeError()
}

/** Installed by the trusted auth/worker authority, not a request handler's tuple parser. */
export const createTeamScopeAdmitter = (authority: TeamScopeAuthority): {
  admit: (proof: unknown) => Promise<AdmittedTeamScope>
} => ({
  admit: async (proof) => {
    const verified = await authority.verify(proof)
    const now = Date.now()
    if (!uuid.test(verified.organizationId) || !uuid.test(verified.teamId)
      || !verified.principalId || verified.principalId.length > 200
      || !authorityKinds.has(verified.authorityKind) || !uuid.test(verified.authorityRef)
      || !verified.authorityFence || verified.authorityFence.length > 200
      || !/^\d+$/.test(verified.subjectVersion)
      || !['user', 'agent', 'service'].includes(verified.principalKind)
      || !Number.isSafeInteger(verified.expiresAt) || verified.expiresAt <= now
      || verified.expiresAt > now + 30_000
      || ![verified.externalOrganizationId, verified.externalTeamId].every((v) =>
        v === null || (typeof v === 'string' && v.length > 0 && v.length <= 200))
      || (verified.externalOrganizationId === null) !== (verified.externalTeamId === null)) {
      throw new TeamScopeError('The authority did not return a valid bounded team admission.')
    }
    const scope = Object.freeze({ organizationId: verified.organizationId, teamId: verified.teamId,
      principalKind: verified.principalKind, principalId: verified.principalId, subjectVersion: verified.subjectVersion,
      authorityKind: verified.authorityKind, authorityRef: verified.authorityRef,
      authorityFence: verified.authorityFence,
      externalOrganizationId: verified.externalOrganizationId, externalTeamId: verified.externalTeamId,
      expiresAt: verified.expiresAt }) as AdmittedTeamScope
    admitted.add(scope)
    sources.set(scope, { authority, proof })
    return scope
  },
})

export const currentAdmittedTeamScope = (): AdmittedTeamScope | undefined => context.getStore()

export const requireAdmittedTeamScope = (): AdmittedTeamScope => {
  const scope = context.getStore()
  if (!scope) throw new TeamScopeError()
  assertAdmittedTeamScope(scope)
  return scope
}

export const withAdmittedTeamScope = <T>(scope: AdmittedTeamScope, body: () => T): T => {
  assertAdmittedTeamScope(scope)
  const active = context.getStore()
  if (active && active !== scope) throw new TeamScopeError('An active scope cannot be replaced.')
  return context.run(scope, body)
}

/** Timer/dispatcher scheduling starts without an inherited request admission. */
export const withoutAdmittedTeamScope = <T>(body: () => T): T => context.exit(body)

/** Package-internal lifetime marker shared by both pinned driver boundaries. */
export const withPinnedTeamTransaction = async <T>(body: () => Promise<T>): Promise<T> => {
  const marker = { active: true }
  try { return await pinned.run(marker, body) } finally { marker.active = false }
}

/** Recheck the original capability outside ALS and a transaction; only expiry may change. */
export const refreshAdmittedTeamScope = async (original: AdmittedTeamScope): Promise<AdmittedTeamScope> => {
  if (!original || !admitted.has(original) || pinned.getStore()?.active) throw new TeamScopeError()
  const inherited = currentAdmittedTeamScope()
  if (inherited && inherited !== original) throw new TeamScopeError('Renewal cannot replace another admission.')
  const source = sources.get(original)
  if (!source) throw new TeamScopeError('The original trusted authority is unavailable.')
  const renewed = await withoutAdmittedTeamScope(() => createTeamScopeAdmitter(source.authority).admit(source.proof))
  for (const field of Object.keys(original) as Array<keyof TeamScopeAdmission>) {
    if (field !== 'expiresAt' && original[field] !== renewed[field]) {
      throw new TeamScopeError('Renewal changed the original authority, owner, principal or fence.')
    }
  }
  return renewed
}

export const withRefreshedTeamScope = async <T>(
  original: AdmittedTeamScope, body: (scope: AdmittedTeamScope) => Promise<T>,
): Promise<T> => {
  const renewed = await refreshAdmittedTeamScope(original)
  return withoutAdmittedTeamScope(() => withAdmittedTeamScope(renewed, () => body(renewed)))
}
