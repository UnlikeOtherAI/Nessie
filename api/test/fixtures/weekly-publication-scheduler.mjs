import assert from 'node:assert/strict'
import { writeSync } from 'node:fs'
import { PrismaClient } from '@prisma/client'
import { sweepDueScheduledTriggers } from '../../../worker/src/control/trigger-scheduler.js'
import { createLocalHumanAuthorityFixture } from './local-human-authority.js'
import { assertDisposableDatabase } from './weekly-publication-seed.js'

export function effects(sql) {
  return { reads: sql.filter(q => /\bFROM\s+(?:"[^"]+"\.)?"?nessie_calendar_events\b/i.test(q)).length,
    writes: sql.filter(q => /\bINSERT INTO\s+(?:"[^"]+"\.)?"messages"/i.test(q)).length }
}

export async function assertDue(db, id, now) {
  const due = await db.agentTrigger.findMany({ where: { enabled: true, status: 'active',
    type: { in: ['scheduled', 'interval'] }, nextRunAt: { lte: now } }, select: { id: true } })
  assert.deepEqual(due, [{ id }], 'Only the current fixture trigger can be due in this database')
}

export async function crashBeforeAck(id, now) {
  assertDisposableDatabase()
  const db = new PrismaClient({ log: [{ level: 'query', emit: 'event' }] })
  const sql = []
  db.$on('query', event => sql.push(event.query))
  await assertDue(db, id, now)
  // The real sweep has already returned from the delivery transaction. Drop this
  // process before the following SQL can release the claim or advance the clock.
  const worker = db.$extends({ query: { async $executeRaw({ args, query }) {
    const statement = args.strings?.join('?') ?? ''
    if (statement.includes('UPDATE "agent_triggers"') && statement.includes('"scheduler_claim_id" = NULL')) {
      writeSync(1, 'weekly-crash ' + JSON.stringify(effects(sql)) + '\n')
      process.exit(91)
    }
    return query(args)
  } } })
  try {
    await sweepDueScheduledTriggers(worker, { humanAuthorityAdmission: createLocalHumanAuthorityFixture(db).humanAuthority,
      limit: 1, now })
    throw new Error('Scheduler completed without reaching the post-commit acknowledgement')
  } finally {
    await db.$disconnect()
  }
}
