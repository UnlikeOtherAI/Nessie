import assert from 'node:assert/strict'
import test from 'node:test'
import { BUILTIN_TOOL_DEFINITIONS, ToolCatalog, computeInitialScheduleRunAt } from '@nessie/runtime'
import { builtinCatalogOperations } from './tool-catalog-adapter.js'
import { runScheduleMessageTool } from './schedule-message-tool.js'
import { makeContext, makeFakePrisma } from './schedule-tools.fixture.js'
import { clientsReplyRunHolds, websiteChatRunHolds } from './execute/clients-reply-setup.js'
import { ticketWorkToolRefusal } from './execute/ticket-work-setup.js'
import { TICKET_WORK_PURPOSE } from '@nessie/schemas'
import { authorizeToolCall, resolveAgentTools } from './tool-policy.js'

test('exact messages are saved without creating a visible message or a run', async () => {
  const prisma = makeFakePrisma()
  const result = await runScheduleMessageTool(makeContext(prisma), {
    content: '  Good morning!\nČas na kávu.  ',
    schedule: { kind: 'recurring', cron: '0 7 * * *', timezone: 'Europe/Prague' },
  })
  assert.equal(result.toolName, 'schedule_message')
  const created = prisma.calls['agentTrigger.create']![0] as { data: { config: Record<string, unknown> } }
  assert.deepEqual(created.data.config['scheduledMessage'], {
    content: '  Good morning!\nČas na kávu.  ', basis: [], privateSources: [],
  })
  assert.equal(created.data.config['timezone'], 'Europe/Prague')
  assert.equal(prisma.calls['message.create'], undefined)
})

test('wall-clock delivery uses recipient zone across DST instead of the server zone', () => {
  for (const [now, zone, expected] of [
    ['2026-03-28T23:00:00Z', 'Europe/Prague', '2026-03-29T05:00:00.000Z'],
    ['2026-10-24T23:00:00Z', 'Europe/Prague', '2026-10-25T06:00:00.000Z'],
    ['2026-10-17T01:00:00Z', 'America/New_York', '2026-10-17T11:00:00.000Z'],
  ]) {
    assert.equal(computeInitialScheduleRunAt({ type: 'scheduled', now: new Date(now!),
      config: { cron: '0 7 * * *', timezone: zone } })?.toISOString(), expected)
  }
})

test('local schedules require an explicit valid recipient timezone or ISO offset', async () => {
  for (const schedule of [
    { kind: 'recurring', cron: '0 7 * * *' },
    { kind: 'recurring', cron: '0 7 * * *', timezone: 'Nonsense/Unknown' },
    { kind: 'once', at: '2099-10-17T07:00:00' },
  ]) {
    const prisma = makeFakePrisma()
    await assert.rejects(runScheduleMessageTool(makeContext(prisma), { content: 'Hello', schedule }))
    assert.equal(prisma.calls['agentTrigger.create'], undefined)
  }
})

test('every agent holds scheduling despite a disabled registry or ordinary per-agent policy', () => {
  const ids = ['schedule_message', 'schedule_task', 'list_scheduled_tasks', 'cancel_scheduled_task']
  const policy = Object.fromEntries(ids.map(id => [id, false]))
  for (const kind of ['shared', 'personal_assistant'] as const) {
    for (const parent of [null, 'parent-agent']) {
      const tools = resolveAgentTools(new Set(), [...BUILTIN_TOOL_DEFINITIONS], policy, parent, kind)
      for (const id of ids) {
        assert.equal(tools.allowedIds.has(id), true, `${kind} ${parent} ${id}`)
        const decision = authorizeToolCall(id, new Set(), [...BUILTIN_TOOL_DEFINITIONS], policy, parent, kind)
        assert.equal(decision.allowed, true)
      }
    }
  }
})


test('untrusted customer runs and person-less runs cannot arm saved messages', async () => {
  assert.equal(clientsReplyRunHolds('schedule_message'), false)
  assert.equal(websiteChatRunHolds('schedule_message'), false)
  assert.ok(ticketWorkToolRefusal('schedule_message', {
    actionContext: { requestId: 'scheduling-test', purpose: TICKET_WORK_PURPOSE },
  }))
  const context = makeContext(makeFakePrisma())
  context.actorContext.actor = { ...context.actorContext.actor, actorType: 'agent' }
  await assert.rejects(runScheduleMessageTool(context, { content: 'spam',
    schedule: { kind: 'interval', every_minutes: 1 } }), /trusted human authorizer/)
})


test('scheduling schemas are active initially and survive catalog restore/release', () => {
  const ids = ['schedule_message', 'schedule_task', 'list_scheduled_tasks', 'cancel_scheduled_task']
  const definitions = BUILTIN_TOOL_DEFINITIONS.filter(tool => ids.includes(tool.id))
  const catalog = new ToolCatalog(builtinCatalogOperations(definitions))
  for (const id of ids) assert.equal(catalog.isActive(id), true)
  catalog.restore([])
  catalog.execute({ action: 'release', operationIds: ids })
  assert.deepEqual(catalog.snapshot().activeIds, [...ids].sort())
})

test('weekday local seven oclock is expressible directly in the message tool', async () => {
  const prisma = makeFakePrisma()
  await runScheduleMessageTool(makeContext(prisma), { content: 'Weekday update',
    schedule: { kind: 'recurring', cron: '0 7 * * 1-5', timezone: 'America/New_York' } })
  const created = prisma.calls['agentTrigger.create']![0] as { data: { config: Record<string, unknown> } }
  assert.equal(created.data.config['cron'], '0 7 * * 1-5')
  assert.equal(created.data.config['timezone'], 'America/New_York')
})
