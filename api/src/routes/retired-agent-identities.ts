import type { ShellReadContext } from './shell-operation.js'
import { ShellReadRefusal } from './shell-operation.js'
import { selectedTeamIdOf } from '@nessie/db'
import { prepareAgentEntitlementScope, agentActivityChannelWhere } from '@nessie/team-admin'
import { isAdminActor } from '@nessie/schemas'
import type { RouteDeps } from './types.js'

export const readRetiredAgentIds = async (prisma: RouteDeps['prisma'], { actor }: ShellReadContext) => {
    const scope = await prepareAgentEntitlementScope(prisma, {
      organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant),
      userId: actor.actor.actorId, sourceActor: actor, includeUnbound: isAdminActor(actor),
    })
    if (!scope) throw new ShellReadRefusal({ status: 403, code: 'FORBIDDEN', message: 'Your team access is not active.' })
    const rows = await prisma.agent.findMany({ where: {
      organizationId: scope.organizationId, teamId: scope.teamId, deletedAt: { not: null },
      OR: [{ ownerUserId: scope.userId }, { visibility: 'team', ...(scope.includeUnbound ? {} : { OR: [
        { messages: { some: { thread: { channel: agentActivityChannelWhere(scope) } } } },
        { conversationThreads: { some: { channel: agentActivityChannelWhere(scope) } } },
      ] }) }],
    }, select: { id: true } })
    return rows.map(row => row.id)
  }
