import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import type { ExternalAuthTeam } from '../src/services/identity-display.js'
import { UoaRecoveryAccountLinkError } from '../src/services/uoa-recovery-link.js'
import { resolveUoaTeamContext } from '../src/services/team-context.js'

/**
 * Focused coverage for the account-bound recovery seam in
 * resolveUoaTeamContext: `existingUserId` locks and reuses exactly that
 * local principal — never an email lookup, never a user create/update, never
 * a remap. The same UOA subject whose email changed keeps their existing
 * local id; a missing principal fails closed with zero membership writes.
 */

type Row = Record<string, unknown>

type FakeState = {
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

const makeFake = (seed: {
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

const team = (activeTeamId: string): ExternalAuthTeam => ({
  activeOrgId: 'uoa-org-1',
  activeTeamId,
  teamIds: [activeTeamId],
  teamRoles: { [activeTeamId]: 'member' },
})

test('recovery reuses the exact existing principal without any email lookup', async () => {
  const orgId = randomUUID()
  const aliceId = randomUUID()
  const projectId = randomUUID()
  const teamId = randomUUID()
  const { client, state } = makeFake({
    organizationId: orgId,
    // The target org mirrors the team claim's UOA organisation.
    organizationExternalOrgId: 'uoa-org-1',
    teams: [{
      id: teamId,
      externalOrgId: 'uoa-org-1',
      externalTeamId: 'ws-target',
      projectId,
    }],
    users: [{
      id: aliceId,
      uoaSub: 'subject-alice',
    }],
  })
  state.projects.push({ id: projectId, organizationId: orgId })

  const context = await resolveUoaTeamContext(client, {
    displayName: 'Alice Example',
    // UOA reports a CHANGED email for the same subject; recovery must not
    // touch it.
    email: 'alice-renamed@example.com',
    existingUserId: aliceId,
    expectedLocalOrganizationId: orgId,
    team: team('ws-target'),
  })

  assert.ok(context)
  assert.equal(context.userId, aliceId)
  // The target org resolved by the claim's external org id IS the seeded org.
  assert.equal(context.organizationId, orgId)
  assert.equal(context.teamId, teamId)
  assert.equal(context.orgRole, 'member')
  // No email lookup, no user create/update anywhere in the recovery path.
  assert.equal(state.calls.includes('user.findUnique:email'), false)
  assert.equal(state.calls.includes('user.create'), false)
  // The user row was resolved by exact id, under the session lock ($queryRaw).
  assert.equal(state.calls.includes('user.findUnique:id'), true)
  assert.ok(state.calls.includes('$queryRaw'))
  // The org was resolved, never created.
  assert.equal(state.calls.includes('organization.create'), false)
  // The stable principal is linked to the target UOA organization. Bound
  // membership remains upstream-owned, so recovery writes no local copies.
  assert.equal(state.organizationPrincipals.length, 1)
  assert.deepEqual(state.organizationPrincipals[0], {
    organizationId: orgId,
    userId: aliceId,
    uoaSub: 'subject-alice',
  })
  assert.equal(state.orgMembers.length, 0)
  assert.equal(state.teamMembers.length, 0)
  assert.equal(state.projectMembers.length, 0)
})

test('a cross-org recovery materializes the TARGET org and claims ITS link', async () => {
  // A team-switch reauthorization can legitimately land in a UOA
  // organisation the user has never entered locally: the recovery creates the
  // Organization, hands ITS id to the link claim (which creates the link
  // there, like a first login), and the first materializer owns the new org.
  const bearerOrgId = randomUUID()
  const aliceId = randomUUID()
  const { client, state } = makeFake({
    organizationId: bearerOrgId,
    organizationExternalOrgId: 'uoa-org-source',
    users: [{
      id: aliceId,
      uoaSub: 'subject-alice',
    }],
  })
  const claimedOrgIds: string[] = []

  const context = await resolveUoaTeamContext(client, {
    displayName: 'Alice Example',
    email: 'alice@example.com',
    existingUserId: aliceId,
    expectedLocalOrganizationId: bearerOrgId,
    recoveryLinkClaim: async (_tx, targetOrganizationId) => {
      claimedOrgIds.push(targetOrganizationId)
    },
    team: {
      activeOrgId: 'uoa-org-target',
      activeTeamId: 'ws-target',
      teamIds: ['ws-target'],
      teamRoles: {},
    },
  })

  assert.ok(context)
  assert.equal(context.userId, aliceId)
  // The context is scoped to the freshly materialized TARGET org, not the
  // bearer's source-org claim.
  assert.notEqual(context.organizationId, bearerOrgId)
  const targetOrg = state.orgs.find((org) => org.externalOrgId === 'uoa-org-target')
  assert.ok(targetOrg)
  assert.equal(context.organizationId, targetOrg!.id)
  assert.deepEqual(claimedOrgIds, [targetOrg!.id])
  // First materializer of the brand-new org owns it (UOA sent no org_role),
  // and the org's default policies were seeded.
  assert.equal(context.orgRole, 'owner')
  assert.equal(state.calls.includes('policyRule.createMany'), true)
  // Its project's first board carries its ticket types from the start.
  assert.equal(state.calls.includes('taskType.createMany'), true)
})

test('recovery fails closed for a missing principal with zero membership writes', async () => {
  const orgId = randomUUID()
  const projectId = randomUUID()
  const teamId = randomUUID()
  const { client, state } = makeFake({
    organizationId: orgId,
    teams: [{
      id: teamId,
      externalOrgId: 'uoa-org-1',
      externalTeamId: 'ws-target',
      projectId,
    }],
    users: [],
  })
  state.projects.push({ id: projectId, organizationId: orgId })

  const context = await resolveUoaTeamContext(client, {
    displayName: 'Ghost User',
    email: 'ghost@example.com',
    existingUserId: randomUUID(),
    expectedLocalOrganizationId: orgId,
    team: team('ws-target'),
  })

  assert.equal(context, null)
  assert.equal(state.orgMembers.length, 0)
  assert.equal(state.teamMembers.length, 0)
  assert.equal(state.projectMembers.length, 0)
  assert.equal(state.calls.includes('user.findUnique:email'), false)
  assert.equal(state.calls.includes('user.create'), false)
})

test('recovery never bootstraps when the shared organization is missing', async () => {
  const { client, state } = makeFake({ organizationId: '' })
  state.orgs.length = 0

  const context = await resolveUoaTeamContext(client, {
    displayName: 'Alice Example',
    email: 'alice@example.com',
    existingUserId: randomUUID(),
    expectedLocalOrganizationId: randomUUID(),
    team: team('ws-target'),
  })

  assert.equal(context, null)
  // No ambient organization probe at all: recovery's org comes only from the
  // bearer's claim, so a missing-organization database is never consulted.
  assert.equal(state.calls.includes('organization.findFirst'), false)
  assert.equal(state.calls.includes('user.findUnique:email'), false)
  assert.equal(state.calls.includes('user.create'), false)
  assert.equal(state.calls.includes('team.create'), false)
})

test('the conditional claim runs BEFORE the target existing-or-create branch', async () => {
  // The fence is the seam between the team advisory lock and any
  // target materialization: a refusing claim must abort before even the
  // bound-team probe runs, so a racy recovery leaves zero shared rows. The
  // claim fails with the REAL fence error contract — the same
  // UoaRecoveryAccountLinkError the route maps to a 401 identity refusal.
  const orgId = randomUUID()
  const aliceId = randomUUID()
  const { client, state } = makeFake({
    organizationId: orgId,
    organizationExternalOrgId: 'uoa-org-1',
    users: [{
      id: aliceId,
      uoaSub: 'subject-alice',
    }],
  })

  const refusal = new UoaRecoveryAccountLinkError(
    'The Nessie account link changed while the recovery was completing.',
  )
  await assert.rejects(
    resolveUoaTeamContext(client, {
      displayName: 'Alice Example',
      email: 'alice@example.com',
      existingUserId: aliceId,
      expectedLocalOrganizationId: orgId,
      recoveryLinkClaim: async () => {
        throw refusal
      },
      team: team('ws-target'),
    }),
    (error: unknown) => {
      assert.ok(error instanceof UoaRecoveryAccountLinkError)
      assert.equal(error, refusal)
      assert.equal(
        (error as Error).message,
        'The Nessie account link changed while the recovery was completing.',
      )
      return true
    },
  )

  // The team advisory lock and the exact-principal read happened; the
  // target branch and every write model never ran.
  assert.equal(state.calls.includes('$queryRaw'), true)
  assert.equal(state.calls.includes('user.findUnique:id'), true)
  assert.equal(state.calls.includes('team.findUnique'), false)
  assert.equal(state.calls.includes('team.create'), false)
  assert.equal(state.calls.includes('project.create'), false)
  assert.equal(state.calls.includes('board.create'), false)
  assert.equal(state.calls.includes('channel.create'), false)
  assert.equal(state.orgMembers.length, 0)
  assert.equal(state.teamMembers.length, 0)
  assert.equal(state.projectMembers.length, 0)
  assert.equal(state.channelMembers.length, 0)
})

test('a refusing claim leaves no shared target rows behind for a NEW team', async () => {
  // Regression for the pre-refactor shape, where resolveTeamTarget ran
  // in its own transaction BEFORE the principal fence: a refused claim would
  // have left the auto-provisioned project/team/channel committed. Now the
  // claim precedes that branch inside the one recovery transaction.
  const orgId = randomUUID()
  const aliceId = randomUUID()
  const { client, state } = makeFake({
    organizationId: orgId,
    organizationExternalOrgId: 'uoa-org-1',
    users: [{
      id: aliceId,
      uoaSub: 'subject-alice',
    }],
  })

  await assert.rejects(
    resolveUoaTeamContext(client, {
      displayName: 'Alice Example',
      email: 'alice@example.com',
      existingUserId: aliceId,
      expectedLocalOrganizationId: orgId,
      recoveryLinkClaim: async () => {
        throw new Error('claim refused')
      },
      team: team('ws-new'),
    }),
    /claim refused/,
  )
  assert.equal(state.projects.length, 0)
  assert.equal(state.teams.length, 0)
  assert.equal(state.channels.length, 0)
})

test('a mismatch between the claim org and the resolved org is impossible by construction', async () => {
  // There is no ambient org resolution on the recovery path: the resolver
  // hands the claim the exact TARGET org it resolved from the team
  // claim's external org id, so the successful context can never report a
  // different org than the fence claimed under.
  const orgId = randomUUID()
  const aliceId = randomUUID()
  const projectId = randomUUID()
  const teamId = randomUUID()
  const { client, state } = makeFake({
    organizationId: orgId,
    organizationExternalOrgId: 'uoa-org-1',
    teams: [{
      id: teamId,
      externalOrgId: 'uoa-org-1',
      externalTeamId: 'ws-target',
      projectId,
    }],
    users: [{
      id: aliceId,
      uoaSub: 'subject-alice',
    }],
  })
  state.projects.push({ id: projectId, organizationId: orgId })
  let claimedOrg: string | null = null

  const context = await resolveUoaTeamContext(client, {
    displayName: 'Alice Example',
    email: 'alice@example.com',
    existingUserId: aliceId,
    expectedLocalOrganizationId: orgId,
    recoveryLinkClaim: async (_tx, targetOrganizationId) => {
      claimedOrg = targetOrganizationId
    },
    team: team('ws-target'),
  })

  assert.ok(context)
  assert.equal(claimedOrg, orgId)
  assert.equal(context.organizationId, orgId)
  assert.equal(state.calls.includes('organization.findFirst'), false)
})
