import { Prisma } from '@prisma/client'

import { buildAccessibleChannelWhere } from './agent-record.js'

/** All agent presentations disclose activity only from the original person's visible rooms. */
export const agentActivityInclude = async (scope: { organizationId: string; userId: string }) => {
  const channel = await buildAccessibleChannelWhere(scope)
  return {
    bindings: {
      where: { channel },
      orderBy: { createdAt: 'asc' },
      select: { channelId: true },
    },
    messages: {
      where: { thread: { channel } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
      take: 1,
    },
    runs: {
      where: { thread: { channel } },
      include: {
        toolCalls: {
          orderBy: { startedAt: 'desc' },
          select: { endedAt: true, startedAt: true, toolName: true },
          take: 1,
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 1,
    },
  } satisfies Prisma.AgentInclude
}
