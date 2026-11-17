import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { agentInTeamWhere, buildAgentVisibilityWhere, buildVisibleAgentWhere } from '@nessie/db'

import { buildAgentEntitlementWhere, listAgentsForUser, prepareAgentEntitlementScope } from '../src/agent-list.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const userId = '00000000-0000-4000-8000-000000000002'
const teamId = '00000000-0000-4000-8000-000000000003'

const listWhere = async (includeUnbound: boolean, includeSystemManaged: boolean) => {
  const calls: Array<{ where: unknown }> = []
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    agent: {
      findMany: async (input: { where: unknown }) => {
        calls.push(input)
        // This predicate-only fake has no returned agents, so no activity delegates are reached.
        return []
      },
    },
  } as unknown as PrismaClient

  await listAgentsForUser(prisma, userId, organizationId, teamId, includeUnbound, includeSystemManaged)
  return calls[0]?.where
}

test('the ordinary agent list composes the shared audience under one set of common fences', async () => {
  assert.deepEqual(await listWhere(false, false), {
    AND: [buildAgentVisibilityWhere({ organizationId, userId })],
    deletedAt: null,
    organizationId,
    OR: [{ systemManaged: false,
      AND: (buildVisibleAgentWhere({ organizationId, teamId, userId }).AND as unknown[]).slice(0, 2) }],
  })
})

test('scope=all adds the whole system tier without widening the ordinary tier', async () => {
  // Deliberately NOT channel-gated: a global agent is app-provided, holds no
  // tenant secrets, and its per-user home DM does not exist until that person's
  // next login — so gating the tier on a binding made the Agent Designer
  // invisible to everyone, the unreachable-capability defect. The ordinary
  // (non-system) arm is untouched, and per-agent reads still 404 on these rows.
  assert.deepEqual(await listWhere(false, true), {
    AND: [buildAgentVisibilityWhere({ organizationId, userId })],
    deletedAt: null,
    organizationId,
    OR: [
      { systemManaged: false,
        AND: (buildVisibleAgentWhere({ organizationId, teamId, userId }).AND as unknown[]).slice(0, 2) },
      { organizationId, systemManaged: true },
    ],
  })
})

test('an owner’s widening arms never reach past a deletion', async () => {
  // A deleted agent loses its bindings, so the owner's unbound arm alone would
  // match it; the exclusion sits beside the arms, over all of them. The arm
  // reaches every agent of the selected team, bound or not, and no other.
  const where = await listWhere(true, true) as { deletedAt?: unknown; OR: unknown[] }
  assert.equal(where.deletedAt, null)
  assert.deepEqual(where.OR, [
    { systemManaged: false, AND: [agentInTeamWhere(teamId)] },
    { organizationId, systemManaged: true },
  ])
})

test('a verified reader prepares one exact-team scope without consuming authority again', async () => {
  const prisma = {} as PrismaClient // Any IO is a failure: this scope was verified by the caller.
  const scope = { organizationId, userId, teamId, includeUnbound: false }
  const live = { kind: 'uoa' as const, organizationId, userId, organizationRole: 'admin',
    teamIds: [teamId], teamRoles: { external: 'admin' } }
  const prepared = await prepareAgentEntitlementScope(prisma, scope, live)
  assert.ok(prepared)
  assert.equal(prepared.includeUnbound, true)
  const predicate = JSON.stringify(buildAgentEntitlementWhere(prepared))
  assert.ok(!predicate.includes('organizationMembers'), 'UOA authority never falls back to local membership')
  for (const other of [{ ...live, organizationId: 'other' }, { ...live, userId: 'other' },
    { ...live, teamIds: [] }, { kind: 'denied' as const }]) {
    assert.equal(await prepareAgentEntitlementScope(prisma, scope, other), null)
  }
})
