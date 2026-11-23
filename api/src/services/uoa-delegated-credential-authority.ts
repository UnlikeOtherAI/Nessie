import type { PrismaClient } from '@prisma/client'
import { UoaSessionIdentitySchema, type UoaSessionIdentity } from '@nessie/schemas'
import { authorizeUoaRequest } from './uoa-request-authorization.js'
import { admitsUoaSelectedTeam } from './uoa-selected-team-admission.js'
import { mapUoaMemberRole } from './uoa-roles.js'
import { renewAgentConnectionGrant, type AgentGrantDeps } from './mcp-agent/agent-connection-grant.js'

type Authority =
  | { status: 'allowed'; role: string; teamRoles: Record<string, string>; tokenVersion: number;
    identity?: UoaSessionIdentity; expiresAt?: Date }
  | { status: 'denied' | 'unavailable' }
export type DelegatedCredentialAuthorityDb = Pick<PrismaClient,
  'user' | 'organization' | 'organizationMember' | 'team' | 'uoaAssuranceCredential'>

export class DelegatedCredentialAuthorityError extends Error {
  constructor(public readonly code: 'UOA_AUTHORIZATION_UNAVAILABLE' | 'UOA_DELEGATION_REQUIRED') {
    super(code); this.name = 'DelegatedCredentialAuthorityError'
  }
}

/** Issuance and every subsequent call share the same captured-proof admission. */
export const readDelegatedCredentialAuthority = async (
  prisma: DelegatedCredentialAuthorityDb, input: { userId: string; organizationId: string; teamId: string | null;
    identity: unknown; tokenVersion?: number;
    /** A connected program's grant: renewed with UOA, `touch` only for the program's own use. */
    grant?: { deps: AgentGrantDeps; touch: boolean } }, authorize = authorizeUoaRequest,
): Promise<Authority> => {
  const [user, organization] = await Promise.all([
    prisma.user.findUnique({ where: { id: input.userId }, select: { tokenVersion: true, uoaSub: true } }),
    prisma.organization.findUnique({ where: { id: input.organizationId }, select: { externalOrgId: true } }),
  ])
  if (!user || !organization || (input.tokenVersion !== undefined && input.tokenVersion !== user.tokenVersion)) {
    return { status: 'denied' }
  }
  const parsed = UoaSessionIdentitySchema.safeParse(input.identity)
  if (!organization.externalOrgId) {
    const membership = await prisma.organizationMember.findUnique({ where: { organizationId_userId: {
      organizationId: input.organizationId, userId: input.userId,
    } }, select: { role: true, deactivatedAt: true } })
    if (user.uoaSub || (input.identity !== undefined && input.identity !== null)
      || !membership || !membership.role || membership.deactivatedAt) return { status: 'denied' }
    return { status: 'allowed', role: membership.role, teamRoles: {}, tokenVersion: user.tokenVersion }
  }
  if (!parsed.success || !parsed.data.assuranceCredentialId || !input.teamId
    || parsed.data.organizationId !== organization.externalOrgId || parsed.data.subject !== user.uoaSub) {
    return { status: 'denied' }
  }
  const identity = parsed.data
  const [proof, team] = await Promise.all([
    prisma.uoaAssuranceCredential.findUnique({ where: { id: identity.assuranceCredentialId } }),
    prisma.team.findFirst({ where: { id: input.teamId, externalOrgId: organization.externalOrgId,
      project: { organizationId: input.organizationId }, systemManaged: false }, select: { externalTeamId: true } }),
  ])
  if (proof?.kind === 'agent_grant') {
    if (!input.grant || proof.revokedAt || proof.subject !== identity.subject
      || proof.organizationId !== identity.organizationId || proof.teamId !== identity.teamId
      || proof.tokenVersion !== identity.tokenVersion || team?.externalTeamId !== identity.teamId) {
      return { status: 'denied' }
    }
    const renewed = await renewAgentConnectionGrant(prisma, input.grant.deps, proof, input.grant.touch)
    if (renewed.status !== 'allowed') return { status: renewed.status }
    const role = mapUoaMemberRole(renewed.renewal.organizationRole)
    const authorization = role ? { status: 'allowed' as const, role, teamRoles: renewed.renewal.teamRoles,
      externalTeamIds: renewed.renewal.teamIds } : null
    if (!authorization || !(await admitsUoaSelectedTeam(prisma, { organizationId: input.organizationId,
      teamId: input.teamId, externalOrganizationId: organization.externalOrgId }, authorization))) {
      return { status: 'denied' }
    }
    return { status: 'allowed', role: authorization.role, teamRoles: authorization.teamRoles,
      tokenVersion: user.tokenVersion, identity, expiresAt: renewed.renewal.expiresAt }
  }
  if (!proof || proof.revokedAt || proof.expiresAt.getTime() <= Date.now()
    || proof.subject !== identity.subject || proof.organizationId !== identity.organizationId
    || proof.teamId !== identity.teamId || proof.tokenVersion !== identity.tokenVersion
    || team?.externalTeamId !== identity.teamId) return { status: 'denied' }
  const authorization = await authorize(organization.externalOrgId, identity)
  if (authorization.status !== 'allowed') {
    return { status: authorization.status === 'unavailable' ? 'unavailable' : 'denied' }
  }
  if (!(await admitsUoaSelectedTeam(prisma, { organizationId: input.organizationId,
    teamId: input.teamId, externalOrganizationId: organization.externalOrgId }, authorization))) {
    return { status: 'denied' }
  }
  return { status: 'allowed', role: authorization.role, teamRoles: authorization.teamRoles ?? {},
    tokenVersion: user.tokenVersion, identity, expiresAt: proof.expiresAt }
}
