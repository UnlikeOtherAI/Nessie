import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { ExternalAuthTeam } from '../src/services/identity-display.js'
import { UoaRecoveryAccountLinkError } from '../src/services/uoa-recovery-link.js'
import { makeFake } from './fixtures/team-context-recovery-prisma.js'
import { resolveUoaTeamContext } from '../src/services/team-context.js'

/**
 * Focused coverage for the account-bound recovery seam in
 * resolveUoaTeamContext: `existingUserId` locks and reuses exactly that
 * local principal — never an email lookup, never a user create/update, never
 * a remap. The same UOA subject whose email changed keeps their existing
 * local id; a missing principal fails closed with zero membership writes.
 */

const team = (activeTeamId: string): ExternalAuthTeam => ({
  activeOrgId: 'uoa-org-1',
  orgRole: 'member',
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
      uoaSub: 'uoa-alice',
      email: null,
      displayName: null,
      avatarUrl: null,
    }],
  })
  state.projects.push({ id: projectId, organizationId: orgId })

  const context = await resolveUoaTeamContext(client, {
    displayName: 'Alice Example',
    // UOA reports a CHANGED email for the same subject; recovery must not
    // touch it.
    email: 'alice-renamed@example.com',
    existingUserId: aliceId,
    uoaSub: 'uoa-alice',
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
  // UOA memberships remain canonical; Nessie retains no second authority.
  assert.equal(state.orgMembers.length, 0)
  assert.equal(state.teamMembers.length, 0)
  assert.equal(state.projectMembers.length, 0)
})

test('a cross-org recovery materializes the TARGET org and claims ITS link', async () => {
  // A team-switch reauthorization can legitimately land in a UOA
  // organisation the user has never entered locally: the recovery creates the
  // Organization, hands ITS id to the link claim (which creates the link
  // there, like a first login). Its role comes only from UOA's explicit claim.
  const bearerOrgId = randomUUID()
  const aliceId = randomUUID()
  const { client, state } = makeFake({
    organizationId: bearerOrgId,
    organizationExternalOrgId: 'uoa-org-source',
    users: [{
      id: aliceId,
      uoaSub: 'uoa-alice',
      email: null,
      displayName: null,
      avatarUrl: null,
    }],
  })
  const claimedOrgIds: string[] = []

  const context = await resolveUoaTeamContext(client, {
    displayName: 'Alice Example',
    email: 'alice@example.com',
    existingUserId: aliceId,
    uoaSub: 'uoa-alice',
    expectedLocalOrganizationId: bearerOrgId,
    recoveryLinkClaim: async (_tx, targetOrganizationId) => {
      claimedOrgIds.push(targetOrganizationId)
    },
    team: {
      activeOrgId: 'uoa-org-target',
      activeTeamId: 'ws-target',
      teamIds: ['ws-target'],
      orgRole: 'member',
      teamRoles: { 'ws-target': 'member' },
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
  // Creating a local reference cannot promote UOA's member to an owner.
  assert.equal(context.orgRole, 'member')
  assert.equal(state.orgMembers.length, 0)
  assert.equal(state.teamMembers.length, 0)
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
      uoaSub: 'uoa-alice',
      email: null,
      displayName: null,
      avatarUrl: null,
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
    uoaSub: 'uoa-alice',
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
      uoaSub: 'uoa-alice',
      email: null,
      displayName: null,
      avatarUrl: null,
    }],
  })

  await assert.rejects(
    resolveUoaTeamContext(client, {
      displayName: 'Alice Example',
      email: 'alice@example.com',
      existingUserId: aliceId,
    uoaSub: 'uoa-alice',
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
      uoaSub: 'uoa-alice',
      email: null,
      displayName: null,
      avatarUrl: null,
    }],
  })
  state.projects.push({ id: projectId, organizationId: orgId })
  let claimedOrg: string | null = null

  const context = await resolveUoaTeamContext(client, {
    displayName: 'Alice Example',
    email: 'alice@example.com',
    existingUserId: aliceId,
    uoaSub: 'uoa-alice',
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
