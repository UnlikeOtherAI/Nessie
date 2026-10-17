import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createRequestHelpers } from '../../src/lib/request-helpers.js'
import type { TicketWorkRouteDeps } from '../../src/routes/ticket-work.js'

/** Use the real selected-project and task visibility rules in route fixtures. */
export const ticketWorkRouteDeps = (
  prisma: PrismaClient,
  actorContext: () => AuthorizedActionContext,
): TicketWorkRouteDeps => {
  const readers = createRequestHelpers(prisma)
  return {
    isProjectAccessibleToActor: readers.isProjectAccessibleToActor,
    prisma,
    requireActorContext: actorContext,
    requireUserActor: (context): context is AuthorizedActionContext & {
      actor: AuthorizedActionContext['actor'] & { actorType: 'user' }
    } => context.actor.actorType === 'user',
    taskVisibilityFor: readers.taskVisibilityFor,
  }
}
