import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import {
  buildAgentVisibilityWhere,
  buildOwnedAgentWhere,
  buildTeamReadableAgentWhere,
  buildVisibleAgentWhere,
  listVisibleAgentIdsForUser,
  memberConversationAgentWhere,
} from '../src/agent-visibility.js'
import { agentInTeamWhere, channelInTeamWhere, NO_SELECTED_TEAM_ID } from '../src/team-scope.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const userId = '00000000-0000-4000-8000-000000000002'
const teamId = '00000000-0000-4000-8000-000000000004'

test('buildVisibleAgentWhere centralizes channel reach, live stewardship, and private visibility', () => {
  assert.deepEqual(buildVisibleAgentWhere({ organizationId, teamId, userId }), {
    organizationId,
    systemManaged: false,
    siteAgentInstallation: { isNot: { conversationEnabled: false } },
    // A soft-deleted agent is excluded for everybody, owner included. The row
    // survives for audit history; every capability it had was revoked by
    // `DELETE /api/v1/agents/:agentId`, and this is what keeps it out of the list
    // — and, through `knowledge-space-visibility.ts`, out of knowledge reads.
    deletedAt: null,
    AND: [
      // The selected team before every arm (docs/standards/team-model.md).
      agentInTeamWhere(teamId, userId),
      {
        OR: [
          {
            bindings: {
              some: {
                channel: {
                  organizationId,
                  ...channelInTeamWhere(teamId, userId),
                  OR: [
                    { visibility: 'public' },
                    { members: { some: { userId } } },
                  ],
                },
              },
            },
          },
          buildOwnedAgentWhere({ organizationId, userId }),
          // Opened to the team's people: the switch is the doorway, no room needed.
          memberConversationAgentWhere(),
        ],
      },
      buildAgentVisibilityWhere({ organizationId, userId }),
    ],
  })
})

test('a run tells the whole team only about agents working in a public room, opened or not', () => {
  const doorways = (buildTeamReadableAgentWhere({ organizationId, teamId }).AND?.[1] as { OR: unknown[] }).OR
  assert.equal(doorways.length, 1)
  assert.ok(!JSON.stringify(doorways).includes('memberConversations'))
})

test('a viewer with no selected team sees no agent at all', () => {
  const where = buildVisibleAgentWhere({ organizationId, teamId: null, userId })
  assert.deepEqual(where.AND?.[0], agentInTeamWhere(NO_SELECTED_TEAM_ID, userId))
})

test('a fresh UOA owner keeps unbound and directly granted agent reach', () => {
  const where = buildVisibleAgentWhere({
    organizationId,
    teamId,
    uoaMembershipVerified: true,
    userId,
  })

  const owned = where.AND?.[1]
  assert.deepEqual(owned, {
    OR: [
      {
        bindings: {
          some: {
            channel: {
              organizationId,
              ...channelInTeamWhere(teamId, userId),
              OR: [
                { visibility: 'public' },
                { members: { some: { userId } } },
              ],
            },
          },
        },
      },
      { ownerUserId: userId, parentAgentId: null },
      memberConversationAgentWhere(),
    ],
  })
})

test('a stale local owner row cannot stand in for a fresh UOA proof', () => {
  assert.deepEqual(buildOwnedAgentWhere({ organizationId, userId }), {
    ownerPrincipal: { uoaSub: null, organizationMembers: { some: { organizationId,
      deactivatedAt: null, role: { not: null } } } },
    ownerUserId: userId,
    parentAgentId: null,
  })
})

test('listVisibleAgentIdsForUser returns ids from the shared where fragment', async () => {
  const calls: unknown[] = []
  const prisma = {
    agent: {
      findMany: async (args: unknown) => {
        calls.push(args)
        return [{ id: 'agent-1' }, { id: 'agent-2' }]
      },
    },
  } as unknown as PrismaClient

  assert.deepEqual(
    await listVisibleAgentIdsForUser(prisma, { organizationId, teamId, userId }),
    ['agent-1', 'agent-2'],
  )
  assert.deepEqual(calls, [{
    select: { id: true },
    where: buildVisibleAgentWhere({ organizationId, teamId, userId }),
  }])
})

/**
 * The soft delete, stated as its own case rather than only as a key in the
 * shape above: an agent's rows are kept and it must still be invisible.
 * `buildVisibleAgentWhere` is the single predicate every agent list composes,
 * so the filter belongs here and nowhere else.
 */
test('a soft-deleted agent is filtered out of every agent read', () => {
  for (const scope of [
    { organizationId, teamId, userId },
    { organizationId, teamId, userId, includeUnbound: true },
  ]) {
    assert.equal(
      (buildVisibleAgentWhere(scope) as { deletedAt?: unknown }).deletedAt,
      null,
      JSON.stringify(scope),
    )
  }
})
