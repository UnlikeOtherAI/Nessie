import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { ScheduledTriggerLaunchOriginSchema } from '@nessie/schemas'

import { createWorkflowTrigger } from '../src/workflow-trigger-create.js'

const installationId = randomUUID()
const organizationId = randomUUID()

// The installation's organisation, and whether the person saving the trigger
// is a member of the team their launch origin names: the two reads the launch
// identity makes, beside the trigger write.
const createPrisma = (standing: { teamMember?: boolean } = {}) => {
  const created: Array<Record<string, unknown>> = []
  const teamLookups: unknown[] = []
  const prisma = {
    team: {
      findFirst: async (args: unknown) => {
        teamLookups.push(args)
        return standing.teamMember === false ? null : { id: 'team' }
      },
    },
    workflowInstallation: {
      findUnique: async () => ({ id: installationId, organizationId }),
    },
    agentTrigger: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data)
        const now = new Date('2026-09-04T08:00:00.000Z')
        return {
          agentId: null,
          config: data.config ?? {},
          createdAt: now,
          description: data.description ?? null,
          enabled: data.enabled ?? true,
          id: randomUUID(),
          lastFiredAt: null,
          name: data.name ?? null,
          nextRunAt: data.nextRunAt ?? null,
          status: data.status ?? 'active',
          targetChannelId: null,
          targetThreadId: null,
          type: data.type,
          updatedAt: now,
          workflowInstallationId: data.workflowInstallationId,
        }
      },
    },
  } as unknown as PrismaClient
  return { created, prisma, teamLookups }
}

test('workflow trigger creation covers every supported launch type', async () => {
  const cases = [
    { type: 'manual' as const },
    {
      config: { mode: 'once', at: '2026-09-05T09:00:00.000Z' },
      nextRunAt: '2026-09-05T09:00:00.000Z',
      type: 'scheduled' as const,
    },
    {
      config: { cron: '0 9 * * 1-5', timezone: 'Europe/London' },
      type: 'scheduled' as const,
    },
    { config: { interval_minutes: 15 }, type: 'interval' as const },
    { type: 'webhook' as const },
    { config: { events: ['document.published'] }, type: 'event' as const },
  ]

  for (const input of cases) {
    const { created, prisma } = createPrisma()
    const trigger = await createWorkflowTrigger(prisma, installationId, input)
    assert.ok(trigger, `expected ${input.type} trigger to be created`)
    assert.equal(trigger.type, input.type)
    assert.equal(created[0]?.['workflowInstallationId'], installationId)
    if (input.type === 'scheduled' || input.type === 'interval') {
      assert.ok(trigger.nextRunAt, `expected ${input.type} trigger to be armed`)
    }
  }
})

test('workflow trigger creation rejects a malformed fixed interval', async () => {
  const { prisma } = createPrisma()
  const trigger = await createWorkflowTrigger(prisma, installationId, {
    config: { interval_minutes: 0 },
    type: 'interval',
  })
  assert.equal(trigger, null)
})

test('workflow trigger creation never accepts server-owned config provenance', async () => {
  const { created, prisma } = createPrisma()
  await createWorkflowTrigger(prisma, installationId, {
    config: { createdByUserId: randomUUID(), createdViaTool: true },
    type: 'manual',
  })
  assert.deepEqual(created[0]?.['config'], {})
})

const launchOrigin = (overrides: Record<string, unknown> = {}) => ScheduledTriggerLaunchOriginSchema.parse({
  organizationId,
  teamId: randomUUID(),
  uoaIdentity: { organizationId: 'uoa-org', subject: 'uoa-sub', teamId: 'uoa-team', tokenVersion: 4 },
  userId: randomUUID(),
  ...overrides,
})

test('a workflow trigger stores its creator’s launch origin as a schedule does', async () => {
  for (const type of ['manual', 'webhook', 'event', 'interval'] as const) {
    const { created, prisma, teamLookups } = createPrisma()
    const origin = launchOrigin()
    const trigger = await createWorkflowTrigger(prisma, installationId, {
      // What a client sends for the same keys is discarded, as ever.
      config: {
        ...(type === 'interval' ? { interval_minutes: 15 } : {}),
        createdByUserId: randomUUID(),
        launchOrigin: { userId: randomUUID() },
      },
      type,
    }, { authorUserId: origin.userId, launchOrigin: origin })

    const stored = created[0]?.['config'] as Record<string, unknown>
    assert.equal(stored['authorUserId'], origin.userId, type)
    assert.equal(stored['createdByUserId'], origin.userId, type)
    assert.deepEqual(stored['launchOrigin'], origin, type)
    // The membership the origin claims is checked before it is written.
    assert.deepEqual(teamLookups, [{
      select: { id: true },
      where: {
        id: origin.teamId,
        members: { some: { userId: origin.userId } },
        project: { organizationId },
      },
    }])
    // And none of it is in the record a surface is handed.
    assert.ok(trigger)
    for (const key of ['authorUserId', 'createdByUserId', 'launchOrigin']) {
      assert.equal(key in trigger.config, false, `${type} ${key}`)
    }
  }
})

test('an origin that does not hold is not stored, and the trigger is still created', async () => {
  const unstamped = async (
    origin: unknown,
    standing: { teamMember?: boolean } = {},
  ): Promise<Record<string, unknown>> => {
    const { created, prisma } = createPrisma(standing)
    const trigger = await createWorkflowTrigger(prisma, installationId, { type: 'webhook' }, {
      authorUserId: 'author',
      launchOrigin: origin as never,
    })
    assert.ok(trigger, 'a workflow whose steps sign as nobody still needs its trigger')
    return created[0]?.['config'] as Record<string, unknown>
  }

  for (const config of [
    // Another organisation's session.
    await unstamped(launchOrigin({ organizationId: randomUUID() })),
    // A team the person is not in.
    await unstamped(launchOrigin(), { teamMember: false }),
    // Not an origin at all.
    await unstamped({ userId: 'somebody' }),
    await unstamped(undefined),
  ]) {
    assert.equal(config['authorUserId'], 'author')
    assert.equal('createdByUserId' in config, false)
    assert.equal('launchOrigin' in config, false)
  }
})
