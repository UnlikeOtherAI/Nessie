import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { Prisma, PrismaClient } from '@prisma/client'

import { backfillRunJobLinks } from './run-job-link-backfill.js'

// The walk around the backfill's page statement (`linkRunJobHistoryPage`,
// tested against Postgres in `packages/db/test/run-job-link.test.ts`): where it
// starts, how it advances, and the three ways it stops.

type Page = { last_id: string | null; linked: number; progressed: boolean }

/** Answers each page statement with the next scripted page, recording the cursor it was asked from. */
const scripted = (pages: Page[]): { cursors: Array<string | null>; prisma: Pick<PrismaClient, '$queryRaw'> } => {
  const cursors: Array<string | null> = []
  const prisma = {
    $queryRaw: async (query: Prisma.Sql) => {
      cursors.push(query.values[0] as string | null)
      const page = pages.shift()
      assert.ok(page, 'the walk read past the end of the table')
      return [page]
    },
  } as unknown as Pick<PrismaClient, '$queryRaw'>
  return { cursors, prisma }
}

const job = (afterId: string | null) => ({ attempt: 3, id: randomUUID(), payload: { afterId } })

test('the walk resumes at its cursor and follows each page to the end of the table', async () => {
  const [start, first, second] = [randomUUID(), randomUUID(), randomUUID()]
  const { cursors, prisma } = scripted([
    { last_id: first, linked: 4, progressed: true },
    { last_id: second, linked: 1, progressed: true },
    { last_id: null, linked: 0, progressed: false },
  ])
  const linked = await backfillRunJobLinks(prisma, job(start), { pauseMs: 0, signal: new AbortController().signal })
  assert.equal(linked, 5)
  assert.deepEqual(cursors, [start, first, second])
})

test('a walk with no cursor starts at the beginning', async () => {
  const { cursors, prisma } = scripted([{ last_id: null, linked: 0, progressed: false }])
  await backfillRunJobLinks(prisma, job(null), { pauseMs: 0, signal: new AbortController().signal })
  assert.deepEqual(cursors, [null])
})

test('a page that could not record its cursor stops a holder that lost the claim', async () => {
  const { cursors, prisma } = scripted([
    { last_id: randomUUID(), linked: 2, progressed: true },
    { last_id: randomUUID(), linked: 0, progressed: false },
  ])
  await assert.rejects(
    backfillRunJobLinks(prisma, job(null), { pauseMs: 0, signal: new AbortController().signal }),
    /lost its claim/,
  )
  assert.equal(cursors.length, 2)
})

test('the queue\'s signal ends the walk between pages', async () => {
  const controller = new AbortController()
  const prisma = {
    $queryRaw: async () => {
      controller.abort(new Error('worker_drain_started'))
      return [{ last_id: randomUUID(), linked: 1, progressed: true }]
    },
  } as unknown as Pick<PrismaClient, '$queryRaw'>
  await assert.rejects(
    backfillRunJobLinks(prisma, job(null), { pauseMs: 60_000, signal: controller.signal }),
    (error: unknown) => error instanceof Error && (error.name === 'AbortError' || error.message === 'worker_drain_started'),
  )
})
