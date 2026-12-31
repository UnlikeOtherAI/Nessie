import type { Prisma, PrismaClient } from '@prisma/client'
import { agentBoundProjectWhere, projectInTeamWhere, taskInTeamWhere, teamScopeViewer } from '@nessie/db'
export { agentBoundProjectWhere } from '@nessie/db'
import { resolvePrivateTicketWorkAuthority } from '@nessie/runtime'
import type { TaskEventOrigin } from '@nessie/schemas'

import { listAccessibleProjectIds, type ProjectViewer } from './project-structure.js'

/**
 * Who is acting on a ticket's labels, comments or files.
 *
 * Deliberately not a request: the REST routes, the MCP tools and the worker's
 * `ticket_*` builtins all build one of these and call the same function, so a
 * refusal is decided once. `userId` is the member whose project entitlement is
 * checked and who owns the uploads being linked — the person for a route, the
 * person a personal assistant acts for, the requester behind a shared agent.
 * `agentId` is set when an agent performs the write, and makes the agent the
 * comment's author (a personal assistant acts *as* its person and leaves it
 * unset). `unattended` marks an agent run with no person behind it, whose
 * `TaskEvent.by` is `agent:<id>` rather than a user id.
 *
 * `origin` is the door the call came through, stamped by the layer that
 * authenticated it (docs/standards/ticket-work.md): a route's session or
 * credential, the worker's run, a source sync. It is never the caller's claim,
 * and absent means `system` — never `session` — so a caller that forgets it
 * can never start or steer ticket work.
 */
export type TaskActor = PersonTaskActor | AgentTaskActor

/** A ticket write with a person behind it: their reach, whoever performs it. */
export type PersonTaskActor = ProjectViewer & {
  humanAuthorityContext?: import('@nessie/schemas').AuthorizedActionContext
  agentId?: string | null
  unattended?: boolean
  origin?: TaskEventOrigin
}

/**
 * A ticket write with **no person behind it**: a `ticket.work` run, which acts
 * as its agent (docs/standards/ticket-work.md → "A `ticket.work` run acts as
 * the agent"). There is no member to check, so its reach is the agent's own
 * live binding — the projects of the live channels it is bound to, read on
 * every call — and never a person's membership, the trigger author's or the
 * mover's. Every event it writes names `agent:<id>` with the run.
 */
export type AgentTaskActor = {
  ownerGrant?: import('@nessie/runtime').PrivateTicketOwnerGrant
  organizationId: string
  /** The run's team: a binding in another team's channel reaches nothing from here. */
  teamId: string
  userId: null
  isOrganizationAdmin: false
  agentId: string
  unattended: true
  origin: Extract<TaskEventOrigin, { kind: 'agent' }>
}

/** The fields of a `TaskActor` that decide how a `TaskEvent` names its author. */
export type TaskEventAuthor = {
  userId: string | null
  agentId?: string | null
  unattended?: boolean
  origin?: TaskEventOrigin
}

/** The `by` a `TaskEvent` payload carries: a user id, or `agent:<id>` unattended. */
export const taskEventBy = (actor: Omit<TaskEventAuthor, 'origin'>): string => {
  if (actor.unattended && actor.agentId) return `agent:${actor.agentId}`
  if (actor.userId === null) {
    // An agent actor always names its agent; a write that names neither
    // would be credited to nobody.
    throw new Error('A ticket write with no person behind it names the agent that made it.')
  }
  return actor.userId
}

export const SYSTEM_TASK_EVENT_ORIGIN: TaskEventOrigin = { kind: 'system' }

/** `by` and `origin` together: every event an actor writes carries both. */
export const taskEventAuthorship = (
  actor: TaskEventAuthor,
): { by: string; origin: TaskEventOrigin } => ({
  by: taskEventBy(actor),
  origin: actor.origin ?? SYSTEM_TASK_EVENT_ORIGIN,
})

export type ProjectTaskVisibility = {
  accessibleProjectIds: string[]
  /** Security project IDs whose caller passed explicit membership + live KYC. */
  securityProjectIds?: string[]
  actorUserId: string
  teamId: string
  includePublicProjects?: boolean
  viewerIsGuest?: boolean
}

const nonSecurityProjectOrNull: Prisma.TaskWhereInput = {
  OR: [{ projectId: null }, { project: { is: { isSecurityProject: false } } }],
}

/**
 * The task list's visibility, inside the selected team: the viewer's projects
 * (every project of the team for an organisation owner/admin), projectless
 * work, and whatever they own or are assigned. The team is asked first, so the
 * projectless, owner and assignee arms never reach another team's ticket.
 * Security projects (`isSecurityProject: true`) are excluded from general arms
 * and reachable only when explicitly passed via `securityProjectIds`.
 */
