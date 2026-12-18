import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import { guestReachOf, selectedTeamIdOf } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { organizationPersonNames } from './organization-person-names.js'

/** Authenticated viewer attribution, reused by REST and MCP response projection. */
export const ticketDisplayViewer = (prisma: PrismaClient, context: AuthorizedActionContext,
  displays: LivePersonDisplayResolver | undefined) => ({
  organizationId: context.tenant.organizationId,
  teamId: selectedTeamIdOf(context.tenant),
  viewerUserId: context.actor.actorType === 'user' ? context.actor.actorId : null,
  personNames: organizationPersonNames(prisma, {
    organizationId: context.tenant.organizationId, teamId: selectedTeamIdOf(context.tenant),
    uoaIdentity: context.actionContext.uoaIdentity,
    ...(guestReachOf(context.tenant) ? { reach: guestReachOf(context.tenant)! } : {}),
  }, displays),
})
