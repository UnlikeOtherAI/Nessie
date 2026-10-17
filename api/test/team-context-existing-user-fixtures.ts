import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'

import type { ExternalAuthTeam } from '../src/services/identity-display.js'

/** State and narrow Prisma fake for the account-bound team-context recovery tests. */

export type Row = Record<string, unknown>

export type FakeState = {
  calls: string[]
  channels: Row[]
  channelMembers: Row[]
  orgMembers: Row[]
  orgs: Row[]
  organizationPrincipals: Row[]
  projectMembers: Row[]
  projects: Row[]
  teamMembers: Row[]
  teams: Row[]
  users: Row[]
}

export const makeFake = (seed: {
  organizationId: string
  organizationExternalOrgId?: string | null
  orgMembers?: Row[]
  teams?: Row[]
  users?: Row[]
}): { client: PrismaClient; state: FakeState } => {
  const state: FakeState = {
    calls: [],
    channels: [],
    channelMembers: [],
    orgMembers: [...(seed.orgMembers ?? [])],
    orgs: [{
      id: seed.organizationId,
      externalOrgId: seed.organizationExternalOrgId ?? null,
    }],
    organizationPrincipals: [],
    projectMembers: [],
    projects: [],
    teamMembers: [],
    teams: [...(seed.teams ?? [])],
    users: [...(seed.users ?? [])],
  }
  const record = (key: string): void => {
    state.calls.push(key)
  }
  const membershipUpsert = (rows: Row[], scopeField: string) =>
    async ({ where, create }: { where: Row; create: Row }) => {
      const key = Object.values(where)[0] as Row
      if (!rows.find((row) => row[scopeField] === key[scopeField] && row.userId === key.userId)) {
        rows.push(create)
      }
      return {}
    }
  const client = {
    $queryRaw: async () => (record('$queryRaw'), []),
    $executeRaw: async () => (record('$executeRaw'), 0),
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(client),
    organization: {
      findFirst: async () => (record('organization.findFirst'), state.orgs[0] ?? null),
      findUnique: async ({ where }: { where: Row }) => {
        record('organization.findUnique')
        return state.orgs.find((org) =>
          (where.id !== undefined && org.id === where.id)
          || (where.externalOrgId !== undefined
            && org.externalOrgId === where.externalOrgId)) ?? null
      },
      create: async ({ data }: { data: Row }) => {
        record('organization.create')
        const row = { id: randomUUID(), ...data }
        state.orgs.push(row)
        return { id: row.id }
      },
    },
    policyRule: {
      count: async () => (record('policyRule.count'),
        0),
      findFirst: async () => (record('policyRule.findFirst'), null),
      // The default seeder writes the whole set with
      // `createMany({ skipDuplicates: true })` and reads the rows back by seed
      // key to attach their bindings. This fake keeps no rows, so the read-back
      // is empty and no binding is written — these suites assert the recovery
      // path, not the seed's contents.
      createMany: async ({ data }: { data: Row[] }) => {
        record('policyRule.createMany')
        return { count: data.length }
      },
      findMany: async () => (record('policyRule.findMany'), [] as Row[]),
      create: async ({ data }: { data: Row }) => {
        record('policyRule.create')
        const bindings = (data.bindings as
          | { create: Row[] }
          | undefined)?.create ?? []
        return {
          id: randomUUID(),
          ...data,
          conditions: data.conditions ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
          bindings: bindings.map((b) => ({ id: randomUUID(), ...b })),
        }
      },
    },
    policyBinding: {
      createMany: async ({ data }: { data: Row[] }) => {
        record('policyBinding.createMany')
        return { count: data.length }
      },
    },
    user: {
      count: async () => (record('user.count'), state.users.length),
      create: async () => {
        record('user.create')
        throw new Error('recovery must never create a user')
      },
      findUnique: async ({ where }: { where: Row }) => {
        const byId = where.id !== undefined
        record(byId ? 'user.findUnique:id' : 'user.findUnique:email')
        return state.users.find((user) =>
          (byId && user.id === where.id)
          || (!byId && user.email === where.email)) ?? null
      },
    },
    team: {
      // No organisation-wide team exists in these fixtures.
      findMany: async () => [],
      // The shared-channel root's own team is looked up by name under its
      // project; every other lookup here still lands on the seeded team.
      findFirst: async ({ where }: { where?: Row } = {}) => {
        record('team.findFirst')
        return state.teams.find((team) =>
          (where?.name === undefined || team.name === where.name)
          && (where?.projectId === undefined || team.projectId === where.projectId)
          && (where?.systemManaged === undefined
            || (team.systemManaged ?? false) === where.systemManaged)) ?? null
      },
      findUnique: async ({ where }: { where: Row }) => {
        record('team.findUnique')
        const found = state.teams.find((team) =>
          (where.id !== undefined && team.id === where.id)
          || (where.externalTeamId !== undefined
            && team.externalTeamId === where.externalTeamId)) ?? null
        if (!found) return null
        return {
          ...found,
          project: state.projects.find((project) => project.id === found.projectId) ?? null,
        }
      },
      create: async ({ data }: { data: Row }) => {
        record('team.create')
        const row = { id: randomUUID(), ...data }
        state.teams.push(row)
        return row
      },
    },
    project: {
      create: async ({ data }: { data: Row }) => {
        record('project.create')
        const row = { id: randomUUID(), ...data }
        state.projects.push(row)
        return row
      },
      update: async ({ where, data }: { where: Row; data: Row }) => {
        record('project.update')
        const row = state.projects.find((project) => project.id === where.id)
        if (row) Object.assign(row, data)
        return row
      },
      // The shared-channel root is resolved project first.
      findFirst: async ({ where }: { where: Row }) => {
        record('project.findFirst')
        return state.projects.find((project) =>
          (where.channelRoot === undefined || project.channelRoot === where.channelRoot)
          && (where.organizationId === undefined
            || project.organizationId === where.organizationId)) ?? null
      },
    },
    // A project's default board is created nested, so the fake needs the
    // `board` delegate `seedDefaultBoard` reaches for, not `boardColumn`.
    board: {
      count: async () => (record('board.count'), 0),
      create: async () => (record('board.create'), { id: 'board-1' }),
    },
    // The new board's ticket types, seeded in the same transaction.
    taskType: {
      createMany: async ({ data }: { data: unknown[] }) => (record('taskType.createMany'), { count: data.length }),
    },
    channel: {
      findFirst: async () => (record('channel.findFirst'), state.channels[0] ?? null),
      create: async ({ data }: { data: Row }) => {
        record('channel.create')
        const row = { id: randomUUID(), ...data }
        state.channels.push(row)
        return row
      },
      count: async ({ where }: { where: Row }) => (record('channel.count'),
        state.channels.filter((channel) => channel.projectId === where.projectId).length),
      // The organisation's default shared channels, seeded with its root.
      createMany: async ({ data }: { data: Row[] }) => {
        record('channel.createMany')
        state.channels.push(...data.map((row) => ({ id: randomUUID(), ...row })))
        return { count: data.length }
      },
    },
    organizationMember: {
      findUnique: async ({ where }: { where: Row }) => {
        record('organizationMember.findUnique')
        const key = where.organizationId_userId as Row
        const found = state.orgMembers.find((member) =>
          member.organizationId === key.organizationId && member.userId === key.userId)
        return found ? { role: found.role } : null
      },
      upsert: async (args: { where: Row; create: Row }) => {
        record('organizationMember.upsert')
        return membershipUpsert(state.orgMembers, 'organizationId')(args)
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        record('organizationMember.updateMany')
        const rows = state.orgMembers.filter((member) =>
          Object.entries(where).every(([key, value]) => member[key] === value))
        for (const row of rows) Object.assign(row, data)
        return { count: rows.length }
      },
      count: async ({ where }: { where: Row }) => (
        record('organizationMember.count'),
        state.orgMembers.filter((m) => m.organizationId === where.organizationId).length
      ),
    },
    organizationPrincipal: {
      count: async ({ where }: { where: Row }) => (
        record('organizationPrincipal.count'),
        state.organizationPrincipals.filter((principal) =>
          principal.organizationId === where.organizationId).length
      ),
      upsert: async ({ where, create }: { where: Row; create: Row }) => {
        record('organizationPrincipal.upsert')
        const key = where.organizationId_userId as Row
        const found = state.organizationPrincipals.find((principal) =>
          principal.organizationId === key.organizationId && principal.userId === key.userId)
        if (found) return found
        const row = { ...create }
        state.organizationPrincipals.push(row)
        return row
      },
    },
    projectMember: {
      upsert: async (args: { where: Row; create: Row }) => {
        record('projectMember.upsert')
        return membershipUpsert(state.projectMembers, 'projectId')(args)
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        record('projectMember.updateMany')
        const rows = state.projectMembers.filter((member) =>
          Object.entries(where).every(([key, value]) => member[key] === value))
        for (const row of rows) Object.assign(row, data)
        return { count: rows.length }
      },
    },
    teamMember: {
      upsert: async (args: { where: Row; create: Row }) => {
        record('teamMember.upsert')
        return membershipUpsert(state.teamMembers, 'teamId')(args)
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        record('teamMember.updateMany')
        const rows = state.teamMembers.filter((member) =>
          Object.entries(where).every(([key, value]) => member[key] === value))
        for (const row of rows) Object.assign(row, data)
        return { count: rows.length }
      },
      findFirst: async () => (record('teamMember.findFirst'), null),
    },
    channelMember: {
      upsert: async (args: { where: Row; create: Row }) => {
        record('channelMember.upsert')
        return membershipUpsert(state.channelMembers, 'channelId')(args)
      },
    },
  }
  return { client: client as unknown as PrismaClient, state }
}

export const team = (activeTeamId: string): ExternalAuthTeam => ({
  activeOrgId: 'uoa-org-1',
  activeTeamId,
  teamIds: [activeTeamId],
  teamRoles: { [activeTeamId]: 'member' },
})
