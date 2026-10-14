import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient, UserStatusSchedule } from '@prisma/client'

import { isScheduleActive } from '../src/services/user-status-schedules.js'
import {
  createUserStatusSchedule,
  resolveActiveStatus,
  setActiveUserStatus,
  UserStatusServiceError,
  type StatusWithRelations,
} from '../src/services/user-statuses.js'

const now = new Date('2026-06-10T12:30:00.000Z')

const makeSchedule = (
  input: Partial<UserStatusSchedule>,
): UserStatusSchedule =>
  ({
    createdAt: now,
    dayOfWeek: null,
    enabled: true,
    endTime: null,
    endsAt: null,
    id: '00000000-0000-4000-8000-000000000010',
    kind: 'date_range',
    label: null,
    startTime: null,
    startsAt: null,
    statusId: '00000000-0000-4000-8000-000000000020',
    timezone: 'UTC',
    updatedAt: now,
    ...input,
  }) as UserStatusSchedule

const makeStatus = (
  input: Partial<StatusWithRelations>,
): StatusWithRelations =>
  ({
    agentEnabled: false,
    agentInstructions: null,
    createdAt: now,
    emoji: null,
    id: '00000000-0000-4000-8000-000000000020',
    isActive: false,
    clearAfterMinutes: null,
    manualExpiresAt: null,
    label: 'Lunch',
    organizationId: '00000000-0000-4000-8000-000000000001',
    rules: [],
    schedules: [],
    updatedAt: now,
    userId: '00000000-0000-4000-8000-000000000002',
    ...input,
  }) as StatusWithRelations

test('date range schedules are active inside their inclusive range', () => {
  const schedule = makeSchedule({
    endsAt: new Date('2026-06-10T13:00:00.000Z'),
    startsAt: new Date('2026-06-10T12:00:00.000Z'),
  })

  assert.equal(isScheduleActive(schedule, now), true)
  assert.equal(isScheduleActive(schedule, new Date('2026-06-10T13:01:00.000Z')), false)
})

test('weekly schedules use the configured timezone and support overnight windows', () => {
  const weekly = makeSchedule({
    dayOfWeek: 3,
    endTime: '13:00',
    kind: 'weekly',
    startTime: '12:00',
  })
  const overnight = makeSchedule({
    dayOfWeek: 2,
    endTime: '02:00',
    kind: 'weekly',
    startTime: '22:00',
  })

  assert.equal(isScheduleActive(weekly, now), true)
  assert.equal(isScheduleActive(overnight, new Date('2026-06-10T01:00:00.000Z')), true)
  assert.equal(isScheduleActive(overnight, new Date('2026-06-10T03:00:00.000Z')), false)
})

test('manual active status wins before scheduled statuses', () => {
  const manual = makeStatus({ emoji: '🌴', isActive: true, label: 'Holiday' })
  const scheduled = makeStatus({
    emoji: '🍱',
    id: '00000000-0000-4000-8000-000000000021',
    label: 'Lunch',
    schedules: [
      makeSchedule({
        endsAt: new Date('2026-06-10T13:00:00.000Z'),
        startsAt: new Date('2026-06-10T12:00:00.000Z'),
      }),
    ],
  })

  assert.deepEqual(resolveActiveStatus([scheduled, manual], now), {
    activeNow: true,
    emoji: '🌴',
    id: manual.id,
    label: 'Holiday',
  })
})

test('expired manual activation yields to a scheduled status', () => {
  const manual = makeStatus({
    isActive: true,
    manualExpiresAt: new Date('2026-06-10T12:00:00.000Z'),
  })
  const scheduled = makeStatus({
    id: '00000000-0000-4000-8000-000000000021',
    schedules: [makeSchedule({
      startsAt: new Date('2026-06-10T12:00:00.000Z'),
      endsAt: new Date('2026-06-10T13:00:00.000Z'),
    })],
  })

  assert.equal(resolveActiveStatus([manual, scheduled], now)?.id, scheduled.id)
  assert.equal(resolveActiveStatus([manual], now), null)
})

test('manual activation stores the configured automatic clear time', async () => {
  const existing = makeStatus({ clearAfterMinutes: 60 })
  const prisma = {
    userStatus: { findFirst: async () => existing },
    $transaction: async (run: (transaction: unknown) => Promise<unknown>) => run({
      $queryRaw: async () => [{ id: existing.id }],
      $executeRaw: async () => 0,
      userStatus: {
        findFirst: async () => existing,
        updateMany: async ({ where }: { where: { id?: string | object } }) =>
          ({ count: typeof where.id === 'string' ? 1 : 0 }),
        update: async ({ data }: { data: { isActive: boolean; manualExpiresAt: Date } }) =>
          makeStatus({ ...data, clearAfterMinutes: 60 }),
      },
    }),
  } as unknown as PrismaClient
  const before = Date.now()
  const result = await setActiveUserStatus(prisma, {
    organizationId: existing.organizationId,
    userId: existing.userId,
  }, existing.id)

  assert.equal(result.isActive, true)
  assert.ok(result.manualExpiresAt)
  const expiration = new Date(result.manualExpiresAt).getTime()
  assert.ok(expiration >= before + 60 * 60_000)
  assert.ok(expiration <= Date.now() + 60 * 60_000)
})

test('weekly schedules reject invalid timezones before persisting', async () => {
  const prisma = {
    userStatus: {
      findFirst: async () => makeStatus({ schedules: [] }),
    },
    userStatusSchedule: {
      create: async () => {
        throw new Error('schedule should not be created')
      },
    },
  } as unknown as PrismaClient

  await assert.rejects(
    createUserStatusSchedule(
      prisma,
      {
        organizationId: '00000000-0000-4000-8000-000000000001',
        userId: '00000000-0000-4000-8000-000000000002',
      },
      '00000000-0000-4000-8000-000000000020',
      {
        dayOfWeek: 1,
        endTime: '13:00',
        kind: 'weekly',
        startTime: '12:00',
        timezone: 'Invalid/Timezone',
      },
    ),
    (error) =>
      error instanceof UserStatusServiceError &&
      error.httpStatus === 400 &&
      error.code === 'INVALID_TIMEZONE',
  )
})
