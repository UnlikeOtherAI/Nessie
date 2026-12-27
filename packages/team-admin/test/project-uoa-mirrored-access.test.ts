import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'

import {
  isMirroredUoaTeamMember,
  isProjectAccessibleToUser,
  listAccessibleProjectIds,
  listProjectsForUser,
  mirroredUoaTeamWhere,
  projectMembershipWhere,
  resolveProjectAccess,
  triageWritableTasksWhere,
  type ProjectViewer,
} from '../src/index.js'

const ORG_ID = '00000000-0000-4000-8000-000000000001'
const TEAM_ID = '00000000-0000-4000-8000-000000000002'
const OTHER_TEAM_ID = '00000000-0000-4000-8000-000000000003'
const USER_ID = '00000000-0000-4000-8000-000000000010'
const ANCHOR_PROJECT_ID = '00000000-0000-4000-8000-000000000020'
const PUBLIC_PROJECT_ID = '00000000-0000-4000-8000-000000000021'
const ARCHIVED_PROJECT_ID = '00000000-0000-4000-8000-000000000022'

const memberViewer: ProjectViewer = {
  isOrganizationAdmin: false,
  organizationId: ORG_ID,
  teamId: TEAM_ID,
  userId: USER_ID,
}

test('mirroredUoaTeamWhere and projectMembershipWhere exclude guests and security projects', () => {
  assert.deepEqual(mirroredUoaTeamWhere(memberViewer), {
    id: TEAM_ID,
    externalTeamId: { not: null },
    guestSetups: { none: { userId: USER_ID } },
  })
  assert.deepEqual(projectMembershipWhere(memberViewer), {
    OR: [
      { members: { some: { userId: USER_ID } } },
      {
        isSecurityProject: false,
        teams: {
          some: {
            id: TEAM_ID,
            externalTeamId: { not: null },
            guestSetups: { none: { userId: USER_ID } },
          },
        },
      },
    ],
  })
})

test('isMirroredUoaTeamMember enforces non-guest selected-team and non-security invariants', () => {
  assert.equal(
    isMirroredUoaTeamMember(
      { isSecurityProject: false, teams: [{ id: TEAM_ID, externalTeamId: 'uoa-team-1', guestSetups: [] }] },
      memberViewer,
    ),
    true,
  )
  // Guest on the mirrored team is NOT a member without an explicit ProjectMember row.
  assert.equal(
    isMirroredUoaTeamMember(
      { isSecurityProject: false, teams: [{ id: TEAM_ID, externalTeamId: 'uoa-team-1', guestSetups: [{ userId: USER_ID }] }] },
      memberViewer,
    ),
    false,
  )
  // Security projects are NEVER widened via mirrored UOA team membership.
  assert.equal(
    isMirroredUoaTeamMember(
      { isSecurityProject: true, teams: [{ id: TEAM_ID, externalTeamId: 'uoa-team-1', guestSetups: [] }] },
      memberViewer,
    ),
    false,
  )
  // Unbound local teams and other teams never match.
  assert.equal(
    isMirroredUoaTeamMember(
      { isSecurityProject: false, teams: [{ id: TEAM_ID, externalTeamId: null, guestSetups: [] }] },
      memberViewer,
    ),
    false,
  )
  assert.equal(
    isMirroredUoaTeamMember(
      { isSecurityProject: false, teams: [{ id: OTHER_TEAM_ID, externalTeamId: 'uoa-team-2', guestSetups: [] }] },
      memberViewer,
    ),
    false,
  )
})

test('listAccessibleProjectIds, isProjectAccessibleToUser, and triageWritableTasksWhere use projectMembershipWhere', async () => {
  const seenFindMany: unknown[] = []
  const seenCount: unknown[] = []
  const prisma = {
    organizationMember: {},
    projectMember: {},
    project: {
      findMany: async (args: { where: unknown }) => {
        seenFindMany.push(args.where)
        return [{ id: ANCHOR_PROJECT_ID }]
      },
      count: async (args: { where: unknown }) => {
        seenCount.push(args.where)
        return 1
      },
    },
  } as unknown as PrismaClient

  const ids = await listAccessibleProjectIds(prisma, memberViewer)
  assert.deepEqual(ids, [ANCHOR_PROJECT_ID])
  assert.deepEqual((seenFindMany[0] as { OR: unknown }).OR, projectMembershipWhere(memberViewer).OR)

  const accessible = await isProjectAccessibleToUser(prisma, memberViewer, ANCHOR_PROJECT_ID, { activeOnly: true })
  assert.equal(accessible, true)
  assert.deepEqual((seenCount[0] as { OR: unknown }).OR, projectMembershipWhere(memberViewer).OR)

  const triageWhere = triageWritableTasksWhere(memberViewer)
  const andClauses = triageWhere.AND as Array<{ OR?: Array<{ project?: { OR?: unknown } }> }>
  assert.deepEqual(andClauses[1]?.OR?.[1]?.project?.OR, projectMembershipWhere(memberViewer).OR)
})

