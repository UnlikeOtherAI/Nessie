import { randomUUID } from 'node:crypto'
import type { Channel, ChannelMember, Project, Team } from './team-context-fixtures.js'

type Input = {
  channels: Channel[]
  channelMembers: ChannelMember[]
  projects: Project[]
  teams: Team[]
  systemManagedTeamIds: Set<string>
  tick: () => number
}

const byCreatedAsc = <T extends { createdAt: number }>(rows: T[]): T[] =>
  [...rows].sort((a, b) => a.createdAt - b.createdAt)

export const makeTeamStructureDelegates = ({
  channelMembers, channels, projects, teams, systemManagedTeamIds, tick,
}: Input) => ({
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
})
