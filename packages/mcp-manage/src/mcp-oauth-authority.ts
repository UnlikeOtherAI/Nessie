import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/db'
import { captureSavedActorAuthority, prepareSavedActorAuthority,
  type HumanAuthorityAdmission, type PreparedSavedActorAuthority } from '@nessie/runtime'
import { resolveMcpUserAccess } from './mcp-user-access.js'
import { canAccessInstanceScope } from './mcp-user-access.js'
import { McpOAuthError, MCP_OAUTH_ERROR_CODES } from './mcp-oauth-errors.js'
import type { OAuthStateRecord } from './mcp-oauth-state.js'

type Db = PrismaClient | Prisma.TransactionClient
const refuse = (unavailable = false): never => {
  if (unavailable) throw Object.assign(new Error('Your team access is temporarily unavailable.'),
    { statusCode: 503, authorityStatus: 'unavailable' })
  throw Object.assign(new McpOAuthError(MCP_OAUTH_ERROR_CODES.STATE_INVALID,
    'Your access to this connection has changed.'), { authorityStatus: 'denied' })
}

export const captureOAuthAuthority = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  instance: { scopeType: string; scopeId: string }):
Promise<Pick<OAuthStateRecord, 'teamId' | 'authorizerOrigin'>> => {
  const teamId = selectedTeamIdOf(actor.tenant)
  if (!teamId || actor.actor.actorType !== 'user') return refuse()
  const captured = await captureSavedActorAuthority(prisma, {
    organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
  }, actor)
  if (captured.decision.status !== 'allowed' || !captured.origin) {
    return refuse(captured.decision.status === 'unavailable' || captured.decision.status === 'expired')
  }
  const access = await resolveMcpUserAccess(prisma, actor.tenant.organizationId, actor.actor.actorId,
    teamId, undefined, actor)
  if (!canAccessInstanceScope(access, actor.actor.actorId, instance.scopeType, instance.scopeId)) return refuse()
  return { teamId, authorizerOrigin: captured.origin as unknown as AuthorizedActionContext }
}

export const prepareOAuthAuthority = async (prisma: PrismaClient, record: OAuthStateRecord,
  admission?: HumanAuthorityAdmission): Promise<PreparedSavedActorAuthority> => {
  if (!record.teamId) return refuse()
  const organization = await prisma.organization.findUnique({ where: { id: record.organizationId },
    select: { externalOrgId: true } })
  if (organization?.externalOrgId && !admission) return refuse(true)
  const prepared = await prepareSavedActorAuthority(prisma, { organizationId: record.organizationId,
    teamId: record.teamId, userId: record.actorId, origin: record.authorizerOrigin },
  admission, undefined, { fresh: true })
  if (prepared.decision.status !== 'allowed') {
    return refuse(prepared.decision.status === 'unavailable' || prepared.decision.status === 'expired')
  }
  return prepared
}

/** Only database custody/current scope is consumed after provider HTTP, under credential locks. */
export const consumeOAuthAuthority = async (db: Db, record: OAuthStateRecord,
  prepared: PreparedSavedActorAuthority, instance: { scopeType: string; scopeId: string }): Promise<void> => {
  const current = await prepared.consume(db, record.authorizerOrigin)
  if (current.status !== 'allowed') return refuse(current.status === 'unavailable' || current.status === 'expired')
  const access = await resolveMcpUserAccess(db as PrismaClient, record.organizationId, record.actorId,
    record.teamId, undefined, prepared.actorContext)
  if (!canAccessInstanceScope(access, record.actorId, instance.scopeType, instance.scopeId)) return refuse()
}
