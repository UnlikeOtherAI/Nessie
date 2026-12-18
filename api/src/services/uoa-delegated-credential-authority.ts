import type { PrismaClient, UoaAssuranceCredential } from '@prisma/client'
import type { UoaGuestStanding } from '@nessie/runtime'
import { isUoaGuestRole, UoaSessionIdentitySchema, type UoaSessionIdentity } from '@nessie/schemas'
import { authorizeUoaRequest, type UoaRequestAuthorization } from './uoa-request-authorization.js'
import { admitsUoaSelectedTeam } from './uoa-selected-team-admission.js'
import { mapUoaMemberRole } from './uoa-roles.js'
import { renewAgentConnectionGrant, type AgentGrantDeps } from './mcp-agent/agent-connection-grant.js'

type Authority =
  | { status: 'allowed'; role: string; teamRoles: Record<string, string>; tokenVersion: number;
    identity?: UoaSessionIdentity; expiresAt?: Date; guest?: UoaGuestStanding }
  | { status: 'denied' | 'unavailable' }
export type DelegatedCredentialAuthorityDb = Pick<PrismaClient,
  'user' | 'organization' | 'organizationMember' | 'team' | 'uoaAssuranceCredential'>

export class DelegatedCredentialAuthorityError extends Error {
  constructor(public readonly code: 'UOA_AUTHORIZATION_UNAVAILABLE' | 'UOA_DELEGATION_REQUIRED') {
    super(code); this.name = 'DelegatedCredentialAuthorityError'
  }
}

type DelegatedInput = {
  userId: string
  organizationId: string
  teamId: string | null
  identity: unknown
  tokenVersion?: number
  connectionOnly?: boolean
}

type DelegatedState = Extract<Authority, { status: 'allowed' }> | { status: 'denied' }
  | { status: 'requires_uoa'; identity: UoaSessionIdentity; proof: UoaAssuranceCredential; tokenVersion: number }

/** Local membership or the exact custody row that still needs live UOA admission. No network or renewal. */
export const readDelegatedCredentialState = async (
  prisma: DelegatedCredentialAuthorityDb, input: DelegatedInput,
): Promise<DelegatedState> => {
  const [user, organization] = await Promise.all([
    prisma.user.findUnique({ where: { id: input.userId }, select: { tokenVersion: true, uoaSub: true } }),
    prisma.organization.findUnique({ where: { id: input.organizationId }, select: { externalOrgId: true } }),
  ])
  if (!user || !organization || (input.tokenVersion !== undefined && input.tokenVersion !== user.tokenVersion)) {
    return { status: 'denied' }
  }
  const parsed = UoaSessionIdentitySchema.safeParse(input.identity)
  if (!organization.externalOrgId) {
    if (input.connectionOnly && !user.uoaSub && !input.identity) {
      return { status: 'allowed', role: '', teamRoles: {}, tokenVersion: user.tokenVersion }
    }
    const membership = await prisma.organizationMember.findUnique({ where: { organizationId_userId: {
      organizationId: input.organizationId, userId: input.userId,
    } }, select: { role: true, deactivatedAt: true } })
    if (user.uoaSub || (input.identity !== undefined && input.identity !== null)
      || !membership || !membership.role || membership.deactivatedAt) return { status: 'denied' }
    return { status: 'allowed', role: membership.role, teamRoles: {}, tokenVersion: user.tokenVersion }
  }
  if (!parsed.success || !parsed.data.assuranceCredentialId || (!input.teamId && !input.connectionOnly)
    || parsed.data.organizationId !== organization.externalOrgId || parsed.data.subject !== user.uoaSub) {
    return { status: 'denied' }
  }
  const identity = parsed.data
  const [proof, team] = await Promise.all([
    prisma.uoaAssuranceCredential.findUnique({ where: { id: identity.assuranceCredentialId } }),
    input.teamId && !input.connectionOnly ? prisma.team.findFirst({
      where: { id: input.teamId, externalOrgId: organization.externalOrgId,
        project: { organizationId: input.organizationId }, systemManaged: false },
      select: { externalTeamId: true },
    }) : null,
  ])
  const standing = proof?.kind === 'agent_grant' && proof.allTeams
  if (!proof || proof.revokedAt || proof.subject !== identity.subject || proof.tokenVersion !== identity.tokenVersion
    || (!standing && (proof.organizationId !== identity.organizationId || proof.teamId !== identity.teamId))
    || (proof.kind !== 'agent_grant' && proof.expiresAt.getTime() <= Date.now())
    || (!input.connectionOnly && team?.externalTeamId !== identity.teamId)) return { status: 'denied' }
  return { status: 'requires_uoa', identity, proof, tokenVersion: user.tokenVersion }
}

