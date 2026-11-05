import type { PrismaClient } from '@prisma/client'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import type { OutreachTeamScope } from '@nessie/team-admin'

/**
 * Who may change outreach inside the selected team
 * (docs/standards/outreach.md → "Who may do what"). Every member reads.
 * Writing — a batch's setup, its cancel, a template, the team's settings — is
 * for the channel's managers and the organisation's owners and admins, the
 * equal-rights rule. Sending is the core's: it needs a responder or manager
 * grant on the channel, which is also enough to review and to stop a batch.
 */

/** A member who may read outreach but not do this; the route answers `403 FORBIDDEN`. */
export class OutreachForbiddenError extends Error {
  override readonly name = 'OutreachForbiddenError'
  constructor() {
    super('Only the channel\'s managers and organisation owners and admins can change this')
  }
}

const forbidden = () => new OutreachForbiddenError()

const grants = (prisma: PrismaClient, actor: AuthorizedActionContext, scope: OutreachTeamScope,
  roles: Array<'manager' | 'responder'>, endpointId?: string) => prisma.commsEndpointGrant.count({ where: {
  role: { in: roles },
  userId: actor.actor.actorId,
  endpoint: { organizationId: scope.organizationId, teamId: scope.teamId, ...(endpointId ? { id: endpointId } : {}) },
} })

/** A batch on this channel, or (without one) a template or the team's settings. */
export const requireOutreachWriter = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: OutreachTeamScope, endpointId?: string,
): Promise<void> => {
  if (isAdminActor(actor)) return
  if (await grants(prisma, actor, scope, ['manager'], endpointId) > 0) return
  throw forbidden()
}

/** Review and Cancel: a writer, or a person who may send from the batch's channel. */
export const requireOutreachReviewer = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: OutreachTeamScope, endpointId: string,
): Promise<void> => {
  if (isAdminActor(actor)) return
  if (await grants(prisma, actor, scope, ['manager', 'responder'], endpointId) > 0) return
  throw forbidden()
}
