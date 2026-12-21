import assert from 'node:assert/strict'
import test from 'node:test'

import { channelInTeamWhere } from '@nessie/db'
import { parseUserId } from '@nessie/schemas'
import { assertDirectoryScope } from '../channel-scope.test-support.js'
import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { runAgentTriggerCreateTool } from './provisioning.js'

import {
  ORG_ID, PROJECT_ID, TEAM_ID, USER_ID, TARGET_CHANNEL_ID, THREAD_ID, AGENT_ID, buildContext, rejection,
} from './provisioning-fixture.js'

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

test('the Personal Assistant needs the requesting owner’s live turn to arm triggers', async () => {
  const context = buildContext('owner', {
    agent: { count: async () => assert.fail('the agent should not be queried') },
  })
  const request = { agentId: AGENT_ID, type: 'webhook', visibility: 'private', targetChannelId: TARGET_CHANNEL_ID }
  const unattended = { ...context, run: { ...context.run, interactive: false } }
  await assert.rejects(() => runAgentTriggerCreateTool(unattended, request), /only on their own turn/)

  context.actorContext = {
    ...context.actorContext,
    actor: { ...context.actorContext.actor, actorId: parseUserId('4f7d1c00-0e64-4d10-a517-0d0b69c1d119') },
    actionContext: { ...context.actorContext.actionContext, effectiveUserId: parseUserId(USER_ID) },
  }
  await assert.rejects(() => runAgentTriggerCreateTool(context, request), /requesting person’s own turn/)
})

test('a shared conversation refuses explicit and default-private trigger creation before saving', async () => {
  const agent = {
    id: AGENT_ID, agentKind: 'shared', organizationId: ORG_ID, systemSlug: null, visibility: 'team',
  }
  const context = buildContext('owner', {
    agent: { count: async () => 1, findUnique: async () => agent },
    agentTrigger: { create: async () => assert.fail('a private trigger should not be created here') },
  })
  delete context.runContext
  for (const body of [
    { type: 'webhook', visibility: 'private' },
    { type: 'interval', config: { interval_minutes: 30 } },
  ]) {
    await assert.rejects(() => runAgentTriggerCreateTool(context, {
      agentId: AGENT_ID, targetChannelId: TARGET_CHANNEL_ID, ...body,
    }), /Open your private conversation with Agent Designer/)
  }
})

test('agent_trigger_create preserves a local admin creator and selected team in launchOrigin', async () => {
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
      team: { findFirst: async () => ({ id: TEAM_ID, externalOrgId: null, externalTeamId: null,
        project: { organization: { externalOrgId: null } } }) },
      teamMember: { count: async () => 1 },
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
    new RegExp(`^status=active \\| visibility=private \\| next run .+ \\| posts into \\[#ops\\]\\(/channels/${TARGET_CHANNEL_ID}\\)$`),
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
    + `status=active | visibility=team | posts into [#ops](/channels/${TARGET_CHANNEL_ID})`,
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
    const announcementLookups: unknown[] = []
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
          findFirst: async (input: { where: unknown; select: { label?: boolean; dmKey?: boolean } }) => {
            if (input.select.label) {
              lookups.push(input.where)
              return room
            }
            // Conversation announcements check for an agent DM without reading its name.
            announcementLookups.push({ where: input.where, dmKey: input.select.dmKey })
            return null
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
    assert.deepEqual(announcementLookups, [{
      where: { id: TARGET_CHANNEL_ID, deletedAt: null, archivedAt: null }, dmKey: true,
    }])
    return { detail: result.outputPreview.split('\n')[1], lookups, scopes: sink.list() }
  }

  const unseen = await run(null)
  assert.equal(unseen.detail, `status=active | visibility=team | posts into [#channel](/channels/${TARGET_CHANNEL_ID})`)
  assert.deepEqual(unseen.scopes, [], 'a room the caller cannot see stamps nothing')
  assert.deepEqual(unseen.lookups, [{
    AND: [
      {
        OR: [{ visibility: 'public' }, { members: { some: { userId: USER_ID } } }],
        deletedAt: null,
        organizationId: ORG_ID,
        // The run's team bounds the room before its visibility does.
        AND: [channelInTeamWhere(TEAM_ID, USER_ID), { OR: [
          { systemChannelType: null }, { systemChannelType: { not: 'client_channel' } },
        ] }],
      },
      { id: TARGET_CHANNEL_ID },
    ],
  }])

  const lookup = unseen.lookups[0] as { AND: unknown[] }
  assertDirectoryScope(lookup.AND[0], { organizationId: ORG_ID, teamId: TEAM_ID, userId: USER_ID })

  const seen = await run({ id: TARGET_CHANNEL_ID, label: 'leadership', type: 'standard', visibility: 'protected' })
  assert.equal(seen.detail, `status=active | visibility=team | posts into [#leadership](/channels/${TARGET_CHANNEL_ID})`)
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
  assert.deepEqual(config, { authorUserId: USER_ID, prompt: 'Do the thing',
    authorizerOrigin: { organizationId: ORG_ID, projectId: PROJECT_ID, teamId: TEAM_ID, userId: USER_ID } })
})