/** Issuance and every subsequent call share the same captured-proof admission. */
export const readDelegatedCredentialAuthority = async (
  prisma: DelegatedCredentialAuthorityDb, input: DelegatedInput & {
    readAdditionalGrantIds?: () => Promise<string[]>
    /** Only the connected program's own use touches its grant. */
    grant?: { deps: AgentGrantDeps; touch: boolean }
  }, authorize = authorizeUoaRequest,
): Promise<Authority> => {
  const state = await readDelegatedCredentialState(prisma, input)
  if (state.status !== 'requires_uoa') return state
  const { identity, proof, tokenVersion: actorTokenVersion } = state
  async function admitAlternativeGrant(tokenVersion: number): Promise<Authority> {
    if (!input.connectionOnly || !input.grant || !input.readAdditionalGrantIds) return { status: 'denied' }
    const alternatives = await prisma.uoaAssuranceCredential.findMany({ where: {
      id: { in: await input.readAdditionalGrantIds() }, kind: 'agent_grant', revokedAt: null,
      subject: identity.subject, tokenVersion,
    } })
    let unavailable = false
    for (const alternative of alternatives) {
      const checked = await renewAgentConnectionGrant(prisma, input.grant.deps, alternative, false,
        { connectionOnly: true })
      if (checked.status === 'allowed') return { status: 'allowed', role: '', teamRoles: {},
        tokenVersion: actorTokenVersion, identity, expiresAt: proof.expiresAt }
      if (checked.status === 'unavailable') unavailable = true
    }
    return { status: unavailable ? 'unavailable' : 'denied' }
  }
  if (proof.kind === 'agent_grant') {
    if (!input.grant) return { status: 'denied' }
    const renewed = await renewAgentConnectionGrant(prisma, input.grant.deps, proof, input.grant.touch,
      input.connectionOnly ? { connectionOnly: true } : proof.allTeams ? { target: identity } : undefined)
    if (renewed.status === 'unavailable') {
      const alternative = await admitAlternativeGrant(proof.tokenVersion)
      return alternative.status === 'allowed' ? alternative : renewed
    }
    if (renewed.status !== 'allowed') return { status: renewed.status }
    if (input.connectionOnly) return { status: 'allowed', role: '', teamRoles: {}, tokenVersion: actorTokenVersion,
      identity, expiresAt: renewed.renewal.expiresAt }
    const { teamRoles } = renewed.renewal
    const role = mapUoaMemberRole(renewed.renewal.organizationRole)
    // A grant renewal confirms the role. The roster names the guest's current invitation.
    const authorization: UoaRequestAuthorization | null = isUoaGuestRole(teamRoles[identity.teamId])
      ? await authorize(identity.organizationId, identity)
      : role ? { status: 'allowed' as const, role, teamRoles, externalTeamIds: renewed.renewal.teamIds } : null
    if (authorization?.status === 'unavailable') return { status: 'unavailable' }
    if (!input.teamId || authorization?.status !== 'allowed'
      || !(await admitsUoaSelectedTeam(prisma, { organizationId: input.organizationId,
      teamId: input.teamId, userId: input.userId, externalOrganizationId: identity.organizationId }, authorization))) {
      return { status: 'denied' }
    }
    return { status: 'allowed', role: authorization.role, teamRoles: authorization.teamRoles ?? {},
      tokenVersion: actorTokenVersion, identity, expiresAt: renewed.renewal.expiresAt,
      ...(authorization.guest ? { guest: authorization.guest } : {}) }
  }
  const authorization = input.teamId ? await authorize(identity.organizationId, identity) : undefined
  if (input.teamId && authorization?.status === 'allowed' && await admitsUoaSelectedTeam(prisma, {
    organizationId: input.organizationId, teamId: input.teamId, userId: input.userId,
    externalOrganizationId: identity.organizationId,
  }, authorization)) {
    return { status: 'allowed', role: authorization.role, teamRoles: authorization.teamRoles ?? {},
      tokenVersion: actorTokenVersion, identity, expiresAt: proof.expiresAt,
      ...(authorization.guest ? { guest: authorization.guest } : {}) }
  }

  // A separately approved grant can keep the connection usable within its original device deadline.
  // It confers no role here. Dispatch still admits the exact requested team with its own proof.
  const alternative = await admitAlternativeGrant(proof.tokenVersion)
  if (alternative.status !== 'denied') return alternative
  return { status: authorization?.status === 'unavailable' ? 'unavailable' : 'denied' }
}
