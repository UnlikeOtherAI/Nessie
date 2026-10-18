import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'

import type { ExternalAuthTeam } from '../../src/services/identity-display.js'
import { makeTeamContextPolicyFixture } from './team-context-policy-fixture.js'

// Minimal in-memory Prisma fake covering exactly the operations
// resolveUoaTeamContext performs. A UOA login (team claim carrying
// an external org id) resolves-or-creates the per-UOA-org Organization; the
// seeded org stands in for the legacy shared/bootstrap org that the
// no-team fallback still uses. Stateful so "same team → same team" /
// "different org → different Organization" are meaningful assertions.
type Org = { id: string; createdAt: number; externalOrgId: string | null; name: string }
type User = {
  id: string
  email: string | null
  uoaSub: string | null
  displayName: string | null
  avatarUrl: string | null
}
type Project = {
  id: string
  name: string
  organizationId: string
  channelRoot: boolean
  createdAt: number
  teamId?: string
}
type Team = {
  id: string
  name: string
  projectId: string
  externalTeamId: string | null
  externalOrgId: string | null
  createdAt: number
}
type Channel = { id: string; teamId: string; visibility: string; createdAt: number }
type OrgMember = { organizationId: string; userId: string; role: string }
type ProjectMember = { projectId: string; userId: string; role: string }
type TeamMember = { teamId: string; userId: string; role: string; createdAt: number }
type ChannelMember = { channelId: string; userId: string }

