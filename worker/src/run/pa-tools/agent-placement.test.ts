import assert from 'node:assert/strict'
import test from 'node:test'

import { agentInTeamWhere, channelInTeamWhere } from '@nessie/db'
import { runAgentBindChannelTool, runAgentListTool } from './agent-placement.js'

import {
  ORG_ID, PROJECT_ID, TEAM_ID, USER_ID, TARGET_CHANNEL_ID, AGENT_ID, buildContext, rejection,
} from './provisioning-fixture.js'

const SECOND_AGENT_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d012'

// The columns `mapAgentRecord` reads, so the tool sees the same record the
// Agents page renders.
const buildAgentRow = (input: {
  id: string
  name: string
  role: string
  channelIds: string[]
}) => ({
  agentKind: 'shared' as const,
  avatarAttachmentId: null,
  bindings: input.channelIds.map((channelId) => ({ channelId })),
  createdAt: new Date('2026-01-01T00:00:00Z'),
  delegationMode: 'none' as const,
  effort: 'medium' as const,
  id: input.id,
  messages: [],
  model: null,
  name: input.name,
  parentAgentId: null,
  provider: null,
  role: input.role,
  runs: [],
  status: 'idle' as const,
  surfacePolicy: 'shared' as const,
  systemManaged: false,
  systemPrompt: null,
  todosEnabled: false,
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  visibility: 'team' as const,
})

test('agent_list gives a member the agents they may see, with the ids bind and trigger need', async () => {
  const queries: Array<Record<string, unknown>> = []
  const context = buildContext('member', {
    agent: {
      findMany: async (args: Record<string, unknown>) => {
        queries.push(args)
        return [
          buildAgentRow({
            channelIds: [TARGET_CHANNEL_ID],
            id: AGENT_ID,
            name: 'Hardware Watch',
            role: 'monitor',
          }),
        ]
      },
    },
    channel: {
      findMany: async () => [{
        id: TARGET_CHANNEL_ID, label: 'ops', slug: 'ops', type: 'standard', visibility: 'public',
        project: { id: PROJECT_ID, name: 'Nessie', channelRoot: false },
      }],
    },
  })

  const result = await runAgentListTool(context, {})

  // A member reaches an agent through a channel they can see it in, or because
  // they steward it. `agent_list` carries the complete shared document/agent
  // predicate rather than extracting its OR arms, so reachability is nested
  // under the shared visibility fragment.
  const where = queries[0]?.where as {
    AND: Array<Record<string, unknown>>
    OR: Array<{ AND?: Array<{ OR?: Array<Record<string, unknown>> }> }>
    organizationId: string
  }
  assert.equal(where.organizationId, ORG_ID)
  assert.deepEqual(where.AND, [{
    OR: [
      { visibility: 'team' },
      {
        visibility: 'private',
        ownerMembership: { deactivatedAt: null },
        ownerUserId: USER_ID,
        parentAgentId: null,
      },
    ],
  }])
  assert.equal(where.OR.length, 1)
  // The run's team comes first, before every reach arm.
  assert.deepEqual(where.OR[0]?.AND?.[0], agentInTeamWhere(TEAM_ID))
  const reachability = where.OR[0]?.AND?.[1]?.OR ?? []
  assert.deepEqual(
    (reachability[0] as { bindings: { some: { channel: unknown } } }).bindings.some.channel,
    {
      organizationId: ORG_ID,
      ...channelInTeamWhere(TEAM_ID),
      OR: [{ visibility: 'public' }, { members: { some: { userId: USER_ID } } }],
    },
  )
  // Ownership widens by pointer equality, so it carries the live-membership
  // join and excludes spawned subtask children.
  assert.deepEqual(reachability[1], {
    ownerMembership: { deactivatedAt: null },
    ownerUserId: USER_ID,
    parentAgentId: null,
  })
  assert.equal(
    reachability.some((branch) => 'bindings' in branch && 'none' in (branch.bindings as object)),
    false,
    'a member must not get the owner-only unbound branch',
  )

  // Each row is links a person can be handed; the ids bind and trigger take
  // are their last segments, and no raw `key=<uuid>` is left.
  assert.match(result.outputPreview, /Agents \(1\)/)
  assert.equal(
    result.outputPreview.split('\n')[1],
    `- [Hardware Watch](/admin/agents/${AGENT_ID}) | role=monitor | [#Nessie/ops](/channels/${TARGET_CHANNEL_ID})`,
  )
  assert.doesNotMatch(result.outputPreview, /agentId=|channelId=/)
})

