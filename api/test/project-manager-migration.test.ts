import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the workflow upgrade preserves every instruction and existing end rules while retiring machine gates', async () => {
  const prisma = new PrismaClient()
  const sql = await readFile(new URL('../prisma/historical-test-fixtures/20261002133000_project_manager_workflows/migration.sql', import.meta.url), 'utf8')
  try {
    await prisma.$transaction(async (tx) => {
      // Transaction-local tables shadow the production names. The exact migration
      // runs without touching another suite's triggers or historical policies.
      await tx.$executeRawUnsafe('CREATE TEMP TABLE agent_triggers (id text, type text, config jsonb, updated_at timestamptz) ON COMMIT DROP')
      await tx.$executeRawUnsafe('CREATE TEMP TABLE executor_standing_policies (status text, ended_at timestamptz, ended_reason text, suspended_reason text, updated_at timestamptz) ON COMMIT DROP')
      const old = {
        boardId: 'board', pickup: { columnIds: ['todo'] }, endOn: [{ category: 'done' }], authorUserId: 'owner',
        limits: { wakesPerTicket: 30, startsPerDay: 20 }, waitingMachineHours: 24, quietWakeMinutes: 30,
        instructions: { general: 'Přečti ticket.', onPickup: 'Napiš plán.', onTicketChanged: 'Reaguj na změnu.',
          onSessionTurnEnded: 'Zkontroluj PR.', onReminder: 'Mrkni na CI.', onQueued: 'Zkus jiný počítač.' },
      }
      await tx.$executeRaw`INSERT INTO agent_triggers (id, type, config) VALUES ('ticket', 'ticket_changed', ${JSON.stringify(old)}::jsonb), ('interval', 'interval', '{"interval_minutes":30}'::jsonb)`
      await tx.$executeRaw`INSERT INTO executor_standing_policies (status) VALUES ('live'), ('preparing'), ('suspended')`
      for (const statement of sql.split(/;\r?\n/).filter((statement) => statement.trim())) {
        await tx.$executeRawUnsafe(statement)
      }
      const [row] = await tx.$queryRaw<Array<{ config: Record<string, unknown> }>>`SELECT config FROM agent_triggers WHERE id = 'ticket'`
      assert.ok(row)
      const config = row.config
      assert.deepEqual(config.endOn, old.endOn)
      assert.deepEqual(config.pickup, old.pickup)
      assert.equal(config.authorUserId, old.authorUserId)
      assert.equal(config.onAssignment, false)
      assert.deepEqual(config.typeIds, [])
      for (const key of ['limits', 'waitingMachineHours', 'quietWakeMinutes']) assert.equal(config[key], undefined)
      const instructions = config.instructions as { general: string }
      assert.deepEqual(Object.keys(instructions), ['general'])
      for (const text of Object.values(old.instructions)) assert.ok(instructions.general.includes(text), text)
      assert.match(instructions.general, /check_back_in after 30 minutes/)
      const policies = await tx.$queryRaw<Array<{ status: string; ended_reason: string }>>`SELECT status, ended_reason FROM executor_standing_policies`
      assert.ok(policies.every((policy) => policy.status === 'ended' && policy.ended_reason === 'replaced'))
      const [other] = await tx.$queryRaw<Array<{ config: unknown }>>`SELECT config FROM agent_triggers WHERE id = 'interval'`
      assert.deepEqual(other?.config, { interval_minutes: 30 })
    })
  } finally {
    await prisma.$disconnect()
  }
})
