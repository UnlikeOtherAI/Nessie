import assert from 'node:assert/strict'
import test from 'node:test'

import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import {
  AGENT_ID,
  ORG_ID,
  PROJECT_ID,
  TARGET_CHANNEL_ID,
  TEAM_ID,
  THREAD_ID,
  USER_ID,
  UOA_IDENTITY,
  buildContext,
  rejection,
  runAgentBindChannelTool,
  runAgentTriggerCreateTool,
} from './provisioning.test-support.js'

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
    }, 'deny'),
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

test('agent_trigger_create refuses a non-manager before touching the agent', async () => {
  let agentReads = 0
  const context = buildContext('member', {
    agent: {
      count: async () => {
        agentReads += 1
        return 1
      },
    },
  })

  const message = await rejection(
    runAgentTriggerCreateTool(context, {
      agentId: AGENT_ID,
      type: 'manual',
      targetChannelId: TARGET_CHANNEL_ID,
    }),
  )

  assert.match(message, /Only an organisation owner or admin can create a trigger on an agent/)
  assert.equal(agentReads, 0)
})

test('agent_trigger_create preserves an admin creator and their UOA team in launchOrigin', async () => {
  const created: Array<Record<string, unknown>> = []
  const context = buildContext(
    'admin',
    {
      agent: {
        count: async () => 1,
        // One superset row: `createAgentTrigger` selects `systemSlug` to
        // refuse a global-agent target, the output names the agent.
        findUnique: async () => ({
          id: AGENT_ID,
          agentKind: 'shared',
          name: 'Hardware Watch',
          organizationId: ORG_ID,
          systemSlug: null,
          visibility: 'team',
        }),
      },
      // The room the trigger posts into, named in the output.
      channel: { findFirst: async () => ({ id: TARGET_CHANNEL_ID, label: 'ops', type: 'standard', visibility: 'public' }) },
      team: { findFirst: async () => ({ id: TEAM_ID }) },
      agentBinding: { findFirst: async () => ({ id: 'binding-1' }) },
      thread: { findFirst: async () => ({ id: THREAD_ID }) },
      agentTrigger: {
        create: async (input: { data: Record<string, unknown> }) => {
          created.push(input.data)
          return {
            agentId: AGENT_ID,
            config: input.data.config,
            createdAt: new Date('2026-01-01T00:00:00Z'),
            description: null,
            enabled: true,
            id: '4f7d1c00-0e64-4d10-a517-0d0b69c1d010',
            lastFiredAt: null,
            name: 'Daily digest',
            nextRunAt: input.data.nextRunAt as Date,
            status: 'active',
            targetChannelId: TARGET_CHANNEL_ID,
            targetThreadId: THREAD_ID,
            type: 'scheduled',
            updatedAt: new Date('2026-01-01T00:00:00Z'),
            workflowInstallationId: null,
          }
        },
      },
    },
    { uoaIdentity: true },
  )

  const result = await runAgentTriggerCreateTool(context, {
    agentId: AGENT_ID,
    type: 'scheduled',
    name: 'Daily digest',
    config: { cron: '0 9 * * *', timezone: 'UTC', prompt: 'Summarise yesterday' },
    targetChannelId: TARGET_CHANNEL_ID,
  })

  assert.equal(created.length, 1)
  const config = created[0]?.config as Record<string, unknown>
  assert.equal(config.createdByUserId, USER_ID)
  assert.deepEqual(config.launchOrigin, {
    organizationId: ORG_ID,
    projectId: PROJECT_ID,
    teamId: TEAM_ID,
    uoaIdentity: UOA_IDENTITY,
    userId: USER_ID,
  })
  assert.ok(created[0]?.nextRunAt instanceof Date)
  // The trigger, the agent it fires and the room it posts into, as links; the
  // triggerId agent_trigger_update takes is the first link's last segment.
  const [headline, detail] = result.outputPreview.split('\n')
  assert.equal(
    headline,
    'Created scheduled trigger [Daily digest](/admin/automations/triggers/4f7d1c00-0e64-4d10-a517-0d0b69c1d010)'
    + ` for [Hardware Watch](/admin/agents/${AGENT_ID})`,
  )
  assert.match(
    detail ?? '',
    new RegExp(`^status=active \\| next run .+ \\| posts into \\[#ops\\]\\(/channels/${TARGET_CHANNEL_ID}\\)$`),
  )
  assert.doesNotMatch(result.outputPreview, /triggerId=|channelId=|agentId=/)
})

