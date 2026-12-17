import assert from 'node:assert/strict'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'

import { isOccurrenceThread, occurrenceThreadSql, triggerReportThreadId } from '../src/agent-trigger-route.js'

/**
 * "Is this run where its occurrence was given?" asked in TypeScript and in SQL
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D1), held to one
 * answer for every case: the delivery's `run_thread_id` when it has one, else
 * the trigger's target (rows from before the column), and never a match with
 * nothing to compare.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const C = '00000000-0000-4000-8000-00000000000c'

type Case = {
  name: string
  target: string | null
  /** undefined: no delivery at all; null: a delivery from before the column. */
  runThread: string | null | undefined
  run: string
  expected: boolean
}

const CASES: Case[] = [
  { name: 'recorded run thread, run there', target: A, runThread: B, run: B, expected: true },
  { name: 'recorded run thread, run at the target', target: A, runThread: B, run: A, expected: false },
  { name: 'recorded run thread, run elsewhere', target: A, runThread: B, run: C, expected: false },
  { name: 'old delivery falls back to the target, run there', target: A, runThread: null, run: A, expected: true },
  { name: 'old delivery falls back to the target, run elsewhere', target: A, runThread: null, run: B, expected: false },
  { name: 'no delivery falls back to the target', target: A, runThread: undefined, run: A, expected: true },
  { name: 'no delivery, run elsewhere', target: A, runThread: undefined, run: C, expected: false },
  { name: 'no target and no run thread: nothing to match', target: null, runThread: null, run: A, expected: false },
  { name: 'no target, no delivery', target: null, runThread: undefined, run: A, expected: false },
  { name: 'no target, recorded run thread', target: null, runThread: B, run: B, expected: true },
]

for (const entry of CASES) {
  test(`TypeScript: ${entry.name}`, () => {
    assert.equal(isOccurrenceThread({
      trigger: { targetThreadId: entry.target },
      delivery: entry.runThread === undefined ? null : { runThreadId: entry.runThread },
      run: { threadId: entry.run },
    }), entry.expected)
  })
}

runDatabaseTest('SQL answers every case as TypeScript does, true or false and never NULL', async () => {
  const prisma = new PrismaClient()
  try {
    for (const entry of CASES) {
      const uuid = (value: string | null | undefined) => Prisma.sql`${value ?? null}::uuid`
      const predicate = occurrenceThreadSql({
        runThreadId: uuid(entry.run),
        deliveryRunThreadId: uuid(entry.runThread),
        triggerTargetThreadId: uuid(entry.target),
      })
      const [row] = await prisma.$queryRaw<Array<{ admitted: boolean | null; negated: boolean | null }>>`
        SELECT ${predicate} AS admitted, NOT ${predicate} AS negated`
      assert.equal(row?.admitted, entry.expected, entry.name)
      assert.equal(row?.negated, !entry.expected, `${entry.name}: composes under NOT`)
    }
  } finally {
    await prisma.$disconnect()
  }
})

test('a trigger reports into its report thread, else its target', () => {
  assert.equal(triggerReportThreadId({ reportThreadId: B, targetThreadId: A }), B)
  assert.equal(triggerReportThreadId({ reportThreadId: null, targetThreadId: A }), A)
  assert.equal(triggerReportThreadId({ reportThreadId: null, targetThreadId: null }), null)
})