test('resolveProjectAccess grants full access to mirrored UOA team anchor while withholding security projects', async () => {
  const makePrisma = (row: {
    isSecurityProject: boolean
    visibility: 'public' | 'protected'
    members: { id: string }[]
    teams: { id: string }[]
  }) => ({
    project: {
      findUnique: async () => row,
    },
  }) as unknown as PrismaClient

  // Protected UOA-mirrored anchor project: non-guest UOA team member gets full access without a ProjectMember row.
  assert.equal(
    await resolveProjectAccess(
      makePrisma({ isSecurityProject: false, visibility: 'protected', members: [], teams: [{ id: TEAM_ID }] }),
      memberViewer,
      ANCHOR_PROJECT_ID,
    ),
    'full',
  )
  // Security project: NEVER accessible without an explicit ProjectMember row, even if teams matched.
  assert.equal(
    await resolveProjectAccess(
      makePrisma({ isSecurityProject: true, visibility: 'protected', members: [], teams: [{ id: TEAM_ID }] }),
      memberViewer,
      ANCHOR_PROJECT_ID,
    ),
    'none',
  )
  // Non-member of a protected non-mirrored project still gets limited access.
  assert.equal(
    await resolveProjectAccess(
      makePrisma({ isSecurityProject: false, visibility: 'protected', members: [], teams: [] }),
      memberViewer,
      PUBLIC_PROJECT_ID,
    ),
    'limited',
  )
})

test('listProjectsForUser computes viewerCanWrite and membershipManagedBySso accurately', async () => {
  const now = new Date('2026-12-20T12:00:00.000Z')
  const prisma = {
    project: {
      findMany: async () => [
        {
          id: ANCHOR_PROJECT_ID,
          name: 'Team Anchor',
          avatarEmoji: null,
          avatarAttachmentId: null,
          description: null,
          visibility: 'public',
          organizationId: ORG_ID,
          archivedAt: null,
          createdAt: now,
          team: { id: TEAM_ID },
          _count: { members: 1, channels: 1, teams: 1 },
          members: [],
          teams: [{ id: TEAM_ID, externalTeamId: 'uoa-team-1', guestSetups: [] }],
        },
        {
          id: PUBLIC_PROJECT_ID,
          name: 'Unjoined Public',
          avatarEmoji: null,
          avatarAttachmentId: null,
          description: null,
          visibility: 'public',
          organizationId: ORG_ID,
          archivedAt: null,
          createdAt: now,
          team: { id: TEAM_ID },
          _count: { members: 1, channels: 1, teams: 0 },
          members: [],
          teams: [],
        },
        {
          id: ARCHIVED_PROJECT_ID,
          name: 'Archived Member Project',
          avatarEmoji: null,
          avatarAttachmentId: null,
          description: null,
          visibility: 'public',
          organizationId: ORG_ID,
          archivedAt: now,
          createdAt: now,
          team: { id: TEAM_ID },
          _count: { members: 1, channels: 1, teams: 0 },
          members: [{ userId: USER_ID, role: 'member' }],
          teams: [],
        },
      ],
    },
  } as unknown as PrismaClient

  const projects = await listProjectsForUser(prisma, memberViewer)
  const byId = new Map(projects.map((p) => [p.id as string, p]))
  assert.equal(byId.get(ANCHOR_PROJECT_ID)?.membershipManagedBySso, true)
  assert.equal(byId.get(ANCHOR_PROJECT_ID)?.viewerCanWrite, true)
  assert.equal(byId.get(ANCHOR_PROJECT_ID)?.viewerCanManageArchive, true)
  assert.equal(byId.get(PUBLIC_PROJECT_ID)?.membershipManagedBySso, false)
  assert.equal(byId.get(PUBLIC_PROJECT_ID)?.viewerCanWrite, false)
  assert.equal(byId.get(PUBLIC_PROJECT_ID)?.viewerCanManageArchive, false)
  assert.equal(byId.get(ARCHIVED_PROJECT_ID)?.viewerCanWrite, false)
  assert.equal(byId.get(ARCHIVED_PROJECT_ID)?.viewerCanManageArchive, true)

  const adminProjects = await listProjectsForUser(prisma, { ...memberViewer, isOrganizationAdmin: true })
  assert.equal(adminProjects.find((p) => p.id === PUBLIC_PROJECT_ID)?.viewerCanManageArchive, true)
  assert.equal(adminProjects.find((p) => p.id === ARCHIVED_PROJECT_ID)?.viewerCanWrite, false)
})