test('agent_trigger_create links a trigger without a name by its type', async () => {
  const context = buildContext('owner', {
    agent: {
      count: async () => 1,
      findUnique: async () => ({
        agentKind: 'shared',
        id: AGENT_ID,
        name: 'Hardware Watch',
        organizationId: ORG_ID,
        systemSlug: null,
        visibility: 'team',
      }),
    },
    channel: { findFirst: async () => ({ id: TARGET_CHANNEL_ID, label: 'ops', type: 'standard', visibility: 'public' }) },
    agentBinding: { findFirst: async () => ({ id: 'binding-1' }) },
    thread: { findFirst: async () => ({ id: THREAD_ID }) },
    agentTrigger: {
      create: async (input: { data: Record<string, unknown> }) => ({
        agentId: AGENT_ID,
        config: input.data.config,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        description: null,
        enabled: true,
        id: '4f7d1c00-0e64-4d10-a517-0d0b69c1d013',
        lastFiredAt: null,
        name: null,
        nextRunAt: null,
        status: 'active',
        targetChannelId: TARGET_CHANNEL_ID,
        targetThreadId: THREAD_ID,
        type: 'manual',
        updatedAt: new Date('2026-01-01T00:00:00Z'),
        workflowInstallationId: null,
      }),
    },
  })

  const result = await runAgentTriggerCreateTool(context, {
    agentId: AGENT_ID,
    type: 'manual',
    targetChannelId: TARGET_CHANNEL_ID,
    config: { prompt: 'Do the thing' },
  })

  assert.equal(
    result.outputPreview,
    'Created [manual trigger](/admin/automations/triggers/4f7d1c00-0e64-4d10-a517-0d0b69c1d013)'
    + ` for [Hardware Watch](/admin/agents/${AGENT_ID})\n`
    + `status=active | posts into [#ops](/channels/${TARGET_CHANNEL_ID})`,
  )
})

