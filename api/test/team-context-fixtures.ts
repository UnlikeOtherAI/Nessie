import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'

import type { ExternalAuthTeam } from '../src/services/identity-display.js'
import { makePolicyDelegates } from './team-context-policy-fixture.js'
import { makeTeamStructureDelegates } from './team-context-structure-fixture.js'

// Minimal in-memory Prisma fake covering exactly the operations
// resolveUoaTeamContext performs. A UOA login (team claim carrying
// an external org id) resolves-or-creates the per-UOA-org Organization; the
// seeded org stands in for the legacy shared/bootstrap org that the
// no-team fallback still uses. Stateful so "same team → same team" /
// "different org → different Organization" are meaningful assertions.
type Org = { id: string; createdAt: number; externalOrgId: string | null; name: string | null }
type User = {
  id: string
  email: string | null
  uoaSub: string | null
  displayName: string | null
  avatarUrl: string | null
}
export type Project = {
  id: string
  name: string
  organizationId: string
  channelRoot: boolean
  createdAt: number
  teamId?: string
}
export type Team = {
  id: string
  name: string
  projectId: string
  externalTeamId: string | null
  externalOrgId: string | null
  createdAt: number
}
export type Channel = { id: string; teamId: string; visibility: string; createdAt: number }
type OrgMember = { organizationId: string; userId: string; role: string }
type ProjectMember = { projectId: string; userId: string; role: string }
type TeamMember = { teamId: string; userId: string; role: string; createdAt: number }
export type ChannelMember = { channelId: string; userId: string }

export const makeFake = (seed?: { organizationId?: string; withDefaultTeam?: boolean }) => {
  let clock = 0
  const tick = () => ++clock

  const orgs: Org[] = []
  const users: User[] = []
  const projects: Project[] = []
  const teams: Team[] = []
  const channels: Channel[] = []
  const orgMembers: OrgMember[] = []
  const organizationPrincipals: Array<{ organizationId: string; userId: string; uoaSub: string | null }> = []
  const projectMembers: ProjectMember[] = []
  const teamMembers: TeamMember[] = []
  const channelMembers: ChannelMember[] = []
  const boardColumns: Array<Record<string, unknown>> = []
  const policyRules: Array<Record<string, unknown>> = []
  const policyBindings: Array<Record<string, unknown>> = []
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
      create: async ({ data }: { data: { externalOrgId: string; name: string | null } }) => {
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
    organizationPrincipal: {
      count: async ({ where }: { where: { organizationId: string } }) =>
        organizationPrincipals.filter((entry) => entry.organizationId === where.organizationId).length,
      upsert: async ({
        where,
        create,
      }: {
        where: { organizationId_userId: { organizationId: string; userId: string } }
        create: { organizationId: string; userId: string; uoaSub?: string | null }
      }) => {
        const key = where.organizationId_userId
        const existing = organizationPrincipals.find((entry) =>
          entry.organizationId === key.organizationId && entry.userId === key.userId)
        if (existing) return existing
        const row = { ...create, uoaSub: create.uoaSub ?? null }
        organizationPrincipals.push(row)
        return row
      },
    },
    ...makeTeamStructureDelegates({ channels, channelMembers, projects, teams, systemManagedTeamIds, tick }),
    ...makePolicyDelegates(policyRules, policyBindings),
    user: {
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
        data: { email?: string; displayName?: string; avatarUrl?: string; uoaSub?: string }
      }) => {
        const row: User = {
          id: randomUUID(),
          email: data.email ?? null,
          uoaSub: data.uoaSub ?? null,
          displayName: data.displayName ?? null,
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
      organizationPrincipals,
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
  ...(team ? { uoaSub: uoaSub ?? `subject:${email}` } : {}),
})

export const team = (activeTeamId: string, role = 'member'): ExternalAuthTeam => ({
  activeOrgId: 'uoa-org-1',
  activeTeamId,
  teamIds: [activeTeamId],
  teamRoles: { [activeTeamId]: role },
})

