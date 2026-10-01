import { TeamScopeError, withoutAdmittedTeamScope } from './team-data-scope.js'

export type AuthControlAdmissionKind = 'interactive_session' | 'session_probe' | 'verified_uoa_binding'
  | 'local_install' | 'refresh_family' | 'credential_bearer' | 'job_receipt' | 'local_login'
  | 'deployment_service' | 'worker_boot' | 'sweep_receipt' | 'credential_authority' | 'policy_source'
  | 'remember_source_request'
export type AuthControlAdmission = Readonly<{
  kind: AuthControlAdmissionKind
  principalId?: string | null
  subjectVersion?: string | null
  organizationId?: string | null
  teamId?: string | null
  authorityRef?: string | null
  authorityFence?: string | null
  externalOrganizationId?: string | null
  externalTeamId?: string | null
  uoaSubject?: string | null
  uoaTokenVersion?: string | null
  uoaOrganizationRole?: string | null
  issuerId: string
  evidenceDigest: string
  expiresAt: number
}>
declare const controlAdmission: unique symbol
export type AdmittedAuthControl = AuthControlAdmission & { readonly [controlAdmission]: true }
export interface AuthControlAuthority {
  /** Verify the original issuer/credential/source proof afresh; body tuples are not authority. */
  verify(proof: unknown): Promise<AuthControlAdmission>
}

const admissions = new WeakSet<object>()
const kinds = new Set<AuthControlAdmissionKind>(['interactive_session', 'session_probe', 'verified_uoa_binding',
  'local_install', 'refresh_family', 'credential_bearer', 'job_receipt', 'local_login',
  'deployment_service', 'worker_boot', 'sweep_receipt', 'credential_authority', 'policy_source', 'remember_source_request'])
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const nullableFields = ['principalId', 'subjectVersion', 'organizationId', 'teamId', 'authorityRef', 'authorityFence',
  'externalOrganizationId', 'externalTeamId', 'uoaSubject', 'uoaTokenVersion', 'uoaOrganizationRole'] as const

export const assertAuthControlAdmission = (cap: AdmittedAuthControl): void => {
  if (!cap || !admissions.has(cap) || cap.expiresAt <= Date.now()) throw new TeamScopeError('Fresh control authority is required.')
}

/** The caller installs a trusted verifier, never a parser for caller-supplied claims. */
export const createAuthControlAdmitter = (authority: AuthControlAuthority): {
  admit: (proof: unknown) => Promise<AdmittedAuthControl>
} => ({ admit: async (proof) => {
  const candidate = await withoutAdmittedTeamScope(() => authority.verify(proof))
  if (!kinds.has(candidate.kind) || !Number.isSafeInteger(candidate.expiresAt)
    || candidate.expiresAt <= Date.now() || candidate.expiresAt > Date.now() + 30_000
    || !/^[0-9a-f]{64}$/.test(candidate.evidenceDigest)
    || typeof candidate.issuerId !== 'string' || !candidate.issuerId || candidate.issuerId.length > 200) {
    throw new TeamScopeError('The control authority returned an invalid admission.')
  }
  const clean: Record<string, unknown> = { kind: candidate.kind, issuerId: candidate.issuerId,
    evidenceDigest: candidate.evidenceDigest, expiresAt: candidate.expiresAt }
  for (const field of nullableFields) {
    const value = candidate[field] ?? null
    if (value !== null && (typeof value !== 'string' || !value || value.length > 200)) throw new TeamScopeError()
    clean[field] = value
  }
  for (const field of ['principalId', 'organizationId', 'teamId', 'authorityRef'] as const) {
    if (clean[field] !== null && !uuid.test(String(clean[field]))) throw new TeamScopeError()
  }
  for (const field of ['subjectVersion', 'uoaTokenVersion'] as const) {
    if (clean[field] !== null && !/^\d+$/.test(String(clean[field]))) throw new TeamScopeError()
  }
  if ((candidate.kind !== 'policy_source' && ((clean.organizationId === null) !== (clean.teamId === null)
    || (clean.externalOrganizationId === null) !== (clean.externalTeamId === null)))
    || (clean.uoaSubject === null) !== (clean.uoaTokenVersion === null)) throw new TeamScopeError()
  if (candidate.kind === 'policy_source') {
    if (candidate.issuerId !== 'nessie.org-policy.relay.v1'
      || ['principalId', 'subjectVersion', 'organizationId', 'authorityRef', 'authorityFence']
        .some((field) => clean[field] === null)
      || clean.teamId !== null || clean.externalTeamId !== null
      || !/^[0-9a-f]{64}$/.test(String(clean.authorityFence))
      || (clean.externalOrganizationId === null) !== (clean.uoaSubject === null)
      || !['owner', 'admin'].includes(String(clean.uoaOrganizationRole))) throw new TeamScopeError()
  }
  if (['interactive_session', 'session_probe', 'job_receipt', 'sweep_receipt', 'credential_authority'].includes(candidate.kind)
    && ['principalId', 'subjectVersion', 'organizationId', 'teamId', 'authorityRef', 'authorityFence']
      .some((field) => clean[field] === null)) throw new TeamScopeError()
  if (candidate.kind === 'session_probe' && clean.uoaOrganizationRole !== null) throw new TeamScopeError()
  if (candidate.kind === 'credential_authority' && !['agent_credential', 'voice_credential'].includes(candidate.issuerId)) {
    throw new TeamScopeError()
  }
  if (candidate.kind === 'verified_uoa_binding'
    && ['externalOrganizationId', 'externalTeamId', 'uoaSubject', 'uoaTokenVersion', 'authorityRef', 'authorityFence']
      .some((field) => clean[field] === null)) throw new TeamScopeError()
  if (['local_install', 'local_login', 'credential_bearer'].includes(candidate.kind)
    && nullableFields.some((field) => clean[field] !== null)) throw new TeamScopeError()
  if (candidate.kind === 'deployment_service'
    && (candidate.issuerId !== 'nessie.deployment.service.v1'
      || nullableFields.some((field) => clean[field] !== null))) throw new TeamScopeError()
  if (candidate.kind === 'worker_boot') {
    if (candidate.issuerId !== 'dispatch' || !clean.principalId || !clean.authorityRef
      || !/^\d+$/.test(String(clean.authorityFence))
      || nullableFields.filter((field) => !['principalId', 'authorityRef', 'authorityFence'].includes(field))
        .some((field) => clean[field] !== null)) throw new TeamScopeError()
  }
  if (candidate.kind === 'remember_source_request'
    && (candidate.issuerId !== 'nessie.remember.source-request.v1' || !clean.authorityRef || !clean.authorityFence
      || nullableFields.filter((field) => !['authorityRef', 'authorityFence'].includes(field))
        .some((field) => clean[field] !== null))) throw new TeamScopeError()
  const cap = Object.freeze(clean) as AdmittedAuthControl
  admissions.add(cap)
  return cap
} })
