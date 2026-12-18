import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import {
  createAgentTrigger,
  updateAgentTrigger,
} from '../src/services/trigger-crud.js'
import {
  mergeTriggerConfigPreservingIdentity,
  stripServerOwnedTriggerConfig,
} from '@nessie/team-admin'

const launchOrigin = {
  organizationId: '00000000-0000-4000-8000-000000000001',
  projectId: '00000000-0000-4000-8000-000000000002',
  teamId: '00000000-0000-4000-8000-000000000003',
  userId: '00000000-0000-4000-8000-000000000004',
}
const AGENT_ID = '00000000-0000-4000-8000-000000000005'
const CHANNEL_ID = '00000000-0000-4000-8000-000000000006'
const THREAD_ID = '00000000-0000-4000-8000-000000000007'
const TRIGGER_ID = '00000000-0000-4000-8000-000000000008'
const now = new Date('2026-07-19T10:00:00.000Z')

// The agent the create reads first, to know whether it is the Personal
// Assistant, whose every trigger type carries its author's launch identity.
const agentOfKind = (agentKind: 'personal_assistant' | 'shared') => ({
  findUnique: async () => ({
    agentKind, id: AGENT_ID, name: 'Agent', organizationId: launchOrigin.organizationId, systemSlug: null,
  }),
})

const triggerRecord = (config: unknown) => ({
  agentId: AGENT_ID,
  config,
  createdAt: now,
  description: null,
  enabled: true,
  id: TRIGGER_ID,
  lastFiredAt: null,
  name: null,
  nextRunAt: now,
  status: 'active' as const,
  targetChannelId: CHANNEL_ID,
  targetThreadId: THREAD_ID,
  type: 'interval' as const,
  updatedAt: now,
  workflowInstallationId: null,
})

test('generic trigger creation strips caller-supplied launch identity', () => {
  assert.deepEqual(
    stripServerOwnedTriggerConfig({
      scheduleRequestKey: 'forged',
      createdByUserId: launchOrigin.userId,
      createdViaTool: true,
      launchOrigin,
      authorizerOrigin: { ...launchOrigin, userId: 'forged-private-source' },
      prompt: 'safe prompt',
    }),
    { prompt: 'safe prompt' },
  )
})

test('generic trigger updates preserve server-owned launch identity', () => {
  assert.deepEqual(
    mergeTriggerConfigPreservingIdentity(
      {
        createdByUserId: launchOrigin.userId,
        createdViaTool: true,
        scheduleRequestKey: 'original',
        launchOrigin,
        prompt: 'before',
      },
      {
        createdByUserId: '00000000-0000-4000-8000-00000000000f',
        createdViaTool: false,
        scheduleRequestKey: 'forged',
        launchOrigin: { ...launchOrigin, teamId: 'forged-team' },
        prompt: 'after',
      },
    ),
    {
      createdByUserId: launchOrigin.userId,
      createdViaTool: true,
      scheduleRequestKey: 'original',
      launchOrigin,
      prompt: 'after',
    },
  )
})

test('createAgentTrigger cannot persist forged launch identity', async () => {
  let persistedConfig: unknown
  const prisma = {
    $queryRaw: async () => [{ id: TRIGGER_ID }],
    channel: { findFirst: async () => null },
    agent: {
      findUnique: async () => ({
        agentKind: 'shared',
        id: AGENT_ID,
        organizationId: launchOrigin.organizationId,
      }),
    },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    teamMember: { count: async () => 1 },
    agentBinding: {
      findFirst: async () => ({ id: 'binding' }),
    },
    thread: {
      findUnique: async () => ({ channelId: CHANNEL_ID }),
    },
    agentTrigger: {
      findUnique: async () => triggerRecord(persistedConfig),
      findUniqueOrThrow: async () => triggerRecord(persistedConfig),
      create: async (args: { data: { config: unknown } }) => {
        persistedConfig = args.data.config
        return triggerRecord(persistedConfig)
      },
    },
    team: {
      findFirst: async () => ({ id: launchOrigin.teamId, externalOrgId: null, externalTeamId: null,
        project: { organization: { externalOrgId: null } } }),
    },
  } as unknown as PrismaClient

  const created = await createAgentTrigger(prisma, AGENT_ID, {
    config: {
      createdByUserId: launchOrigin.userId,
      createdViaTool: true,
      interval_minutes: 60,
      launchOrigin,
    },
    targetThreadId: THREAD_ID,
    type: 'interval',
  }, { launchOrigin })

  assert.ok(created)
  // `authorUserId` is the server's authorship stamp, from the trusted launch
  // origin like the rest; the caller's forged keys were stripped first.
  assert.deepEqual(persistedConfig, {
    authorUserId: launchOrigin.userId,
    createdByUserId: launchOrigin.userId,
    interval_minutes: 60,
    launchOrigin,
  })
})

test('createAgentTrigger rejects a scheduled trigger without trusted origin', async () => {
  let writes = 0
  const prisma = {
    agent: agentOfKind('shared'),
    agentTrigger: {
      create: async () => {
        writes += 1
        return triggerRecord({})
      },
    },
  } as unknown as PrismaClient

  const created = await createAgentTrigger(prisma, AGENT_ID, {
    config: { interval_minutes: 60 },
    targetThreadId: THREAD_ID,
    type: 'interval',
  })

  assert.equal(created, null)
  assert.equal(writes, 0)
})

