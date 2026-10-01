import {
  createTeamScopeAdmitter,
  createAuthControlAdmitter,
  TeamScopeError,
  type AdmittedAuthControl,
  type AdmittedTeamScope,
  type TeamScopeAdmission,
  type TeamScopeAuthorityKind,
} from '@nessie/db'
import { z } from 'zod'

import {
  loadUoaDelegatedIdentitySettings,
  type UoaDelegatedIdentitySettings,
  type UoaSubjectAssertionIdentity,
} from './uoa-delegated-identity.js'
import { readUoaOrgMe } from './uoa-org-me.js'
import {
  UoaOrgRequestRejectedError,
  UoaOrgRequestUnavailableError,
  type UoaOrgRequestDeps,
} from './uoa-org-request.js'

const boundedText = z.string().min(1).max(200)
const decimal = z.string().regex(/^\d+$/)
const uoaRole = z.enum(['owner', 'admin', 'member', 'lead']).transform((role) => role === 'lead' ? 'admin' : role)

/** A fixed AUTH/dispatch broker result; never parsed from a request body. */
export const TeamAuthorityRecordSchema = z.object({
  organizationId: z.string().uuid(),
  teamId: z.string().uuid(),
  principalKind: z.enum(['user', 'agent', 'service']),
  principalId: boundedText,
  subjectVersion: decimal,
  authorityKind: z.enum(['human_session', 'agent_credential', 'voice_credential', 'job_claim', 'sweep_claim']),
  authorityRef: z.string().uuid(),
  authorityFence: boundedText,
  evidenceDigest: z.string().regex(/^[0-9a-f]{64}$/),
  externalOrganizationId: boundedText.nullable(),
  externalTeamId: boundedText.nullable(),
  uoaSubject: boundedText.nullable(),
  uoaTokenVersion: z.number().int().nonnegative().nullable(),
  localOrganizationRole: boundedText.nullable(),
  localTeamRole: boundedText.nullable(),
  sourceMode: z.enum(['interactive', 'configured', 'mechanical']),
  expiresAt: z.number().int().positive(),
}).strict()

export type TeamAuthorityRecord = z.infer<typeof TeamAuthorityRecordSchema>

export class TeamAdmissionError extends TeamScopeError {
  constructor(public readonly code: 'AUTHORITY_REVOKED' | 'AUTHORITY_UNAVAILABLE', message: string) {
    super(message)
    this.name = 'TeamAdmissionError'
  }
}

export type TeamAdmission = Readonly<{
  scope: AdmittedTeamScope
  control: AdmittedAuthControl
  organizationRole: string | null
  teamRole: string | null
  uoaIdentity: UoaSubjectAssertionIdentity | null
  /** Re-verifies the same original opaque proof; it cannot adopt another selection. */
  refresh: () => Promise<TeamAdmission>
}>

const admissions = new WeakSet<object>()
const originalUoaMembershipChecks = new WeakMap<TeamAdmission, () => Promise<void>>()
export const assertTeamAdmission = (value: TeamAdmission): void => {
  if (!value || !admissions.has(value)) throw new TeamScopeError('An original verified team admission is required.')
}

/** Rechecks only the captured UOA membership; the occupied transaction verifies the original native source. */
export const recheckOriginalUoaMembership = async (admission: TeamAdmission): Promise<void> => {
  assertTeamAdmission(admission)
  const check = originalUoaMembershipChecks.get(admission)
  if (!check) throw new TeamScopeError('The original UnlikeOtherAI membership is required.')
  await check()
}

export type TeamAdmissionDependencies<TProof> = UoaOrgRequestDeps & {
  /**
   * Resolves an issuer-verified token or an opaque current claim using a fixed
   * broker. It must not resolve an arbitrary principal/team tuple or fall back
   * to ProductAccountLink, local UOA member mirrors, or ambient selection.
   */
  resolveAuthority: (proof: TProof) => Promise<unknown>
  /** Commit the fresh signed live result to the exact fenced claim, when required. */
  confirmLiveAuthority?: (
    proof: TProof,
    authority: TeamAuthorityRecord,
    identity: UoaSubjectAssertionIdentity | null,
    organizationRole: string | null,
    expiresAt: number,
    control: AdmittedAuthControl,
  ) => Promise<boolean>
  settings?: UoaDelegatedIdentitySettings | null
  uoaConfigured?: boolean
  now?: () => number
}

type LiveRole = { organizationRole: string; teamRole: string | null }

function denied(): never {
  throw new TeamAdmissionError('AUTHORITY_REVOKED', 'The original team authority is no longer active.')
}