export const projectTaskVisibilityWhere = (visibility: ProjectTaskVisibility): Prisma.TaskWhereInput => {
  const scopeViewer = teamScopeViewer(visibility.actorUserId, visibility.viewerIsGuest)
  const inTeamProject = projectInTeamWhere(visibility.teamId, scopeViewer)
  const inTeamTask = taskInTeamWhere(visibility.teamId, scopeViewer)
  return {
    OR: [
      ...(visibility.accessibleProjectIds.length > 0
        ? [{ projectId: { in: visibility.accessibleProjectIds }, project: { is: inTeamProject } }]
        : []),
      ...(visibility.securityProjectIds?.length
        ? [{ projectId: { in: visibility.securityProjectIds },
          project: { is: { AND: [inTeamProject, { isSecurityProject: true }] } } }]
        : []),
      ...(visibility.includePublicProjects ? [{ project: { is: {
        ...inTeamProject,
        visibility: 'public' as const, channelRoot: false, deletedAt: null, isSecurityProject: false,
      } } }] : []),
      { AND: [inTeamTask, { projectId: null }] },
      { AND: [inTeamTask, { ownerUserId: visibility.actorUserId }, nonSecurityProjectOrNull] },
      { AND: [inTeamTask, { assigneeUserId: visibility.actorUserId }, nonSecurityProjectOrNull] },
    ],
  }
}

/** The visibility a viewer's ticket reads take: their projects in their team. */
export const projectTaskVisibilityFor = async (
  prisma: Pick<PrismaClient, 'project'>,
  viewer: ProjectViewer,
): Promise<ProjectTaskVisibility> => ({
  accessibleProjectIds: await listAccessibleProjectIds(prisma, viewer),
  actorUserId: viewer.userId,
  teamId: viewer.teamId,
  ...(viewer.viewerIsGuest !== undefined ? { viewerIsGuest: viewer.viewerIsGuest } : {}),
  ...(viewer.securityProjectIds ? { securityProjectIds: viewer.securityProjectIds } : {}),
})

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A path id that is not a uuid names nothing; Postgres would 500 on the cast. */
export const isUuid = (value: string): boolean => UUID.test(value)

/**
 * The tickets a person may read, as one predicate: `findAccessibleTask`'s rule
 * for a person, without the id, so a list asks it inside its own query.
 */
export const personReadableTaskWhere = async (
  prisma: Pick<Prisma.TransactionClient, 'project'>,
  viewer: ProjectViewer,
): Promise<Prisma.TaskWhereInput> => ({
  organizationId: viewer.organizationId,
  AND: [
    // A task goes with its soft-deleted project, for admins too.
    { OR: [{ projectId: null }, { project: { deletedAt: null } }] },
    projectTaskVisibilityWhere(await projectTaskVisibilityFor(prisma, viewer)),
  ],
})

const accessibleTaskWhere = async (
  prisma: Prisma.TransactionClient,
  viewer: ProjectViewer | AgentTaskActor,
  taskId: string,
): Promise<Prisma.TaskWhereInput> => {
  if (viewer.userId === null) {
    const agent = await prisma.agent.findUnique({ where: { id: viewer.agentId }, select: { visibility: true } })
    if (agent?.visibility === 'private') {
      const run = await prisma.run.findUnique({ where: { id: viewer.origin.runId },
        select: { threadId: true, ticketWorkId: true } })
      const authority = run?.ticketWorkId && await resolvePrivateTicketWorkAuthority(prisma, {
        organizationId: viewer.organizationId, agentId: viewer.agentId, runId: viewer.origin.runId,
        threadId: run.threadId, ticketWorkId: run.ticketWorkId, taskId, mode: 'mutate',
      }, { ownerGrant: viewer.ownerGrant })
      return authority ? { id: taskId, organizationId: viewer.organizationId,
        projectId: authority.projectId, archivedAt: null } : { id: { in: [] } }
    }
    return {
      id: taskId,
      organizationId: viewer.organizationId,
      project: agentBoundProjectWhere(viewer.agentId, viewer.teamId),
    }
  }
  return { id: taskId, ...(await personReadableTaskWhere(prisma, viewer)) }
}

/**
 * The one question the comment, attachment and label doors ask about a task:
 * `getTask`'s visibility rule, lifted here so the attachment ACL, the routes
 * and the worker tools cannot answer it differently. Returns the columns every
 * caller needs next, or null for "no such task" and "not yours" alike.
 */
export const findAccessibleTask = async (
  prisma: Prisma.TransactionClient,
  viewer: ProjectViewer | AgentTaskActor,
  taskId: string,
) => {
  if (!isUuid(taskId)) return null
  return prisma.task.findFirst({
    where: await accessibleTaskWhere(prisma, viewer, taskId),
    select: {
      id: true,
      organizationId: true,
      projectId: true,
      runId: true,
      // The home board (null ⇒ the project's default): a ticket's labels are
      // that board's, so the label doors plan against it without a second read.
      boardId: true,
      detail: true,
      externalLink: {
        select: {
          sourceId: true,
          source: { select: { provider: true, writeMode: true } },
        },
      },
    },
  })
}

export type AccessibleTask = NonNullable<Awaited<ReturnType<typeof findAccessibleTask>>>

export const isTaskAccessibleToUser = async (
  prisma: PrismaClient,
  viewer: ProjectViewer,
  taskId: string,
): Promise<boolean> => {
  if (!isUuid(taskId)) return false
  return (await prisma.task.count({ where: await accessibleTaskWhere(prisma, viewer, taskId) })) > 0
}
