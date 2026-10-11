import { selectedTeamIdOf } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { organizationPersonNames } from './organization-person-names.js'

/** Authenticated viewer attribution, reused by REST and MCP response projection. */
export const ticketDisplayViewer = (prisma: PrismaClient, context: AuthorizedActionContext) => ({
  organizationId: context.tenant.organizationId,
  teamId: selectedTeamIdOf(context.tenant),
  viewerUserId: context.actor.actorType === 'user' ? context.actor.actorId : null,
  personNames: organizationPersonNames(prisma, {
    organizationId: context.tenant.organizationId, uoaIdentity: context.actionContext.uoaIdentity,
  }),
})
