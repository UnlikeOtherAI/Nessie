import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { storeCatalogWhere } from './apps/app-store-visibility.js'
import { canAccessInstanceScope, resolveMcpUserAccess } from './mcp-user-access.js'
import { firstPartyProviderOf } from './first-party-providers.js'
import { readFirstPartyTenant } from './first-party-tenant.js'
import { resolveCredentialRef } from './mcp-credentials.js'

/** Current Apps visibility and personal credential custody, shared with books configuration.
 * No credential is opened here. This accepts the same original human carrier under a transaction.
 */
export const firstPartyConnectionMapping = async (db: PrismaClient | Prisma.TransactionClient,
  actor: AuthorizedActionContext, connectionId: string, selectedTeamOnly = false) => {
  const teamId = actor.tenant.teamId
  if (selectedTeamOnly && !teamId) return { state: 'connection_missing' as const }
  const instance = await db.mcpServerInstance.findFirst({ where: {
    id: connectionId, organizationId: actor.tenant.organizationId,
    ...(selectedTeamOnly && teamId ? { scopeType: 'team', scopeId: teamId } : {}),
    catalogEntry: storeCatalogWhere(actor),
  }, include: { catalogEntry: { select: { defaultTransportConfig: true, displayName: true, label: true,
    authMethod: true } } } })
  if (!instance) return { state: 'connection_missing' as const }
  const access = await resolveMcpUserAccess(db, actor.tenant.organizationId, actor.actor.actorId,
    actor.tenant.teamId, undefined, actor)
  if (!canAccessInstanceScope(access, actor.actor.actorId, instance.scopeType, instance.scopeId))
    return { state: 'connection_missing' as const }
  if (firstPartyProviderOf(instance.catalogEntry.defaultTransportConfig) !== 'xero'
    || instance.catalogEntry.authMethod !== 'oauth2') return { state: 'provider_unsupported' as const }
  if (instance.lifecycleState !== 'active') return { state: 'connection_inactive' as const }
  const books = readFirstPartyTenant(instance.transportConfig)
  if (!books) return { state: 'books_missing' as const }
  return { state: 'ready' as const, instance, books }
}

/** The original human owns credential custody. Mapping reads never resolve a credential. */
export const firstPartyConnectionForHuman = async (db: PrismaClient | Prisma.TransactionClient,
  actor: AuthorizedActionContext, connectionId: string) => {
  const map = await firstPartyConnectionMapping(db, actor, connectionId)
  if (map.state !== 'ready') return map
  const { instance } = map
  const credentialRef = await resolveCredentialRef(db, connectionId, { userId: actor.actor.actorId,
    organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
    expectedInstanceScope: { scopeType: instance.scopeType, scopeId: instance.scopeId } })
  if (!credentialRef) return { state: 'credential_missing' as const }
  return { ...map, credentialRef }
}
