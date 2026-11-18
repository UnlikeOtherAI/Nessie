import type { PrismaClient } from '@prisma/client'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import { canModifyProject } from '@nessie/team-admin'
import { resolveTableViewerForUser, type TableViewer } from '@nessie/team-data'

// The signed-in person's `TableViewer` in their selected team. The session
// already admitted them to `tenant.teamId`, which picks the team's database;
// which tables they read is decided by the project predicates, the way their
// projects are. docs/plans/2026-11-17-team-databases/access-and-agents.md → "Who may do what"

/**
 * `teamId` is the session's selected team, checked by the caller. The admin
 * role is the session's own (`actor.roles`, re-resolved from the live
 * membership, and from the admitted UOA grant for a bound organisation), the
 * same answer `canModifyProject` gets everywhere else in the API.
 */
export const tableViewerFor = (
  prisma: PrismaClient, actor: AuthorizedActionContext, teamId: string,
): Promise<TableViewer> => resolveTableViewerForUser(prisma, {
  organizationId: actor.tenant.organizationId,
  teamId,
  userId: actor.actor.actorId,
  isOrganizationAdmin: isAdminActor(actor),
}, {
  // `canModifyProject` reads more of the main database than the viewer's own reads, so it gets the full client.
  canModifyProject: (_reader, viewer, projectId) => canModifyProject(prisma, viewer, projectId),
})
