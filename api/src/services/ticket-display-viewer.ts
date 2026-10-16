import { selectedTeamIdOf } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { teamPersonNames } from './team-person-names.js'

/** Authenticated viewer attribution, reused by REST and MCP response projection. */
export const ticketDisplayViewer = (prisma: PrismaClient, context: AuthorizedActionContext) => ({
  organizationId: context.tenant.organizationId,
  teamId: selectedTeamIdOf(context.tenant),
  viewerUserId: context.actor.actorType === 'user' ? context.actor.actorId : null,
  personNames: teamPersonNames(prisma, {
    organizationId: context.tenant.organizationId,
    teamId: selectedTeamIdOf(context.tenant),
    userId: context.actionContext.effectiveUserId ?? context.actor.actorId,
    uoaIdentity: context.actionContext.uoaIdentity,
  }),
})