export const makeFake = (seed?: { organizationId?: string; withDefaultTeam?: boolean }) => {
  let clock = 0
  const tick = () => ++clock

  const orgs: Org[] = []
  const users: User[] = []
  const projects: Project[] = []
  const teams: Team[] = []
  const channels: Channel[] = []
  const orgMembers: OrgMember[] = []
  const projectMembers: ProjectMember[] = []
  const teamMembers: TeamMember[] = []
  const channelMembers: ChannelMember[] = []
  const boardColumns: Array<Record<string, unknown>> = []
  const policy = makeTeamContextPolicyFixture()
  const { policyRules, policyBindings } = policy.state
  const linkSyncs: number[] = []

  let defaultTeamId: string | null = null
  if (seed?.organizationId) {
    orgs.push({
      id: seed.organizationId,
      createdAt: tick(),
      externalOrgId: null,
      name: 'Seeded Org',
    })
    if (seed.withDefaultTeam) {
      const project: Project = {
        id: randomUUID(),
        name: 'Default Project',
        channelRoot: false,
        organizationId: seed.organizationId,
        createdAt: tick(),
      }
      projects.push(project)
      const team: Team = {
        id: randomUUID(),
        name: 'Default Team',
        projectId: project.id,
        externalTeamId: null,
        externalOrgId: null,
        createdAt: tick(),
      }
      teams.push(team)
      channels.push({ id: randomUUID(), teamId: team.id, visibility: 'public', createdAt: tick() })
      defaultTeamId = team.id
    }
  }

  const byCreatedAsc = <T extends { createdAt: number }>(rows: T[]): T[] =>
    [...rows].sort((a, b) => a.createdAt - b.createdAt)
  // The shared-channel root's team; `resolveDefaultTarget` must never pick it.
  const systemManagedTeamIds = new Set<string>()

  const client = {
    organization: {
      findFirst: async () => byCreatedAsc(orgs)[0] ?? null,
      findUnique: async ({ where }: { where: { id?: string; externalOrgId?: string } }) =>
        orgs.find((o) =>
          (where.id !== undefined && o.id === where.id)
          || (where.externalOrgId !== undefined && o.externalOrgId === where.externalOrgId),
        ) ?? null,
      create: async ({ data }: { data: { externalOrgId: string; name: string } }) => {
        const row: Org = {
          id: randomUUID(),
          createdAt: tick(),
          externalOrgId: data.externalOrgId,
          name: data.name,
        }
        orgs.push(row)
        return { id: row.id }
      },
      updateMany: async () => ({ count: 0 }),
    },
    policyRule: policy.policyRule,
    policyBinding: policy.policyBinding,
    user: {
      upsert: async ({ where, create }: { where: { uoaSub: string };
        create: { uoaSub: string; email: null; displayName: null } }) => {
        const existing = users.find(user => user.uoaSub === where.uoaSub)
        if (existing) return { id: existing.id, uoaSub: existing.uoaSub }
        const row: User = { id: randomUUID(), ...create, avatarUrl: null }
        users.push(row)
        return { id: row.id, uoaSub: row.uoaSub }
      },
      findUnique: async ({
        where,
      }: {
        where: { email?: string; id?: string; uoaSub?: string }
      }) => {
        const found = users.find(
          (u) =>
            (where.email !== undefined && u.email === where.email)
            || (where.id !== undefined && u.id === where.id)
            || (where.uoaSub !== undefined && u.uoaSub === where.uoaSub),
        )
        return found ? { ...found } : null
      },
      create: async ({
        data,
      }: {
        data: { email: string; displayName: string; avatarUrl?: string; uoaSub?: string }
      }) => {
        const row: User = {
          id: randomUUID(),
          email: data.email,
          uoaSub: data.uoaSub ?? null,
          displayName: data.displayName,
          avatarUrl: data.avatarUrl ?? null,
        }
        users.push(row)
        return { id: row.id }
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string }
        data: { uoaSub?: string; displayName?: string }
      }) => {
        const row = users.find((u) => u.id === where.id)
        if (!row) {
          throw new Error('user.update: no row')
        }
        if (data.uoaSub !== undefined) row.uoaSub = data.uoaSub
        if (data.displayName !== undefined) row.displayName = data.displayName
        return { id: row.id }
      },
      count: async () => users.length,
    },
    project: {
      create: async ({ data }: {
        data: { channelRoot?: boolean; name: string; organizationId: string }
      }) => {
        const row: Project = {
          id: randomUUID(),
          name: data.name,
          organizationId: data.organizationId,
          channelRoot: data.channelRoot ?? false,
          createdAt: tick(),
        }
        projects.push(row)
        return { id: row.id }
      },
      // A new team's anchor project is the team's own (`Project.teamId`).
      update: async ({ where, data }: { where: { id: string }; data: { teamId?: string } }) => {
        const row = projects.find((project) => project.id === where.id)
        if (!row) throw new Error('project not found')
        if (data.teamId !== undefined) row.teamId = data.teamId
        return { id: row.id }
      },
      // The shared-channel root is resolved project first, oldest root wins.
      findFirst: async ({ where }: {
        where: { channelRoot?: boolean; organizationId?: string }
      }) => {
        const found = byCreatedAsc(projects.filter((p) =>
          (where.channelRoot === undefined || p.channelRoot === where.channelRoot)
          && (where.organizationId === undefined || p.organizationId === where.organizationId)))[0]
        return found ? { id: found.id } : null
      },
    },
    board: {
      count: async () => 0,
      // The default board is one nested create, so the columns arrive under
      // `columns.create` rather than as their own `createMany`.
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const columns = (data.columns as { create?: Array<Record<string, unknown>> })?.create
        if (columns) boardColumns.push(...columns)
        return { id: `board-${boardColumns.length}` }
      },
    },
    // The new board's ticket types, seeded in the same transaction.
    taskType: {
      createMany: async ({ data }: { data: unknown[] }) => ({ count: data.length }),
    },
    team: {
      // No organisation-wide team exists in these fixtures.
      findMany: async () => [],
      findUnique: async ({ where }: { where: { externalTeamId: string } }) => {
        const found = teams.find((t) => t.externalTeamId === where.externalTeamId)
        if (!found) {
          return null
        }
        const project = projects.find((p) => p.id === found.projectId)!
        return {
          externalOrgId: found.externalOrgId,
          externalTeamId: found.externalTeamId,
          id: found.id,
          projectId: found.projectId,
          project: { organizationId: project.organizationId },
        }
      },
      findFirst: async ({ where }: {
        where?: {
          name?: string
          project?: { organizationId?: string }
          projectId?: string
          systemManaged?: boolean
        }
      } = {}) => {
        const scoped = teams.filter((t) => {
          if (
            where?.systemManaged !== undefined
            && systemManagedTeamIds.has(t.id) !== where.systemManaged
          ) return false
          if (where?.name !== undefined && t.name !== where.name) return false
          if (where?.projectId !== undefined && t.projectId !== where.projectId) return false
          if (where?.project?.organizationId === undefined) return true
          const project = projects.find((p) => p.id === t.projectId)
          return project?.organizationId === where.project.organizationId
        })
        const found = byCreatedAsc(scoped)[0]
        return found ? { id: found.id, projectId: found.projectId } : null
      },
      create: async ({
        data,
      }: {
        data: {
          name: string
          projectId: string
          externalTeamId?: string
          externalOrgId?: string | null
          systemManaged?: boolean
        }
      }) => {
        const row: Team = {
          id: randomUUID(),
          name: data.name,
          projectId: data.projectId,
          externalTeamId: data.externalTeamId ?? null,
          externalOrgId: data.externalOrgId ?? null,
          createdAt: tick(),
        }
        teams.push(row)
        if (data.systemManaged) systemManagedTeamIds.add(row.id)
        return { id: row.id }
      },
    },
    channel: {
      findFirst: async ({ where }: { where: { teamId: string; visibility: string } }) => {
        const found = byCreatedAsc(
          channels.filter((c) => c.teamId === where.teamId && c.visibility === where.visibility),
        )[0]
        return found ? { id: found.id } : null
      },
      create: async ({ data }: { data: { teamId: string; visibility: string } }) => {
        const row: Channel = {
          id: randomUUID(),
          teamId: data.teamId,
          visibility: data.visibility,
          createdAt: tick(),
        }
        channels.push(row)
        return { id: row.id }
      },
      count: async ({ where }: { where: { projectId: string } }) =>
        channels.filter((c) =>
          teams.some((t) => t.id === c.teamId && t.projectId === where.projectId)).length,
      createMany: async ({ data }: { data: Array<{ teamId: string; visibility: string }> }) => {
        for (const row of data) {
          channels.push({ id: randomUUID(), teamId: row.teamId, visibility: row.visibility, createdAt: tick() })
        }
        return { count: data.length }
      },
    },
    organizationMember: {
      upsert: async ({
        where,
        create,
      }: {
        where: { organizationId_userId: { organizationId: string; userId: string } }
        create: { organizationId: string; userId: string; role: string }
      }) => {
        const key = where.organizationId_userId
        const existing = orgMembers.find(
          (m) => m.organizationId === key.organizationId && m.userId === key.userId,
        )
        if (!existing) {
          orgMembers.push({ ...create })
        }
        return {}
      },
      findUnique: async ({
        where,
      }: {
        where: { organizationId_userId: { organizationId: string; userId: string } }
      }) => {
        const key = where.organizationId_userId
        const found = orgMembers.find(
          (m) => m.organizationId === key.organizationId && m.userId === key.userId,
        )
        return found ? { role: found.role } : null
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { organizationId: string; userId: string }
        data: { role: string }
      }) => {
        const rows = orgMembers.filter(
          (m) => m.organizationId === where.organizationId && m.userId === where.userId,
        )
        for (const row of rows) row.role = data.role
        return { count: rows.length }
      },
      count: async ({ where }: { where: { organizationId: string } }) =>
        orgMembers.filter((m) => m.organizationId === where.organizationId).length,
    },
    projectMember: {
      upsert: async ({
        where,
        create,
      }: {
        where: { projectId_userId: { projectId: string; userId: string } }
        create: { projectId: string; userId: string; role: string }
      }) => {
        const key = where.projectId_userId
        if (!projectMembers.find((m) => m.projectId === key.projectId && m.userId === key.userId)) {
          projectMembers.push({ ...create })
        }
        return {}
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { projectId: string; userId: string }
        data: { role: string }
      }) => {
        const rows = projectMembers.filter(
          (m) => m.projectId === where.projectId && m.userId === where.userId,
        )
        for (const row of rows) row.role = data.role
        return { count: rows.length }
      },
    },
    teamMember: {
      upsert: async ({
        where,
        create,
      }: {
        where: { teamId_userId: { teamId: string; userId: string } }
        create: { teamId: string; userId: string; role: string }
      }) => {
        const key = where.teamId_userId
        if (!teamMembers.find((m) => m.teamId === key.teamId && m.userId === key.userId)) {
          teamMembers.push({ ...create, createdAt: tick() })
        }
        return {}
      },
      findFirst: async ({ where }: {
        where: { userId: string; team?: { project?: { organizationId?: string } } }
      }) => {
        const found = byCreatedAsc(teamMembers.filter((m) => {
          if (m.userId !== where.userId) return false
          if (where.team?.project?.organizationId === undefined) return true
          const team = teams.find((t) => t.id === m.teamId)
          const project = projects.find((p) => p.id === team?.projectId)
          return project?.organizationId === where.team.project.organizationId
        }))[0]
        if (!found) {
          return null
        }
        const team = teams.find((t) => t.id === found.teamId)!
        return { teamId: found.teamId, team: { projectId: team.projectId } }
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { teamId: string; userId: string }
        data: { role: string }
      }) => {
        const rows = teamMembers.filter(
          (m) => m.teamId === where.teamId && m.userId === where.userId,
        )
        for (const row of rows) row.role = data.role
        return { count: rows.length }
      },
    },
    channelMember: {
      upsert: async ({
        where,
        create,
      }: {
        where: { channelId_userId: { channelId: string; userId: string } }
        create: { channelId: string; userId: string }
      }) => {
        const key = where.channelId_userId
        if (!channelMembers.find((m) => m.channelId === key.channelId && m.userId === key.userId)) {
          channelMembers.push({ ...create })
        }
        return {}
      },
    },
    // Raw callers reaching this fake: `pg_advisory_xact_lock` arrives as a
    // Prisma.Sql object and is a no-op here; the active owner lock arrives as
    // a tagged template and must answer truthfully, or the last-owner floor in
    // the role projection is never exercised; the first-party products read of
    // `syncUoaProductAccountLinks` (a Prisma.Sql object) answers the `nessie`
    // row so a team switch can sync the target org's links.
    $queryRaw: async (strings: unknown, ...values: unknown[]) => {
      const sql = Array.isArray(strings)
        ? (strings as string[]).join('?')
        : String((strings as { sql?: string })?.sql ?? '')
      if (sql.includes('integrated_products')) {
        return [{ slug: 'nessie' }]
      }
      if (!sql.includes('organization_members')) {
        return []
      }
      const organizationId = values[0] as string
      return orgMembers
        .filter((m) => m.organizationId === organizationId && m.role === 'owner')
        .map((m) => ({ user_id: m.userId }))
    },
    // The account-link upsert of `syncUoaProductAccountLinks` (team
    // switch → target-org link sync). Recorded so cross-org switch tests can
    // assert the sync ran.
    $executeRaw: async () => {
      linkSyncs.push(1)
      return 1
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(client),
  }

  return {
    client: client as unknown as PrismaClient,
    defaultTeamId,
    state: {
      systemManagedTeamIds,
      orgs,
      users,
      projects,
      teams,
      channels,
      orgMembers,
      projectMembers,
      teamMembers,
      channelMembers,
      policyRules,
      policyBindings,
      linkSyncs,
    },
  }
}

export const identityFor = (email: string, team?: ExternalAuthTeam, uoaSub?: string) => ({
  email,
  displayName: 'Test User',
  team,
  ...(uoaSub ? { uoaSub } : {}),
})

export const team = (activeTeamId: string, role = 'member'): ExternalAuthTeam => ({
  orgRole: 'member',
  activeOrgId: 'uoa-org-1',
  activeTeamId,
  teamIds: [activeTeamId],
  teamRoles: { [activeTeamId]: role },
})

