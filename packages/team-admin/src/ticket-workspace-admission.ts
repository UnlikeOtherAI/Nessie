import type { Prisma, PrismaClient } from '@prisma/client'

import { listAccessibleProjectIds, type ProjectViewer } from './project-structure.js'

/**
 * Which ticket workspaces a person may see in a list, a record read or a title
 * search: the admission opening the work thread uses
 * (`canReadPrivateTicketWorkThread`), asked of every room and before paging.
 * The work's project and the ticket's current project must both be projects
 * the person is a member of now, in the selected team — by membership, so an
 * organisation admin's wider project reach does not open another person's
 * ticket work (`isOrganizationAdmin: false`).
 *
 * A thread holding several work records (the ticket moved and work began again
 * in its new project) needs every record's project readable, not only the
 * newest the thread gate reads: a list never shows what opening would refuse.
 *
 * `projectId`, when given, narrows to that project's work; one the reader may
 * not open lists nothing.
 */
export const ticketWorkspaceAdmissionWhere = async (
  prisma: Pick<PrismaClient, 'project'>,
  input: { viewer: ProjectViewer; agentId?: string; projectId?: string },
): Promise<Prisma.ThreadWhereInput> => {
  const readable = await listAccessibleProjectIds(prisma, { ...input.viewer, isOrganizationAdmin: false })
  const projectIds = input.projectId === undefined
    ? readable
    : readable.filter((id) => id === input.projectId)
  if (projectIds.length === 0) return { id: { in: [] } }
  return {
    workKind: 'ticket',
    ticketWork: {
      some: {
        ...(input.agentId === undefined ? {} : { agentId: input.agentId }),
        projectId: { in: projectIds },
        task: { projectId: { in: readable } },
      },
      none: { projectId: { notIn: readable } },
    },
  }
}

/**
 * Every thread except a ticket workspace the person may not see: the clause a
 * read that spans kinds (a direct record read, a title search) ANDs in.
 */
export const admittedTicketWorkspaceOrOtherWhere = async (
  prisma: Pick<PrismaClient, 'project'>,
  viewer: ProjectViewer,
): Promise<Prisma.ThreadWhereInput> => ({
  OR: [
    { workKind: null },
    { workKind: { not: 'ticket' } },
    await ticketWorkspaceAdmissionWhere(prisma, { viewer }),
  ],
})
