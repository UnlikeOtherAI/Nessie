import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere, isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { connectionFieldSetOf, firstPartySourceOf, type AppConnectOutcome } from '@nessie/mcp-manage'

type ExternalFormWriter = Pick<PrismaClient, 'mcpCatalogEntry' | 'agentAppConnectionRequest'>

/** Called after the canonical Apps connect/reconnect handshake has verified a connection. */
export const recordExternalAppConnectOutcome = async (
  prisma: ExternalFormWriter & Pick<PrismaClient, 'mcpServerInstance'>,
  actor: AuthorizedActionContext,
  outcome: AppConnectOutcome,
): Promise<void> => {
  if (outcome.status !== 'connected') return
  const instance = await prisma.mcpServerInstance.findFirst({ where: {
    id: outcome.connectionId, organizationId: actor.tenant.organizationId,
    scopeType: 'user', scopeId: actor.actor.actorId,
  } })
  if (instance) await recordExternalAppConnectionVerification(prisma, actor, instance)
}

/**
 * An app with connection fields (Odoo's server, a Freshdesk subdomain) may be
 * connected from Apps while its chat card waits. A successful probe there
 * hands the same personal connection back to the ordinary completion sweep,
 * which rechecks authority and policy before resuming the waiting run.
 */
export const recordExternalAppConnectionVerification = async (
  prisma: ExternalFormWriter,
  actor: AuthorizedActionContext,
  instance: { id: string; catalogEntryId: string; scopeType: string; scopeId: string; lifecycleState: string },
): Promise<void> => {
  const teamId = selectedTeamIdOf(actor.tenant)
  if (instance.lifecycleState !== 'active'
    || instance.scopeType !== 'user' || instance.scopeId !== actor.actor.actorId || !isSelectedTeam(teamId)) return
  const catalog = await prisma.mcpCatalogEntry.findFirst({ where: {
    id: instance.catalogEntryId,
    OR: [{ organizationId: null }, { organizationId: actor.tenant.organizationId }],
  }, select: { defaultTransportConfig: true } })
  // Match the dispatcher's server-authored source, never a label or an
  // instance override. Generic catalogue writes cannot author first_party.
  if (!connectionFieldSetOf(firstPartySourceOf(catalog?.defaultTransportConfig)).fields.length) return
  await prisma.agentAppConnectionRequest.updateMany({
    where: {
      organizationId: actor.tenant.organizationId, requestedByUserId: actor.actor.actorId,
      mcpInstanceId: instance.id, selectedCatalogEntryId: instance.catalogEntryId,
      status: 'needs_secret', expiresAt: { gt: new Date() }, continuationRunId: null,
      thread: { channel: { ...channelInTeamWhere(teamId) } },
    },
    data: { status: 'awaiting_grant', failureCode: null },
  })
}
