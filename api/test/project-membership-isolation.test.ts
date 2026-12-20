import assert from 'node:assert/strict'
import test from 'node:test'

import type { Prisma, PrismaClient } from '@prisma/client'
import { taskInTeamWhere } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { taskVisibilityWhere, type TaskVisibility } from '../src/services/tasks.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const otherOrganizationId = '00000000-0000-4000-8000-000000000002'
const memberId = '00000000-0000-4000-8000-000000000003'
const ownerId = '00000000-0000-4000-8000-000000000004'
const memberProjectId = '00000000-0000-4000-8000-000000000005'
const foreignProjectId = '00000000-0000-4000-8000-000000000006'
const outsideOrgProjectId = '00000000-0000-4000-8000-000000000007'
const siblingTeamProjectId = '00000000-0000-4000-8000-000000000008'
const teamId = '00000000-0000-4000-8000-000000000009'
const siblingTeamId = '00000000-0000-4000-8000-00000000000a'

const actorCtx = (actorId: string, roles: string[] = []): AuthorizedActionContext =>
  ({
    actor: { actorType: 'user', actorId, roles },
    tenant: { organizationId, teamId },
  }) as unknown as AuthorizedActionContext

const projects = [
  { id: memberProjectId, organizationId, teamId },
  { id: foreignProjectId, organizationId, teamId },
  { id: siblingTeamProjectId, organizationId, teamId: siblingTeamId },
  { id: outsideOrgProjectId, organizationId: otherOrganizationId, teamId },
]

// Only `memberId` belongs to `memberProjectId` and the sibling team's project.
const projectMembers = [
  { projectId: memberProjectId, userId: memberId },
  { projectId: siblingTeamProjectId, userId: memberId },
]

/** The team the predicate asked for: the first arm of `projectInTeamWhere`. */
const selectedTeamOf = (where: Prisma.ProjectWhereInput): string | undefined =>
  ((where.AND as Prisma.ProjectWhereInput[] | undefined)?.[0]?.OR?.[0] as { teamId?: string } | undefined)?.teamId

const inScope = (project: (typeof projects)[number], where: Prisma.ProjectWhereInput): boolean =>
  project.organizationId === where.organizationId && project.teamId === selectedTeamOf(where)

const matchesMembership = (projectId: string, where: Prisma.ProjectWhereInput): boolean => {
  const memberOf = (where.members as { some?: { userId?: string } } | undefined)?.some?.userId
  return memberOf === undefined || projectMembers.some((row) => row.projectId === projectId && row.userId === memberOf)
}

const makePrisma = (): PrismaClient =>
  ({
    project: {
      count: async ({ where }: { where: Prisma.ProjectWhereInput }) =>
        projects.filter((project) => project.id === where.id && inScope(project, where)
          && matchesMembership(project.id, where)).length,
      findMany: async ({ where }: { where: Prisma.ProjectWhereInput }) => projects
        .filter((project) => inScope(project, where) && matchesMembership(project.id, where))
        .map((project) => ({ id: project.id })),
    },
    projectMember: {
      count: async ({ where }: { where: Prisma.ProjectMemberWhereInput }) =>
        projectMembers.filter(
          (membership) =>
            membership.projectId === where.projectId && membership.userId === where.userId,
        ).length,
    },
  }) as unknown as PrismaClient

test('a member reaches only the projects they belong to', async () => {
  const helpers = createRequestHelpers(makePrisma())
  assert.equal(
    await helpers.isProjectAccessibleToActor(actorCtx(memberId), memberProjectId),
    true,
  )
  assert.equal(
    await helpers.isProjectAccessibleToActor(actorCtx(memberId), foreignProjectId),
    false,
  )
})

test('an owner reaches every project in their own organization’s selected team only', async () => {
  const helpers = createRequestHelpers(makePrisma())
  assert.equal(
    await helpers.isProjectAccessibleToActor(actorCtx(ownerId, ['owner']), foreignProjectId),
    true,
  )
  // Cross-tenant stays closed even for an owner, and so does another team.
  assert.equal(
    await helpers.isProjectAccessibleToActor(actorCtx(ownerId, ['owner']), outsideOrgProjectId),
    false,
  )
  assert.equal(
    await helpers.isProjectAccessibleToActor(actorCtx(ownerId, ['owner']), siblingTeamProjectId),
    false,
  )
})

test('accessible project ids are the team’s memberships for a member, the team’s projects for an owner', async () => {
  const helpers = createRequestHelpers(makePrisma())
  assert.deepEqual(await helpers.listAccessibleProjectIds(actorCtx(memberId)), [memberProjectId])
  assert.deepEqual(
    await helpers.listAccessibleProjectIds(actorCtx(ownerId, ['owner'])),
    [memberProjectId, foreignProjectId],
  )
})

// ─── Task visibility ────────────────────────────────────────────────────────

test('a member sees member-project, projectless, owned and assigned tasks, inside the team', () => {
  const visibility: TaskVisibility = {
    accessibleProjectIds: [memberProjectId],
    actorUserId: memberId,
    teamId,
  }
  assert.deepEqual(taskVisibilityWhere(visibility), {
    AND: [
      taskInTeamWhere(teamId, memberId),
      {
        OR: [
          { projectId: { in: [memberProjectId] } },
          { projectId: null },
          { ownerUserId: memberId },
          { assigneeUserId: memberId },
        ],
      },
    ],
  })
})

test('a member with no project memberships still sees their own tasks', () => {
  const visibility: TaskVisibility = { accessibleProjectIds: [], actorUserId: memberId, teamId }
  const where = taskVisibilityWhere(visibility) as { AND: [unknown, { OR: Array<Record<string, unknown>> }] }
  // An empty `in` list matches nothing, so another project's tasks stay hidden
  // while owned/assigned/projectless work is still reachable — in the team.
  assert.deepEqual(where.AND[0], taskInTeamWhere(teamId, memberId))
  assert.deepEqual(where.AND[1].OR[0], { projectId: { in: [] } })
  assert.deepEqual(where.AND[1].OR[2], { ownerUserId: memberId })
  assert.deepEqual(where.AND[1].OR[3], { assigneeUserId: memberId })
})
