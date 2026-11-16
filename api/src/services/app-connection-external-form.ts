import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere, isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { ODOO_CATALOG_ID, type AuthorizedActionContext } from '@nessie/schemas'
import type { AppConnectOutcome } from '@nessie/mcp-manage'

/** Called after the canonical Apps connect/reconnect handshake has verified a connection. */
export const recordExternalAppConnectOutcome = async (
  prisma: Pick<PrismaClient, 'mcpServerInstance' | 'agentAppConnectionRequest'>,
  actor: AuthorizedActionContext,
  outcome: AppConnectOutcome,
): Promise<void> => {
  if (outcome.status !== 'connected') return
  const instance = await prisma.mcpServerInstance.findFirst({ where: {
    id: outcome.connectionId, organizationId: actor.tenant.organizationId,
    catalogEntryId: ODOO_CATALOG_ID, scopeType: 'user', scopeId: actor.actor.actorId,
  } })
  if (instance) await recordExternalAppConnectionVerification(prisma, actor, instance)
}

/**
 * Odoo's secure form needs a destination as well as a key, so its chat card
 * opens Apps. A successful probe there hands the same personal connection
 * back to the ordinary completion sweep, which rechecks authority and grants
 * before resuming the waiting run.
 */
export const recordExternalAppConnectionVerification = async (
  prisma: Pick<PrismaClient, 'agentAppConnectionRequest'>,
  actor: AuthorizedActionContext,
  instance: { id: string; catalogEntryId: string; scopeType: string; scopeId: string; lifecycleState: string },
): Promise<void> => {
  const teamId = selectedTeamIdOf(actor.tenant)
  if (instance.catalogEntryId !== ODOO_CATALOG_ID || instance.lifecycleState !== 'active'
    || instance.scopeType !== 'user' || instance.scopeId !== actor.actor.actorId || !isSelectedTeam(teamId)) return
  await prisma.agentAppConnectionRequest.updateMany({
    where: {
      organizationId: actor.tenant.organizationId, requestedByUserId: actor.actor.actorId,
      mcpInstanceId: instance.id, selectedCatalogEntryId: ODOO_CATALOG_ID,
      status: 'needs_secret', expiresAt: { gt: new Date() }, continuationRunId: null,
      thread: { channel: { ...channelInTeamWhere(teamId) } },
    },
    data: { status: 'awaiting_grant', failureCode: null },
  })
}