test('createAgentTrigger rejects malformed trusted user or team identity', async () => {
  let writes = 0
  const prisma = {
    agent: agentOfKind('shared'),
    agentTrigger: {
      create: async () => {
        writes += 1
        return triggerRecord({})
      },
    },
  } as unknown as PrismaClient

  for (const invalidOrigin of [
    { ...launchOrigin, teamId: undefined },
    { ...launchOrigin, userId: undefined },
  ]) {
    const created = await createAgentTrigger(
      prisma,
      AGENT_ID,
      {
        config: { interval_minutes: 60 },
        targetThreadId: THREAD_ID,
        type: 'interval',
      },
      { launchOrigin: invalidOrigin } as never,
    )
    assert.equal(created, null)
  }
  assert.equal(writes, 0)
})

test('createAgentTrigger rejects a Personal Assistant trigger of any type without trusted origin', async () => {
  let writes = 0
  const prisma = {
    agent: agentOfKind('personal_assistant'),
    agentTrigger: {
      create: async () => {
        writes += 1
        return triggerRecord({})
      },
    },
  } as unknown as PrismaClient

  for (const type of ['manual', 'webhook', 'event'] as const) {
    assert.equal(await createAgentTrigger(prisma, AGENT_ID, { targetThreadId: THREAD_ID, type }), null, type)
  }
  assert.equal(writes, 0)
})

/** What an edit asks besides its own row: the live agent's row, locked, and whether the edit moved where it reports. */
const editReads = { $queryRaw: async () => [{ id: AGENT_ID }] }
const noReportThread = { findUnique: async () => null }

test('updateAgentTrigger cannot overwrite persisted launch identity', async () => {
  const existingConfig = {
    createdByUserId: launchOrigin.userId,
    interval_minutes: 60,
    launchOrigin,
  }
  let persistedConfig: unknown
  const prisma = {
    ...editReads,
    agentTrigger: {
      ...noReportThread,
      // The scope is folded into the `where`, so the by-id read is a
      // `findFirst`; the tenancy itself is proved DB-backed in
      // `trigger-tenancy-scope.test.ts`.
      findFirst: async () => ({
        agentId: AGENT_ID,
        config: existingConfig,
        id: TRIGGER_ID,
        targetChannelId: CHANNEL_ID,
        targetThreadId: THREAD_ID,
        type: 'interval',
        workflowInstallationId: null,
      }),
      update: async (args: { data: { config: unknown } }) => {
        persistedConfig = args.data.config
        return triggerRecord(persistedConfig)
      },
    },
  } as unknown as PrismaClient

  const updated = await updateAgentTrigger(prisma, {
    organizationId: launchOrigin.organizationId,
    triggerId: TRIGGER_ID,
  }, {
    config: {
      createdByUserId: '00000000-0000-4000-8000-00000000000f',
      interval_minutes: 120,
      launchOrigin: { ...launchOrigin, teamId: 'forged-team' },
    },
  })

  assert.ok(updated)
  assert.deepEqual(persistedConfig, {
    createdByUserId: launchOrigin.userId,
    interval_minutes: 120,
    launchOrigin,
  })
})

test('an explicit generic pause always disables the trigger', async () => {
  let persisted: { enabled?: boolean; nextRunAt?: Date | null; status?: string } | null = null
  const prisma = {
    ...editReads,
    agentTrigger: {
      ...noReportThread,
      findFirst: async () => ({
        agentId: AGENT_ID,
        config: { interval_minutes: 60 },
        id: TRIGGER_ID,
        targetChannelId: CHANNEL_ID,
        targetThreadId: THREAD_ID,
        type: 'interval',
        workflowInstallationId: null,
      }),
      update: async (args: {
        data: { enabled?: boolean; nextRunAt?: Date | null; status?: string }
      }) => {
        persisted = args.data
        return triggerRecord({ interval_minutes: 60 })
      },
    },
  } as unknown as PrismaClient

  await updateAgentTrigger(prisma, {
    organizationId: launchOrigin.organizationId,
    triggerId: TRIGGER_ID,
  }, {
    enabled: true,
    nextRunAt: null,
    status: 'paused',
  })

  assert.equal(persisted?.enabled, false)
  assert.equal(persisted?.status, 'paused')
  assert.equal(persisted?.nextRunAt, null)
})

test('quiet-status edits preserve the exact saved clock, prompt, UID state, thread and authorizer', async () => {
  for (const timing of [{ interval_minutes: 1 }, { cron: '* * * * *', timezone: 'UTC' }]) {
    const type = 'cron' in timing ? 'scheduled' : 'interval'
    const config = { ...timing, createdByUserId: launchOrigin.userId, launchOrigin,
      prompt: 'Only reply to the allowed sender using project decisions.', handledUids: [173] }
    const exactClock = new Date('2026-10-13T22:04:25.789Z')
    let data: Record<string, unknown> = {}
    const existing = { ...triggerRecord(config), type, nextRunAt: exactClock }
    const prisma = { ...editReads, agentTrigger: {
      ...noReportThread,
      findFirst: async () => existing,
      update: async (args: { data: Record<string, unknown> }) => {
        data = args.data
        return { ...existing, config: data.config ?? config }
      },
    } } as unknown as PrismaClient
    const updated = await updateAgentTrigger(prisma, {
      organizationId: launchOrigin.organizationId, triggerId: TRIGGER_ID,
    }, { config: { rollingStatus: true } })
    assert.equal(data.nextRunAt, undefined, 'a preference patch must not recompute timing')
    assert.equal(data.targetThreadId, undefined)
    assert.equal(updated?.nextRunAt, exactClock.toISOString())
    assert.deepEqual(data.config, { ...config, rollingStatus: true })
  }
})