const sameAuthority = (a: TeamAuthorityRecord, b: TeamAuthorityRecord): boolean =>
  a.organizationId === b.organizationId && a.teamId === b.teamId
  && a.principalKind === b.principalKind && a.principalId === b.principalId
  && a.subjectVersion === b.subjectVersion && a.authorityKind === b.authorityKind
  && a.authorityRef === b.authorityRef && a.authorityFence === b.authorityFence
  && a.evidenceDigest === b.evidenceDigest
  && a.externalOrganizationId === b.externalOrganizationId && a.externalTeamId === b.externalTeamId
  && a.uoaSubject === b.uoaSubject && a.uoaTokenVersion === b.uoaTokenVersion && a.sourceMode === b.sourceMode

const identityOf = (authority: TeamAuthorityRecord): UoaSubjectAssertionIdentity | null => {
  if (authority.sourceMode === 'mechanical') {
    if (authority.principalKind !== 'service' || authority.uoaSubject !== null
      || authority.uoaTokenVersion !== null
      || (authority.externalOrganizationId === null) !== (authority.externalTeamId === null)) denied()
    return null
  }
  if (authority.externalOrganizationId === null) {
    if (authority.externalTeamId !== null || authority.uoaSubject !== null
      || authority.uoaTokenVersion !== null) denied()
    return null
  }
  if (!authority.externalTeamId || !authority.uoaSubject || authority.uoaTokenVersion === null) denied()
  return {
    organizationId: authority.externalOrganizationId,
    subject: authority.uoaSubject,
    teamId: authority.externalTeamId,
    tokenVersion: authority.uoaTokenVersion,
  }
}

/** One live UOA decision for the original exact team. No positive authority cache. */
const liveRoles = async <TProof>(
  identity: UoaSubjectAssertionIdentity,
  deps: TeamAdmissionDependencies<TProof>,
): Promise<LiveRole> => {
  const settings = deps.settings === undefined ? loadUoaDelegatedIdentitySettings() : deps.settings
  if (!settings) denied()
  let payload: unknown
  try {
    payload = await readUoaOrgMe(settings, identity, {
      fetchImpl: deps.fetchImpl,
      resolveHost: deps.resolveHost,
    })
  } catch (error) {
    if (error instanceof UoaOrgRequestUnavailableError) {
      throw new TeamAdmissionError('AUTHORITY_UNAVAILABLE', 'UnlikeOtherAI could not verify current team access.')
    }
    if (error instanceof UoaOrgRequestRejectedError) denied()
    throw error
  }
  const parsed = z.object({
    org: z.object({
      org_id: boundedText,
      org_role: uoaRole,
      teams: z.array(boundedText),
      team_roles: z.record(boundedText).optional(),
    }).passthrough(),
  }).passthrough().safeParse(payload)
  if (!parsed.success || parsed.data.org.org_id !== identity.organizationId
    || !parsed.data.org.teams.includes(identity.teamId)) denied()
  const selectedRole = parsed.data.org.team_roles?.[identity.teamId]
  const teamRole = selectedRole === undefined ? null : uoaRole.safeParse(selectedRole)
  if (teamRole && !teamRole.success) denied()
  return {
    organizationRole: parsed.data.org.org_role,
    teamRole: teamRole?.success ? teamRole.data : null,
  }
}

type AdmissionDetails = Omit<TeamAdmission, 'scope' | 'refresh'>
type ProofEnvelope<TProof> = { proof: TProof; accept: (value: AdmissionDetails) => void }

