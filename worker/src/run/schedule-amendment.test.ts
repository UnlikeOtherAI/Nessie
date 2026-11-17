import assert from 'node:assert/strict'
import test from 'node:test'
import { channelInTeamWhere } from '@nessie/db'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { runListScheduledTasksTool, runScheduleTaskTool } from './schedule-tools.js'
import { makeContext, makeFakePrisma } from './schedule-tools.fixture.js'

const original = {
  id: 'trigger-1', name: 'Time', enabled: true, status: 'active', type: 'interval',
  nextRunAt: new Date('2026-10-12T00:05:00Z'), targetChannelId: 'channel-1', targetThreadId: 'thread-1',
  config: { prompt: 'Post the time', interval_minutes: 5, createdViaTool: true, createdByUserId: 'user-1',
    launchOrigin: { userId: 'user-1', teamId: 'team-1' } },
}

test('amending time to disk space changes the saved prompt and preserves timing, destination and authorizer', async () => {
  const prisma = makeFakePrisma({ findFirstTrigger: original, activeCount: 25 })
  const instructions = 'Místo času pošli volné místo na všech počítačích, pls.'
  const result = await runScheduleTaskTool(makeContext(prisma), { id: original.id, instructions })
  const update = prisma.calls['agentTrigger.updateMany']![0] as { data: Record<string, unknown>; where: unknown }
  assert.deepEqual(update.data, { config: { ...original.config, prompt: instructions,
    taskDisclosure: { basis: [], privateSources: [] } } })
  assert.match(JSON.stringify(update.where), /createdByUserId/)
  assert.ok(JSON.stringify(update.where).includes(JSON.stringify(channelInTeamWhere('team-1')).slice(1, -1)))
  assert.match(result.outputPreview, /Updated scheduled task trigger-1/)
  assert.ok(result.outputPreview.includes(instructions))
  assert.equal(prisma.calls['agentTrigger.create'], undefined)
  assert.equal(prisma.calls['agentTrigger.count'], undefined, 'an amendment does not consume another schedule slot')
})

test('a changed cadence removes obsolete schedule keys but keeps launch provenance', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-10-12T00:00:00Z').getTime() })
  const prisma = makeFakePrisma({ findFirstTrigger: original })
  await runScheduleTaskTool(makeContext(prisma), { id: original.id, instructions: 'check hdd pls', name: 'Disk space',
    schedule: { kind: 'recurring', cron: '0 9 * * *', timezone: 'UTC' } })
  const { data } = prisma.calls['agentTrigger.updateMany']![0] as { data: Record<string, unknown> }
  assert.deepEqual(data.config, { prompt: 'check hdd pls', createdViaTool: true, createdByUserId: 'user-1',
    launchOrigin: original.config.launchOrigin, cron: '0 9 * * *', timezone: 'UTC',
    taskDisclosure: { basis: [], privateSources: [] } })
  assert.equal(data.type, 'scheduled')
  assert.equal((data.nextRunAt as Date).toISOString(), '2026-10-12T09:00:00.000Z')
})

test('restating the same cadence does not move the next occurrence', async () => {
  const prisma = makeFakePrisma({ findFirstTrigger: original })
  await runScheduleTaskTool(makeContext(prisma), { id: original.id, instructions: 'Check free space',
    schedule: { kind: 'interval', every_minutes: 5 } })
  const { data } = prisma.calls['agentTrigger.updateMany']![0] as { data: Record<string, unknown> }
  assert.equal(data.nextRunAt, undefined)
  assert.equal(data.type, undefined)
})

test('a completed one-off needs a future schedule; a supplied one re-arms the same task', async () => {
  const prisma = makeFakePrisma({ findFirstTrigger: { ...original, type: 'scheduled', nextRunAt: null,
    config: { ...original.config, interval_minutes: undefined, mode: 'once', at: '2026-01-01T09:00:00Z' } } })
  await assert.rejects(runScheduleTaskTool(makeContext(prisma), {
    id: original.id, instructions: 'new instructions',
  }), /no next run/)
  assert.equal(prisma.calls['agentTrigger.updateMany'], undefined)
  await runScheduleTaskTool(makeContext(prisma), { id: original.id, instructions: 'new instructions',
    schedule: { kind: 'once', at: '2999-01-01T09:00:00Z' } })
  const { data } = prisma.calls['agentTrigger.updateMany']![0] as { data: Record<string, unknown> }
  assert.equal((data.nextRunAt as Date).toISOString(), '2999-01-01T09:00:00.000Z')
  assert.equal(prisma.calls['agentTrigger.create'], undefined)
})

test('amendments refuse foreign ownership, a missing task, destination changes and concurrent cancellation', async () => {
  for (const trigger of [null, { ...original, config: { ...original.config, createdByUserId: 'other-user' } }]) {
    const prisma = makeFakePrisma({ findFirstTrigger: trigger })
    await assert.rejects(runScheduleTaskTool(makeContext(prisma), { id: original.id, instructions: 'new' }), /No active/)
    assert.equal(prisma.calls['agentTrigger.updateMany'], undefined)
  }
  const prisma = makeFakePrisma({ findFirstTrigger: original, updateCount: 0 })
  await assert.rejects(runScheduleTaskTool(makeContext(prisma), {
    id: original.id, instructions: 'new', target: 'elsewhere',
  }), /keeps its destination/)
  await assert.rejects(runScheduleTaskTool(makeContext(prisma), {
    id: original.id, instructions: 'new',
  }), /changed, was cancelled or is being dispatched/)
})

test('exact inspection returns complete instructions and the conversation before an amendment', async () => {
  const prompt = 'Disk space requirements. '.repeat(15)
  const prisma = makeFakePrisma({ findManyTriggers: [{ ...original, config: { ...original.config, prompt },
    targetChannel: { label: 'Hey' } }] })
  const result = await runListScheduledTasksTool(makeContext(prisma), { id: original.id })
  assert.ok(result.outputPreview.includes(prompt))
  assert.match(result.outputPreview, /thread thread-1/)
  const query = prisma.calls['agentTrigger.findMany']![0] as { where: { id: string } }
  assert.equal(query.where.id, original.id)
})

test('catalogue permits an instruction-only amendment; creation still requires its schedule', async () => {
  assert.deepEqual(BUILTIN_TOOL_DEFINITIONS.find(tool => tool.id === 'schedule_task')?.parameters.required, ['instructions'])
  await assert.rejects(runScheduleTaskTool(makeContext(makeFakePrisma()), { instructions: 'new task' }), /schedule.kind/)
})
