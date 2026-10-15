import type { Prisma } from '@prisma/client'
import { buildAccessibleChannelWhere } from './agent-record.js'

/** Explicit customer-question destinations: a bound project channel the manager can read. */
export const listCommsQuestionChannels = (
  client: Prisma.TransactionClient,
  input: { organizationId: string; teamId: string; agentId: string; userId: string },
) => client.channel.findMany({
  where: { AND: [buildAccessibleChannelWhere(input), {
    organizationId: input.organizationId, teamId: input.teamId,
    type: 'standard', systemChannelType: null, dashboardId: null,
    archivedAt: null, deletedAt: null,
    project: { channelRoot: false, deletedAt: null, teamId: input.teamId },
    agentBindings: { some: { agentId: input.agentId, principalUserId: null } },
  }] },
  select: { id: true, label: true, project: { select: { name: true } } },
  orderBy: [{ label: 'asc' }, { id: 'asc' }],
}).then(rows => rows.flatMap(row => row.project ? [{ id: row.id, label: row.label, project: row.project.name }] : []))
