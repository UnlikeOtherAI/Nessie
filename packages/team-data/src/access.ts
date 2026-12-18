import type { PrismaClient } from '@prisma/client'
import { isTeamGuest, projectInTeamWhere } from '@nessie/db'
import { projectContentReadLevel } from '@nessie/runtime'
import { isAdminRole, type TableAccess } from '@nessie/schemas'

import type { TableViewer } from './types.js'

// Who may do what with a table: one decision for a person, an agent run and a
// paired program, composed from the predicates that already decide projects.
// It adds no grant, no role and no sharing list.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "Who may do what"

/** Reading, editing rows and changing columns are one permission; widening to the team is a person's. */
export type TableAccessDecision = TableAccess & { canRead: boolean }

const NONE: TableAccessDecision = { canRead: false, canEdit: false, canWidenToTeam: false }

/**
 * The whole team's table (`projectId` null) is every member's, but not a guest's; a project's
 * table is whoever reads that project's content in full. Making a project's
 * table the whole team's shows more people its rows, so only a person who may
 * modify the project does it. The selected team was checked before: it chose
 * the database the table came from.
 */
export const tableAccess = async (
  viewer: TableViewer, table: { projectId: string | null },
): Promise<TableAccessDecision> => {
  if (table.projectId === null) {
    return await viewer.readsTeam() ? { canRead: true, canEdit: true, canWidenToTeam: false } : NONE
  }
  if (!(await viewer.readsProject(table.projectId))) return NONE
  const canWidenToTeam = viewer.actor.kind === 'user'
    && await viewer.readsTeam() && await viewer.mayWidenProject(table.projectId)
  return { canRead: true, canEdit: true, canWidenToTeam }
}

type ViewerReader = Pick<PrismaClient, 'organizationMember' | 'project' | 'projectMember' | 'guestSetup'>

/**
 * `canModifyProject` from `@nessie/team-admin`, handed in by the caller. This
 * package does not import `@nessie/team-admin`: compiling its whole source
 * into this package's program exhausts the compiler's bounded heap.
 */
export type ProjectModifierCheck = (
  prisma: ViewerReader,
  viewer: { organizationId: string; teamId: string; userId: string; isOrganizationAdmin: boolean },
  projectId: string,
) => Promise<boolean>

/**
 * A signed-in person's viewer in their selected team. The caller has already
 * admitted the person to `teamId` (the route's tenant). `isOrganizationAdmin`
 * is the session's own answer where it has one (a UOA organisation's role
 * comes from the admitted grant); without it the local membership row decides.
 */
export const resolveTableViewerForUser = async (
  prisma: ViewerReader,
  input: { organizationId: string; teamId: string; userId: string; isOrganizationAdmin?: boolean },
  authority: { canModifyProject: ProjectModifierCheck },
): Promise<TableViewer> => {
  const isOrganizationAdmin = input.isOrganizationAdmin ?? isAdminRole((await prisma.organizationMember.findFirst({
    where: { organizationId: input.organizationId, userId: input.userId, deactivatedAt: null },
    select: { role: true },
  }))?.role)
  const reads = new Map<string, Promise<boolean>>()
  let guest: Promise<boolean> | undefined
  const readsProject = (projectId: string): Promise<boolean> => {
    let answer = reads.get(projectId)
    if (!answer) {
      answer = (async () => {
        const project = await prisma.project.findFirst({
          where: { id: projectId, organizationId: input.organizationId, deletedAt: null,
            AND: [projectInTeamWhere(input.teamId, input.userId)] },
          select: { visibility: true },
        })
        if (!project) return false
        const isMember = await prisma.projectMember.count({ where: { projectId, userId: input.userId } }) > 0
        return projectContentReadLevel({ isMember, isOrganizationAdmin, visibility: project.visibility }) === 'full'
      })()
      reads.set(projectId, answer)
    }
    return answer
  }
  return {
    teamId: input.teamId,
    organizationId: input.organizationId,
    actor: { kind: 'user', userId: input.userId },
    readsProject,
    readsTeam: async () => !(await (guest ??= isTeamGuest(prisma, input))),
    mayWidenProject: (projectId) => authority.canModifyProject(prisma, {
      organizationId: input.organizationId, teamId: input.teamId, userId: input.userId, isOrganizationAdmin,
    }, projectId),
  }
}