// `createAgentTrigger` checks only that the agent is bound to the room, and
// resolves a thread's room server-side; nothing there asks whether the caller
// can see it. So the room's name is read through the caller's own channel
// visibility: an owner outside a private room gets a link without its name and
// no stamp, and a room they are in is named and stamped as agent_list would.
test('agent_trigger_create names, and stamps, only a room the caller can see', async () => {
  const run = async (room: { id: string; label: string; type: string; visibility: string } | null) => {
    const sink = createConsumedSourceSink()
    const lookups: unknown[] = []
    const context = {
      ...buildContext('owner', {
        agent: {
          count: async () => 1,
          findUnique: async () => ({
            agentKind: 'shared',
            id: AGENT_ID,
            name: 'Hardware Watch',
            organizationId: ORG_ID,
            systemSlug: null,
            visibility: 'team',
          }),
        },
        channel: {
          findFirst: async (input: { where: unknown }) => {
            lookups.push(input.where)
            return room
          },
        },
        agentBinding: { findFirst: async () => ({ id: 'binding-1' }) },
        // Only a thread is named; its room is resolved server-side.
        thread: {
          findFirst: async () => ({ id: THREAD_ID }),
          findUnique: async () => ({ channelId: TARGET_CHANNEL_ID }),
        },
        agentTrigger: {
          create: async (input: { data: Record<string, unknown> }) => ({
            agentId: AGENT_ID,
            config: input.data.config,
            createdAt: new Date('2026-01-01T00:00:00Z'),
            description: null,
            enabled: true,
            id: '4f7d1c00-0e64-4d10-a517-0d0b69c1d014',
            lastFiredAt: null,
            name: null,
            nextRunAt: null,
            status: 'active',
            targetChannelId: TARGET_CHANNEL_ID,
            targetThreadId: THREAD_ID,
            type: 'manual',
            updatedAt: new Date('2026-01-01T00:00:00Z'),
            workflowInstallationId: null,
          }),
        },
      }),
      consumedSources: sink,
    } as BuiltinToolRuntimeContext
    const result = await runAgentTriggerCreateTool(context, {
      agentId: AGENT_ID,
      config: { prompt: 'Do the thing' },
      targetThreadId: THREAD_ID,
      type: 'manual',
    })
    return { detail: result.outputPreview.split('\n')[1], lookups, scopes: sink.list() }
  }

  const unseen = await run(null)
  assert.equal(unseen.detail, `status=active | posts into [#channel](/channels/${TARGET_CHANNEL_ID})`)
  assert.deepEqual(unseen.scopes, [], 'a room the caller cannot see stamps nothing')
  assert.deepEqual(unseen.lookups, [{
    AND: [
      {
        OR: [{ visibility: 'public' }, { members: { some: { userId: USER_ID } } }],
        deletedAt: null,
        organizationId: ORG_ID,
      },
      { id: TARGET_CHANNEL_ID },
    ],
  }])

  const seen = await run({ id: TARGET_CHANNEL_ID, label: 'leadership', type: 'standard', visibility: 'protected' })
  assert.equal(seen.detail, `status=active | posts into [#leadership](/channels/${TARGET_CHANNEL_ID})`)
  assert.deepEqual(seen.scopes, [{ scopeId: TARGET_CHANNEL_ID, scopeType: 'channel' }])
})

test('agent_trigger_create keeps a caller-supplied launchOrigin out of the stored config', async () => {
  const created: Array<Record<string, unknown>> = []
  const context = buildContext('owner', {
    agent: {
      count: async () => 1,
      findUnique: async () => ({
        id: AGENT_ID,
        agentKind: 'shared',
        name: 'Hardware Watch',
        organizationId: ORG_ID,
        systemSlug: null,
        visibility: 'team',
      }),
    },
    channel: { findFirst: async () => ({ id: TARGET_CHANNEL_ID, label: 'ops', type: 'standard', visibility: 'public' }) },
    agentBinding: { findFirst: async () => ({ id: 'binding-1' }) },
    thread: { findFirst: async () => ({ id: THREAD_ID }) },
    agentTrigger: {
      create: async (input: { data: Record<string, unknown> }) => {
        created.push(input.data)
        return {
          agentId: AGENT_ID,
          config: input.data.config,
          createdAt: new Date('2026-01-01T00:00:00Z'),
          description: null,
          enabled: true,
          id: '4f7d1c00-0e64-4d10-a517-0d0b69c1d011',
          lastFiredAt: null,
          name: null,
          nextRunAt: null,
          status: 'active',
          targetChannelId: TARGET_CHANNEL_ID,
          targetThreadId: THREAD_ID,
          type: 'manual',
          updatedAt: new Date('2026-01-01T00:00:00Z'),
          workflowInstallationId: null,
        }
      },
    },
  })

  await runAgentTriggerCreateTool(context, {
    agentId: AGENT_ID,
    type: 'manual',
    targetChannelId: TARGET_CHANNEL_ID,
    config: {
      prompt: 'Do the thing',
      // A model-authored config must not be able to claim who a future run acts as.
      launchOrigin: { organizationId: ORG_ID, teamId: TEAM_ID, userId: USER_ID },
      createdByUserId: USER_ID,
    },
  })

  // The only identity key stored is the server's own authorship stamp, taken
  // from the acting member rather than the model's config. It grants nothing:
  // a manual fire still runs as the agent.
  const config = created[0]?.config as Record<string, unknown>
  assert.deepEqual(config, { authorUserId: USER_ID, prompt: 'Do the thing' })
})
