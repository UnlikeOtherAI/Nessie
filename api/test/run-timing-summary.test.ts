import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import {
  clampRunTimingLimit,
  getRecentRunTimings,
  RunTimingQuerySchema,
} from '../src/services/run-timing-summary.js'

const RUN_ID = '00000000-0000-4000-8000-0000000002a1'
const OTHER_RUN_ID = '00000000-0000-4000-8000-0000000002a2'

const stages = {
  outcome: 'completed',
  runId: RUN_ID,
  version: 1,
  triggerMessageAt: '2026-10-11T19:49:00.000Z',
  decideClaimedMs: 1000,
  decidedMs: 2500,
  runCreatedMs: 2600,
  runClaimedMs: 3800,
  setupDoneMs: 9900,
  attempts: [{
    purpose: 'main', lane: 'local', dispatchedMs: 14_000, acceptedMs: 14_300, resultMs: 32_000,
    generationMs: 17_500, promptTokensByAdapter: { conversation: 9000, prompt_system: 3216 },
  }, { lane: 'local', dispatchedMs: 33_000, resultMs: 34_000 }],
  deliveredMs: 41_300,
}

const fakePrisma = (rows: { timing: unknown[]; stages: unknown[] }) => {
  const queries: Array<{ where: Record<string, unknown> }> = []
  const prisma = {
    taskEvent: {
      findMany: async (query: { where: Record<string, unknown> }) => {
        queries.push(query)
        return query.where['eventType'] === 'run.timing' ? rows.timing : rows.stages
      },
    },
  } as unknown as PrismaClient
  return { prisma, queries }
}

const timingEvent = (runId: string) => ({
  taskId: `task-${runId}`,
  createdAt: new Date('2026-10-11T19:49:41.300Z'),
  payload: { outcome: 'completed', runId, queueWaitMs: 1200, totalMs: 37_500, inferenceMs: 17_700,
    inferenceCount: 2, toolMs: 0, toolCount: 0 },
})

test('each timing row carries its run’s stage record, validated where it leaves the database', async () => {
  const { prisma, queries } = fakePrisma({
    timing: [timingEvent(RUN_ID), timingEvent(OTHER_RUN_ID)],
    // The other run's record is from a worker that wrote a shape this reader does not know.
    stages: [{ payload: stages }, { payload: { runId: OTHER_RUN_ID, version: 2 } }],
  })
  const rows = await getRecentRunTimings(prisma, 'org-1', { limit: 50 })
  assert.equal(rows.length, 2)
  const record = Object.fromEntries(Object.entries(stages).filter(([key]) => key !== 'outcome' && key !== 'runId'))
  assert.deepEqual(rows[0]?.stages, record, 'the stage record, without the event’s own envelope fields')
  assert.equal(rows[0]?.inferenceMs, 17_700)
  assert.equal(rows[1]?.stages, null)
  assert.deepEqual(queries[1]?.where['task'], { organizationId: 'org-1' })
})

test('an unmeasured delivery survives the timing read without a made-up setup stamp', async () => {
  const recovered = { ...stages, attempts: [], setupDoneMs: undefined, deliveryUnmeasured: true }
  const { prisma } = fakePrisma({ timing: [timingEvent(RUN_ID)], stages: [{ payload: recovered }] })
  const [row] = await getRecentRunTimings(prisma, 'org-1', { limit: 1 })
  assert.equal(row?.stages?.deliveryUnmeasured, true)
  assert.equal(row?.stages?.setupDoneMs, undefined)
})

test('runId narrows both reads to that one run, inside the caller’s organisation', async () => {
  const { prisma, queries } = fakePrisma({ timing: [timingEvent(RUN_ID)], stages: [{ payload: stages }] })
  const rows = await getRecentRunTimings(prisma, 'org-1', { limit: 1, runId: RUN_ID })
  assert.equal(rows[0]?.stages?.attempts[0]?.generationMs, 17_500)
  for (const query of queries) assert.deepEqual(query.where['task'], { organizationId: 'org-1', runId: RUN_ID })
})

test('an older run with no stage record reads as null, and no stage read happens without rows', async () => {
  const empty = fakePrisma({ timing: [], stages: [] })
  assert.deepEqual(await getRecentRunTimings(empty.prisma, 'org-1', { limit: 50 }), [])
  assert.equal(empty.queries.length, 1)
  const older = fakePrisma({ timing: [timingEvent(RUN_ID)], stages: [] })
  assert.equal((await getRecentRunTimings(older.prisma, 'org-1', { limit: 50 }))[0]?.stages, null)
})

test('the query accepts a run id and a limit, and refuses anything that is not a run id', () => {
  assert.deepEqual(RunTimingQuerySchema.parse({ limit: '1', runId: RUN_ID }), { limit: '1', runId: RUN_ID })
  assert.equal(RunTimingQuerySchema.safeParse({ runId: 'not-a-run' }).success, false)
  assert.equal(clampRunTimingLimit('1'), 1)
  assert.equal(clampRunTimingLimit(undefined), 50)
})
