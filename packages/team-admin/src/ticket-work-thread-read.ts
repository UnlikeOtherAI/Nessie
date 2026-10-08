import type { PrismaClient } from '@prisma/client'
import { resolveDisclosureViewer, viewerSatisfiesBasis } from '@nessie/runtime'
import { parsePrivateAgentHomeKey, type UoaSessionIdentity } from '@nessie/schemas'

import { isProjectAccessibleToUser } from './project-structure.js'
import type { TicketWorkThread } from './ticket-work-thread.js'

/** Historical private work keeps its source project basis after work ends or the ticket moves. */
export const canReadPrivateTicketWorkThread = async (
  prisma: PrismaClient,
  input: {
    threadId: string
    organizationId: string
    teamId: string
    userId: string
    uoaIdentity?: UoaSessionIdentity
    work: TicketWorkThread
    task: { organizationId: string; projectId: string | null } | null
  },
): Promise<boolean> => {
  const thread = await prisma.thread.findUnique({
    where: { id: input.threadId },
    select: { channel: { select: { dmKey: true } } },
  })
  const home = parsePrivateAgentHomeKey(thread?.channel.dmKey)
  if (!home) return true
  if (home.organizationId !== input.organizationId || home.ownerUserId !== input.userId) return false
  const task = input.task
  if (!task?.projectId || task.organizationId !== input.organizationId) return false
  const viewer = await resolveDisclosureViewer(prisma, input.organizationId, input.userId, {
    teamId: input.teamId, uoaIdentity: input.uoaIdentity,
  })
  const projectIds = [...new Set([input.work.projectId, task.projectId])]
  if (!viewerSatisfiesBasis([
    { scopeType: 'agent', scopeId: home.agentId },
    ...projectIds.map((scopeId) => ({ scopeType: 'project', scopeId })),
  ], viewer)) return false
  // Disclosure scopes are membership references; also reject deleted or moved-out-of-team projects.
  const projectViewer = { ...input, isOrganizationAdmin: false }
  const readable = await Promise.all(projectIds.map((id) => isProjectAccessibleToUser(prisma, projectViewer, id)))
  return readable.every(Boolean)
}
