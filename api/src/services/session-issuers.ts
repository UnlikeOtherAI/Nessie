import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { freshTeamAuthority, TeamAdmissionError } from '@nessie/runtime'

import { issueSessionToken, type SessionTokenClaims } from '../auth/session.js'
import { LOCAL_AUTH_PROVIDER_ID } from './auth.js'
import { readOriginalSessionProtocol } from './original-session-protocol.js'

/** JWT issuance consumes an already-created, freshly admitted scoped SID. */
export const createSessionIssuers = (input: {
  authSecret: string
  defaultProviderType: SessionTokenClaims['providerType']
  prisma: PrismaClient
  tokenTtlSeconds: number
}) => {
  const buildSessionForUser = async (session: {
    organizationId: string
    projectId: string
    providerId: string
    providerType: SessionTokenClaims['providerType']
    roles: string[]
    sessionId?: string
    teamId: string
    uoaIdentity?: UoaSessionIdentity
    userAgent?: string | null
    userId: string
  }) => {
    const authority = await freshTeamAuthority()
    const scope = authority.scope
    if (scope.authorityKind !== 'human_session' || scope.principalKind !== 'user'
      || scope.principalId !== session.userId || scope.organizationId !== session.organizationId
      || scope.teamId !== session.teamId || (session.sessionId && scope.authorityRef !== session.sessionId)
      || (session.providerType === 'uoa') !== Boolean(authority.uoaIdentity)
      || (session.uoaIdentity && (!authority.uoaIdentity
        || session.uoaIdentity.subject !== authority.uoaIdentity.subject
        || session.uoaIdentity.organizationId !== authority.uoaIdentity.organizationId
        || session.uoaIdentity.teamId !== authority.uoaIdentity.teamId
        || session.uoaIdentity.tokenVersion !== authority.uoaIdentity.tokenVersion))) {
      throw new TeamAdmissionError('AUTHORITY_REVOKED', 'The original scoped session is required.')
    }
    const project = await input.prisma.project.findFirst({
      where: { id: session.projectId, organizationId: scope.organizationId, teamId: scope.teamId, deletedAt: null },
      select: { id: true },
    })
    const tokenVersion = Number(scope.subjectVersion)
    if (!project || !Number.isSafeInteger(tokenVersion) || tokenVersion < 0) {
      throw new TeamAdmissionError('AUTHORITY_REVOKED', 'The original scoped session is unavailable.')
    }
    const protocol = await readOriginalSessionProtocol()
    if (protocol.providerId !== session.providerId || protocol.providerType !== session.providerType) {
      throw new TeamAdmissionError('AUTHORITY_REVOKED', 'The original session protocol is required.')
    }
    const final = await freshTeamAuthority()
    return issueSessionToken({
      sub: scope.principalId, org: scope.organizationId, team: scope.teamId, proj: project.id,
      sg: scope.authorityFence, tv: tokenVersion, pv: protocol.pushRegistrationVersion,
      roles: final.organizationRole ? [final.organizationRole] : [],
      providerId: protocol.providerId, providerType: protocol.providerType,
      ...(final.uoaIdentity ? { uoaIdentity: final.uoaIdentity } : {}),
    }, input.authSecret, input.tokenTtlSeconds, scope.authorityRef)
  }

  const buildLocalSession = async (
    userId: string,
    roles: string[],
    provider?: { providerId: string; providerType: SessionTokenClaims['providerType'] },
    options?: { sessionId?: string; uoaIdentity?: UoaSessionIdentity; userAgent?: string | null },
  ) => {
    const { scope } = await freshTeamAuthority()
    const root = await input.prisma.project.findFirst({
      where: { organizationId: scope.organizationId, teamId: scope.teamId, channelRoot: true, deletedAt: null },
      select: { id: true },
    })
    if (!root) throw new TeamAdmissionError('AUTHORITY_REVOKED', 'The scoped session root is unavailable.')
    return buildSessionForUser({
      userId, roles, organizationId: scope.organizationId, teamId: scope.teamId, projectId: root.id,
      providerId: provider?.providerId ?? LOCAL_AUTH_PROVIDER_ID,
      providerType: provider?.providerType ?? input.defaultProviderType,
      ...options,
    })
  }
  return { buildLocalSession, buildSessionForUser }
}
