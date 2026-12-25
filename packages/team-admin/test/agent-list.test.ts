import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { agentInTeamWhere, buildAgentVisibilityWhere, buildVisibleAgentWhere } from '@nessie/db'

import { listAgentsForUser } from '../src/agent-list.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const userId = '00000000-0000-4000-8000-000000000002'
const teamId = '00000000-0000-4000-8000-000000000003'

const listWhere = async (includeUnbound: boolean, includeSystemManaged: boolean) => {
  const calls: Array<{ where: unknown }> = []
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    // Nobody here has agent rules (docs/standards/member-agent-rules.md).
    scopedSetting: { findMany: async () => [], findFirst: async () => null },
    agent: {
      findMany: async (input: { where: unknown }) => {
        calls.push(input)
        return []
      },
    },
  } as unknown as PrismaClient

  await listAgentsForUser(prisma, userId, organizationId, teamId, includeUnbound, includeSystemManaged)
  return calls[0]?.where
}

test('the ordinary agent list keeps the shared non-system visibility fragment intact', async () => {
  assert.deepEqual(await listWhere(false, false), {
    AND: [buildAgentVisibilityWhere({ organizationId, userId })],
    deletedAt: null,
    organizationId,
    siteAgentInstallation: { isNot: { conversationEnabled: false } },
    OR: [buildVisibleAgentWhere({ organizationId, teamId, userId })],
  })
})

// Nessie Support is reachable only from a support conversation.
const visibleSystemTier = {
  organizationId, systemManaged: true,
  OR: [{ systemSlug: null }, { systemSlug: { not: 'nessie-support' } }],
}

test('scope=all adds system agents except Nessie Support without widening the ordinary tier', async () => {
  // Deliberately NOT channel-gated: a global agent is app-provided, holds no
  // tenant secrets, and its per-user home DM does not exist until that person's
  // next login — so gating the tier on a binding made the Agent Designer
  // invisible to everyone, the unreachable-capability defect. The ordinary
  // (non-system) arm is untouched, and per-agent reads still 404 on these rows.
  assert.deepEqual(await listWhere(false, true), {
    AND: [buildAgentVisibilityWhere({ organizationId, userId })],
    deletedAt: null,
    organizationId,
    siteAgentInstallation: { isNot: { conversationEnabled: false } },
    OR: [
      buildVisibleAgentWhere({ organizationId, teamId, userId }),
      visibleSystemTier,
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
    { ...buildVisibleAgentWhere({ organizationId, teamId, userId }),
      AND: [agentInTeamWhere(teamId, userId), buildAgentVisibilityWhere({ organizationId, userId })] },
    visibleSystemTier,
  ])
})