const createOriginalTeamAdmitter = <TProof>(
  expectedKind: TeamScopeAuthorityKind,
  deps: TeamAdmissionDependencies<TProof>,
) => {
  const now = deps.now ?? Date.now
  const resolve = async (proof: TProof): Promise<TeamAuthorityRecord> => {
    const parsed = TeamAuthorityRecordSchema.safeParse(await deps.resolveAuthority(proof))
    if (!parsed.success || parsed.data.authorityKind !== expectedKind || parsed.data.expiresAt <= now()) denied()
    if (parsed.data.principalKind === 'user' && !z.string().uuid().safeParse(parsed.data.principalId).success) denied()
    if (parsed.data.sourceMode === 'mechanical' && parsed.data.principalKind !== 'service') denied()
    return parsed.data
  }
  const scopes = createTeamScopeAdmitter({
    async verify(opaque: unknown): Promise<TeamScopeAdmission> {
      const envelope = opaque as ProofEnvelope<TProof>
      const original = await resolve(envelope.proof)
      const identity = identityOf(original)
      const role = identity ? await liveRoles(identity, deps) : null
      const configured = deps.uoaConfigured ?? Boolean(process.env.UOA_DOMAIN || process.env.UOA_CONFIG_URL)
      if (!identity && configured && original.sourceMode !== 'mechanical') denied()
      if (!identity && original.sourceMode !== 'mechanical' && !original.localOrganizationRole) denied()
      // Revocation, source revision and lease can change during the network
      // request. Resolve the same opaque proof again before signing any scope.
      const current = await resolve(envelope.proof)
      if (!sameAuthority(original, current)) denied()
      const expiresAt = Math.min(now() + 30_000, original.expiresAt, current.expiresAt)
      if (expiresAt <= now()) denied()
      const organizationRole = role?.organizationRole ?? current.localOrganizationRole
      // This private trusted adapter consumes only the just-verified broker
      // record and live UOA result. Neither a request tuple nor a role boolean
      // can enter the fixed-control signing boundary.
      const controls = createAuthControlAdmitter({ verify: async () => ({
        kind: current.authorityKind === 'human_session' ? 'interactive_session'
          : current.authorityKind === 'job_claim' ? 'job_receipt'
            : current.authorityKind === 'sweep_claim' ? 'sweep_receipt' : 'credential_authority',
        principalId: current.principalId, subjectVersion: current.subjectVersion,
        organizationId: current.organizationId, teamId: current.teamId,
        authorityRef: current.authorityRef, authorityFence: current.authorityFence,
        externalOrganizationId: current.externalOrganizationId, externalTeamId: current.externalTeamId,
        uoaSubject: current.uoaSubject, uoaTokenVersion: current.uoaTokenVersion?.toString() ?? null,
        uoaOrganizationRole: organizationRole,
        issuerId: current.authorityKind === 'human_session' ? 'nessie.session.v1'
          : ['job_claim', 'sweep_claim'].includes(current.authorityKind) ? 'dispatch' : current.authorityKind,
        evidenceDigest: current.evidenceDigest, expiresAt,
      }) })
      const control = await controls.admit(envelope)
      if (deps.confirmLiveAuthority
        && !await deps.confirmLiveAuthority(
          envelope.proof, current, identity, organizationRole, expiresAt, control,
        )) denied()
      envelope.accept({
        control, organizationRole, teamRole: role?.teamRole ?? current.localTeamRole, uoaIdentity: identity,
      })
      return {
        organizationId: current.organizationId, teamId: current.teamId,
        principalKind: current.principalKind, principalId: current.principalId,
        subjectVersion: current.subjectVersion, authorityKind: current.authorityKind,
        authorityRef: current.authorityRef, authorityFence: current.authorityFence,
        externalOrganizationId: current.externalOrganizationId, externalTeamId: current.externalTeamId,
        expiresAt,
      }
    },
  })
  const authorize = async (proof: TProof): Promise<TeamAdmission> => {
    let details: AdmissionDetails | undefined
    const envelope: ProofEnvelope<TProof> = { proof, accept: (value) => { details = value } }
    const scope = await scopes.admit(envelope)
    if (!details) denied()
    const admission = Object.freeze({ scope, ...details, refresh: () => authorize(proof) })
    admissions.add(admission)
    const captured = details
    if (captured.uoaIdentity) {
      const identity = Object.freeze({ ...captured.uoaIdentity })
      originalUoaMembershipChecks.set(admission, async () => {
        const role = await liveRoles(identity, deps)
        if (role.organizationRole !== captured.organizationRole || role.teamRole !== captured.teamRole) denied()
      })
    }
    return admission
  }
  return Object.freeze({ authorize, admit: async (proof: TProof) => (await authorize(proof)).scope })
}

/** Interactive selection generation remains fixed for requests and subscriptions. */
export const createTeamSessionAdmitter = <TProof>(deps: TeamAdmissionDependencies<TProof>) =>
  createOriginalTeamAdmitter('human_session', deps)

/** An alternate bearer keeps its issuing team and never adopts the current browser team. */
export const createTeamCredentialAdmitter = <TProof>(
  kind: 'agent_credential' | 'voice_credential',
  deps: TeamAdmissionDependencies<TProof>,
) => createOriginalTeamAdmitter(kind, deps)

/** Configured work retains its original source grant across interactive team changes. */
export const createTeamJobAdmitter = <TProof>(deps: TeamAdmissionDependencies<TProof>) => {
  if (!deps.confirmLiveAuthority) throw new TeamScopeError('A current fenced job admission commit is required.')
  return createOriginalTeamAdmitter('job_claim', deps)
}

/** A sweep uses its exact fixed target lease, never a fabricated human session. */
export const createTeamSweepAdmitter = <TProof>(deps: TeamAdmissionDependencies<TProof>) => {
  if (!deps.confirmLiveAuthority) throw new TeamScopeError('A current fenced sweep admission commit is required.')
  return createOriginalTeamAdmitter('sweep_claim', deps)
}