test('agent_list gives an owner unbound agents too, and narrows on a named one', async () => {
  const queries: Array<Record<string, unknown>> = []
  const context = buildContext('owner', {
    agent: {
      findMany: async (args: Record<string, unknown>) => {
        queries.push(args)
        return [
          buildAgentRow({
            channelIds: [],
            id: AGENT_ID,
            name: 'Hardware Watch',
            role: 'monitor',
          }),
          buildAgentRow({
            channelIds: [],
            id: SECOND_AGENT_ID,
            name: 'Release Reporter',
            role: 'writer',
          }),
        ]
      },
    },
    channel: { findMany: async () => [] },
  })

  const result = await runAgentListTool(context, { query: 'hardware' })

  const where = queries[0]?.where as {
    OR: Array<{ AND?: Array<{ OR?: Array<Record<string, unknown>> }> } & Record<string, unknown>>
  }
  // The owner retains the exact shared channel/stewardship branches and gets
  // one additional route: every agent of the run's team, bound or not.
  assert.ok(
    where.OR.some(
      (branch) => JSON.stringify(branch) === JSON.stringify({ systemManaged: false, AND: [agentInTeamWhere(TEAM_ID)] }),
    ),
    'an owner still reaches unbound agents of the team',
  )
  assert.ok(
    (where.OR[0]?.AND?.[1]?.OR ?? []).some((branch) =>
      (branch as { ownerUserId?: string }).ownerUserId === USER_ID,
    ),
    'the ownership branch is present for an owner too',
  )

  assert.match(result.outputPreview, /Agents \(1\)/)
  assert.match(
    result.outputPreview,
    new RegExp(`^- \\[Hardware Watch\\]\\(/admin/agents/${AGENT_ID}\\) \\| role=monitor \\| not in any visible channel$`, 'm'),
  )
  assert.doesNotMatch(result.outputPreview, /Release Reporter/)
})

test('agent_bind_channel refuses a non-manager and never writes a binding', async () => {
  let upserts = 0
  const context = buildContext('member', {
    channel: {
      findUnique: async () => ({
        systemChannelType: null,
        type: 'standard',
        organizationId: ORG_ID,
        // A standard room is never stored `private` after the visibility
        // backfill; `protected` is the non-public value it moved to.
        visibility: 'protected',
        members: [{ id: 'membership-1' }],
      }),
    },
    agentBinding: {
      upsert: async () => {
        upserts += 1
        return {}
      },
    },
  })

  const message = await rejection(
    runAgentBindChannelTool(context, {
      agentId: AGENT_ID,
      channelId: TARGET_CHANNEL_ID,
    }),
  )

  assert.match(message, /Only an organisation owner or admin can bind an agent to a channel/)
  assert.match(message, /your role is "member"/)
  assert.equal(upserts, 0)
})

test('agent_bind_channel refuses the Personal Assistant DM even for an owner', async () => {
  let upserts = 0
  const context = buildContext('owner', {
    channel: {
      findUnique: async () => ({
        systemChannelType: 'personal_assistant',
        type: 'dm',
        organizationId: ORG_ID,
        visibility: 'private',
        members: [{ id: 'membership-1' }],
      }),
    },
    agentBinding: {
      upsert: async () => {
        upserts += 1
        return {}
      },
    },
  })

  const message = await rejection(
    runAgentBindChannelTool(context, {
      agentId: AGENT_ID,
      channelId: TARGET_CHANNEL_ID,
    }),
  )

  assert.match(message, /cannot be bound to a system-managed conversation/)
  assert.equal(upserts, 0)
})

test('agent_bind_channel honours an explicit policy deny for an owner', async () => {
  let upserts = 0
  const context = buildContext('owner', {
    channel: {
      findUnique: async () => ({
        systemChannelType: null,
        type: 'standard',
        organizationId: ORG_ID,
        // A standard room is never stored `private` after the visibility
        // backfill; `protected` is the non-public value it moved to.
        visibility: 'protected',
        members: [{ id: 'membership-1' }],
      }),
    },
    $queryRaw: async () => [
      {
        action: 'bind',
        actorId: '*',
        actorType: 'role',
        conditions: null,
        effect: 'deny',
        id: 'rule-1',
        priority: 0,
        resourceType: 'agent',
        scope: 'organization',
        scopeId: ORG_ID,
      },
    ],
    agentBinding: {
      upsert: async () => {
        upserts += 1
        return {}
      },
    },
  })

  const message = await rejection(
    runAgentBindChannelTool(context, {
      agentId: AGENT_ID,
      channelId: TARGET_CHANNEL_ID,
    }),
  )

  assert.match(message, /denied by policy: EXPLICIT_DENY/)
  assert.equal(upserts, 0)
})
