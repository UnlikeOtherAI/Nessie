import assert from 'node:assert/strict'
import test from 'node:test'

import { channelInTeamWhere } from '@nessie/db'
import { computeInitialScheduleRunAt } from '@nessie/runtime'
import {
  runCancelScheduledTaskTool,
  runListScheduledTasksTool,
  runScheduleTaskTool,
} from './schedule-tools.js'
import { describeScheduleDestination } from './schedule-target.js'
import { assertDirectoryScope } from './channel-scope.test-support.js'
import { makeContext, makeFakePrisma } from './schedule-tools.fixture.js'

const FUTURE_ISO = '2999-01-01T09:00:00.000Z'

test('computeInitialScheduleRunAt: one-off returns the requested instant', () => {
  const result = computeInitialScheduleRunAt({
    config: { mode: 'once', at: FUTURE_ISO },
    now: new Date('2026-01-01T00:00:00.000Z'),
    type: 'scheduled',
  })
  assert.equal(result?.toISOString(), FUTURE_ISO)
})

test('computeInitialScheduleRunAt: recurring cron returns the next fire', () => {
  const now = new Date('2026-01-01T08:00:00.000Z')
  const result = computeInitialScheduleRunAt({
    config: { cron: '0 9 * * *', timezone: 'UTC' },
    now,
    type: 'scheduled',
  })
  assert.equal(result?.toISOString(), '2026-01-01T09:00:00.000Z')
})

test('computeInitialScheduleRunAt: interval returns now + minutes', () => {
  const now = new Date('2026-01-01T00:00:00.000Z')
  const result = computeInitialScheduleRunAt({
    config: { interval_minutes: 30 },
    now,
    type: 'interval',
  })
  assert.equal(result?.toISOString(), '2026-01-01T00:30:00.000Z')
})

test('computeInitialScheduleRunAt: invalid cron yields null', () => {
  const result = computeInitialScheduleRunAt({
    config: { cron: 'not a cron' },
    now: new Date('2026-01-01T00:00:00.000Z'),
    type: 'scheduled',
  })
  assert.equal(result, null)
})

test('a missing delivery channel never silently becomes a schedule in this chat', async () => {
  const prisma = makeFakePrisma()
  const context = makeContext(prisma)
  const check = {
    instructions: 'Check the Lumen project budget. Notify me only on overspend.',
    schedule: { kind: 'recurring', cron: '0 9 * * 1,4', timezone: 'UTC' },
  }
  for (const target of ['Lumen project', '00000000-0000-4000-8000-000000000001']) {
    await assert.rejects(runScheduleTaskTool(context, { ...check, target }), /channel_find.*retry without target/)
  }
  const writes = () => (prisma.calls['agentTrigger.create'] ?? []) as { data: { targetChannelId: string } }[]
  assert.equal(writes().length, 0)
  await runScheduleTaskTool(context, check)
  assert.deepEqual(writes().map(({ data }) => data.targetChannelId), [context.channel.id])
})

test('schedule_task one-off into the current conversation creates a trigger', async () => {
  const prisma = makeFakePrisma()
  const result = await runScheduleTaskTool(makeContext(prisma), {
    instructions: 'Research the James Webb telescope and summarise here',
    schedule: { kind: 'once', at: FUTURE_ISO },
    name: 'JWST one-off',
  })

  assert.equal(result.toolName, 'schedule_task')
  const create = (prisma.calls['agentTrigger.create'] as Array<{ data: Record<string, unknown> }>)[0]!
  assert.equal(create.data.type, 'scheduled')
  assert.equal(create.data.agentId, 'agent-1')
  assert.equal(create.data.targetChannelId, 'channel-1')
  assert.equal(create.data.targetThreadId, 'thread-1')
  assert.equal((create.data.nextRunAt as Date).toISOString(), FUTURE_ISO)
  const config = create.data.config as Record<string, unknown>
  assert.equal(config.mode, 'once')
  assert.equal(config.prompt, 'Research the James Webb telescope and summarise here')
  assert.equal(config.createdViaTool, true)
  assert.equal(config.createdByUserId, 'user-1')
  assert.deepEqual(config.launchOrigin, {
    organizationId: 'org-1',
    projectId: 'project-1',
    teamId: 'team-1',
    userId: 'user-1',
  })
  // No channel lookup or binding check for the current conversation.
  assert.equal(prisma.calls['channel.findFirst'], undefined)
  assert.equal(prisma.calls['channel.findMany'], undefined)
  assert.equal(prisma.calls['agentBinding.findFirst'], undefined)
})

test('a one-off asked for a conversation of its own is told it returns to this chat', () => {
  const target = { label: '#general', threadId: 'thread-1' }
  const stays = { threadId: 'thread-1', created: false }
  assert.match(describeScheduleDestination(target, stays, { conversation: 'own', oneOff: true }),
    /A one-off returns to this chat/)
  assert.equal(describeScheduleDestination(target, stays, { conversation: 'here', oneOff: true }), '#general')
  assert.match(describeScheduleDestination(target, { threadId: 'own-1', created: true },
    { conversation: 'own', oneOff: false }), /a conversation of its own \(threadId=own-1\)/)
})

test('schedule_task refuses user-owned work without an active billing team', async () => {
  const prisma = makeFakePrisma()
  await assert.rejects(
    runScheduleTaskTool(makeContext(prisma, { teamId: null }), {
      instructions: 'No ambiguous billing scope',
      schedule: { kind: 'once', at: FUTURE_ISO },
    }),
    /requires an active team/,
  )
  assert.equal(prisma.calls['agentTrigger.create'], undefined)
})

test('schedule_task recurring stores cron config', async () => {
  const prisma = makeFakePrisma()
  await runScheduleTaskTool(makeContext(prisma), {
    instructions: 'Daily standup digest',
    schedule: { kind: 'recurring', cron: '0 9 * * 1-5', timezone: 'Europe/London' },
  })
  const create = (prisma.calls['agentTrigger.create'] as Array<{ data: Record<string, unknown> }>)[0]!
  const config = create.data.config as Record<string, unknown>
  assert.equal(config.cron, '0 9 * * 1-5')
  assert.equal(config.timezone, 'Europe/London')
})

test('schedule_task never counts the schedules already held before creating another', async () => {
  const prisma = makeFakePrisma()
  await runScheduleTaskTool(makeContext(prisma), {
    instructions: 'the twenty-sixth',
    schedule: { kind: 'interval', every_minutes: 60 },
  })
  assert.equal(prisma.calls['agentTrigger.count'], undefined, 'no count is read')
  assert.equal((prisma.calls['agentTrigger.create'] ?? []).length, 1)
})

test('schedule_task rejects a one-off in the past', async () => {
  const prisma = makeFakePrisma()
  await assert.rejects(
    () =>
      runScheduleTaskTool(makeContext(prisma), {
        instructions: 'too late',
        schedule: { kind: 'once', at: '2000-01-01T00:00:00.000Z' },
      }),
    /in the future/,
  )
})

test('schedule_task rejects an unknown schedule kind', async () => {
  const prisma = makeFakePrisma()
  await assert.rejects(
    () =>
      runScheduleTaskTool(makeContext(prisma), {
        instructions: 'x',
        schedule: { kind: 'someday' },
      }),
    /schedule\.kind/,
  )
})

test('schedule_task into another channel requires the agent to be a member', async () => {
  const prisma = makeFakePrisma({
    channel: { id: 'channel-2', label: 'research' },
    thread: { id: 'thread-2' },
    binding: null,
  })
  await assert.rejects(
    () =>
      runScheduleTaskTool(makeContext(prisma), {
        instructions: 'post to research',
        schedule: { kind: 'interval', every_minutes: 60 },
        target: 'research',
      }),
    /not a member/,
  )
  // Refused before the room's General is looked up or made: a refusal leaves no thread behind.
  assert.equal(prisma.calls['thread.findFirst'], undefined)
})

test('schedule_task: personal assistant reaches the owner\'s channels without a binding', async () => {
  const prisma = makeFakePrisma({
    channel: { id: 'channel-2', label: 'general' },
    thread: { id: 'thread-2' },
    binding: null, // unbound — must not matter for the personal assistant
  })
  const result = await runScheduleTaskTool(
    makeContext(prisma, { agentKind: 'personal_assistant' }),
    {
      instructions: 'post the weekly update',
      schedule: { kind: 'interval', every_minutes: 60 },
      target: 'general',
    },
  )

  assert.equal(result.toolName, 'schedule_task')
  const create = (prisma.calls['agentTrigger.create'] as Array<{ data: Record<string, unknown> }>)[0]!
  assert.equal(create.data.targetChannelId, 'channel-2')
  assert.equal(create.data.targetThreadId, 'thread-2', 'the named room\'s General, resolved as the task is written')
  // No binding lookup: the personal assistant acts as its owner, so the bot does
  // not need its own binding to the target channel.
  assert.equal(prisma.calls['agentBinding.findFirst'], undefined)
  // Channel resolution is scoped to what the owner can see (public + member),
  // never org-wide: a private channel the owner isn't in must not resolve.
  const lookup = (
    prisma.calls['channel.findMany'] as Array<{ where: { AND: Array<Record<string, unknown>> } }>
  )[0]!
  assert.deepEqual(lookup.where.AND[0], {
    organizationId: 'org-1',
    // The run's team bounds the owner's reach before visibility does.
    AND: [channelInTeamWhere('team-1', 'user-1'), { OR: [
      { systemChannelType: null }, { systemChannelType: { not: 'client_channel' } },
    ] }],
    OR: [{ visibility: 'public' }, { members: { some: { userId: 'user-1' } } }],
  })
  assertDirectoryScope(lookup.where.AND[0], { organizationId: 'org-1', teamId: 'team-1', userId: 'user-1' })
})

test('schedule_task rejects ambiguous bare channel names', async () => {
  const prisma = makeFakePrisma({
    channel: [
      {
        id: 'channel-2',
        label: 'general',
        slug: 'general',
        project: { id: 'Default-project', name: 'Default Project', channelRoot: false },
        team: { name: 'Default Team', project: { name: 'Legacy anchor' } },
      },
      {
        id: 'channel-3',
        label: 'General',
        slug: 'general',
        project: { id: 'Ops-project', name: 'Ops Project', channelRoot: false },
        team: { name: 'Ops Team', project: { name: 'Legacy anchor' } },
      },
    ],
    thread: { id: 'thread-2' },
    binding: { id: 'binding-1' },
  })

  await assert.rejects(
    () =>
      runScheduleTaskTool(makeContext(prisma), {
        instructions: 'post to general',
        schedule: { kind: 'interval', every_minutes: 60 },
        target: 'general',
      }),
    /ambiguous.*default-project\/general.*ops-project\/general/is,
  )
  assert.equal(prisma.calls['agentTrigger.create'], undefined)
})

test('schedule_task resolves scoped channel slugs', async () => {
  const prisma = makeFakePrisma({
    channel: [
      {
        id: 'channel-2',
        label: 'general',
        slug: 'general',
        project: { id: 'Default-project', name: 'Default Project', channelRoot: false },
        team: { name: 'Default Team', project: { name: 'Legacy anchor' } },
      },
      {
        id: 'channel-3',
        label: 'General',
        slug: 'general',
        project: { id: 'Ops-project', name: 'Ops Project', channelRoot: false },
        team: { name: 'Ops Team', project: { name: 'Legacy anchor' } },
      },
    ],
    thread: { id: 'thread-3' },
    binding: { id: 'binding-1' },
  })

  await runScheduleTaskTool(makeContext(prisma), {
    instructions: 'post to scoped general',
    schedule: { kind: 'interval', every_minutes: 60 },
    target: 'ops-project/general',
  })

  const create = (prisma.calls['agentTrigger.create'] as Array<{ data: Record<string, unknown> }>)[0]!
  assert.equal(create.data.targetChannelId, 'channel-3')
})

test('schedule_task into another channel succeeds when bound', async () => {
  const prisma = makeFakePrisma({
    channel: { id: 'channel-2', label: 'research' },
    thread: { id: 'thread-2' },
    binding: { id: 'binding-1' },
  })
  await runScheduleTaskTool(makeContext(prisma), {
    instructions: 'post to research',
    schedule: { kind: 'interval', every_minutes: 60 },
    target: 'research',
  })
  const create = (prisma.calls['agentTrigger.create'] as Array<{ data: Record<string, unknown> }>)[0]!
  assert.equal(create.data.targetChannelId, 'channel-2')
  assert.equal(create.data.targetThreadId, 'thread-2')
})

test('list_scheduled_tasks reports nothing when empty', async () => {
  const prisma = makeFakePrisma({ findManyTriggers: [] })
  const result = await runListScheduledTasksTool(makeContext(prisma))
  assert.match(result.outputPreview, /no scheduled tasks/i)
  assert.match(result.outputPreview, /No built-in calendar editor/)
  assert.doesNotMatch(result.outputPreview, /list_watches/, 'only the Personal Assistant has watches')
})

test('list_scheduled_tasks points the Personal Assistant at its arrival watches', async () => {
  const prisma = makeFakePrisma({ findManyTriggers: [] })
  const assistant = makeContext(prisma, { agentKind: 'personal_assistant' })
  const result = await runListScheduledTasksTool({ ...assistant, resolvedBuiltinToolIds: new Set(['list_watches']) })
  assert.match(result.outputPreview, /no scheduled tasks\.\nArrival watches .* list_watches lists them\./i)
  // In a room it only visits, the assistant holds no watch tools, so it is pointed at none.
  const visiting = await runListScheduledTasksTool({ ...assistant, resolvedBuiltinToolIds: new Set() })
  assert.doesNotMatch(visiting.outputPreview, /list_watches/)
})

test('list_scheduled_tasks formats existing schedules', async () => {
  const prisma = makeFakePrisma({
    findManyTriggers: [
      {
        id: 'trigger-1',
        name: 'JWST',
        config: {
          prompt: 'research jwst',
          cron: '0 9 * * *',
          createdViaTool: true,
          createdByUserId: 'user-1',
        },
        enabled: true,
        status: 'active',
        nextRunAt: new Date('2026-01-01T09:00:00.000Z'),
        targetChannel: { label: 'research' },
      },
    ],
  })
  const result = await runListScheduledTasksTool(makeContext(prisma))
  assert.match(result.outputPreview, /trigger-1/)
  assert.match(result.outputPreview, /#research/)
  assert.match(result.outputPreview, /cron "0 9 \* \* \*"/)
  const available = await runListScheduledTasksTool({
    ...makeContext(prisma), resolvedBuiltinToolIds: new Set(['calendar_event_update']),
  })
  assert.match(available.outputPreview, /Check calendar access separately/)
  assert.doesNotMatch(available.outputPreview, /No built-in calendar editor/)
})

const TASK_ID = '39357f15-c4ea-4c0e-ad92-e42af199cb11'

test('a message reference cannot look up or change a schedule, even with a matching name', async () => {
  const prisma = makeFakePrisma()
  const ctx = makeContext(prisma)
  const id = '#d39d9a'
  await assert.rejects(runListScheduledTasksTool(ctx, { id }), /task UUID/)
  await assert.rejects(runScheduleTaskTool(ctx, { id, instructions: 'Check again' }), /task UUID/)
  for (const invalid of [id, '', null, 2]) {
    await assert.rejects(runCancelScheduledTaskTool(ctx, { id: invalid, name: 'JWST' }), /task UUID/)
  }
  assert.deepEqual(Object.keys(prisma.calls), [])
})

test('cancellation uses the supplied UUID first and only matches by name without one', async () => {
  for (const [input, expected] of [
    [{ name: ' JWST ' }, { name: { equals: 'JWST', mode: 'insensitive' } }],
    [{ id: TASK_ID.toUpperCase(), name: 'Different' }, { id: TASK_ID }],
  ] as const) {
    const prisma = makeFakePrisma()
    await assert.rejects(runCancelScheduledTaskTool(makeContext(prisma), input), /No scheduled task found/)
    const query = prisma.calls['agentTrigger.findFirst']![0] as { where: { AND: unknown[] } }
    assert.deepEqual(query.where.AND.at(-1), expected)
    assert.equal(prisma.calls['agentTrigger.updateMany'], undefined)
  }
})

test('cancel_scheduled_task disables a matching trigger', async () => {
  const updatedAt = new Date('2026-12-02')
  const config = { createdViaTool: true, createdByUserId: 'user-1' }
  const prisma = makeFakePrisma({
    findFirstTrigger: {
      id: TASK_ID,
      name: 'JWST',
      enabled: true,
      config,
      updatedAt,
    },
  })
  const result = await runCancelScheduledTaskTool(makeContext(prisma), { id: TASK_ID })
  const update = prisma.calls['agentTrigger.updateMany']![0] as {
    data: Record<string, unknown>; where: { updatedAt: Date; AND: unknown[] }
  }
  assert.equal(update.where.updatedAt, updatedAt)
  assert.ok(update.where.AND.some(filter => JSON.stringify(filter) === JSON.stringify({ config: { equals: config } })))
  assert.equal(update.data.enabled, false)
  assert.equal(update.data.status, 'paused')
  assert.match(result.outputPreview, /Cancelled/)
})

test('cancel_scheduled_task refuses another user\'s schedule from an autonomous run', async () => {
  // No effectiveUserId on the context -> autonomous; must not cancel a user-owned task.
  const prisma = makeFakePrisma({
    findFirstTrigger: {
      id: TASK_ID,
      name: 'owned',
      enabled: true,
      config: { createdViaTool: true, createdByUserId: 'someone-else' },
    },
  })
  const ctx = makeContext(prisma)
  ;(ctx.actorContext.actor as { actorType: string }).actorType = 'agent'
  await assert.rejects(
    () => runCancelScheduledTaskTool(ctx, { id: TASK_ID }),
    /No scheduled task found/,
  )
  assert.equal(prisma.calls['agentTrigger.updateMany'], undefined)
})

test('a team-wide schedule with a human payer is outside the autonomous task tools', async () => {
  const routine = { id: TASK_ID, name: 'Team report', enabled: true, status: 'active',
    config: { createdViaTool: true, authorizerOrigin: { userId: 'user-1' } } }
  const autonomous = { ...routine, id: 'autonomous-1', config: { createdViaTool: true } }
  const prisma = makeFakePrisma({ findManyTriggers: [routine, autonomous], findFirstTrigger: routine })
  const context = makeContext(prisma)
  ;(context.actorContext.actor as { actorType: string }).actorType = 'agent'
  const result = await runListScheduledTasksTool(context)
  assert.ok(!result.outputPreview.includes(TASK_ID))
  assert.match(result.outputPreview, /autonomous-1/)
  assert.match(JSON.stringify(prisma.calls['agentTrigger.findMany']), /authorizerOrigin/)
  await assert.rejects(runScheduleTaskTool(context, { id: routine.id, instructions: 'Write the team report' }), /No active/)
  await assert.rejects(runCancelScheduledTaskTool(context, { id: routine.id }), /No scheduled task found/)
  assert.equal(prisma.calls['agentTrigger.updateMany'], undefined)
})

test('cancelling a task reports a concurrent change rather than overwriting it', async () => {
  const config = { createdViaTool: true, createdByUserId: 'user-1' }
  const prisma = makeFakePrisma({ findFirstTrigger: { id: TASK_ID, enabled: true, config }, updateCount: 0 })
  await assert.rejects(runCancelScheduledTaskTool(makeContext(prisma), { id: TASK_ID }), /task changed/)
})

test('cancel_scheduled_task errors when nothing matches', async () => {
  const prisma = makeFakePrisma({ findFirstTrigger: null })
  await assert.rejects(
    () => runCancelScheduledTaskTool(makeContext(prisma), { name: 'missing' }),
    /No scheduled task found/,
  )
})

test('cancel_scheduled_task requires an id or name', async () => {
  const prisma = makeFakePrisma()
  await assert.rejects(
    () => runCancelScheduledTaskTool(makeContext(prisma), {}),
    /requires either/,
  )
})

test('dashboard schedules retain destination and authorizer and list only this dashboard', async () => {
  const prisma = makeFakePrisma()
  const ctx = makeContext(prisma)
  ctx.channel.dashboardId = 'dashboard-1'
  const identity = { subject: 'uoa-user', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 3 }
  ctx.actorContext.actionContext.uoaIdentity = identity
  await runScheduleTaskTool(ctx, { instructions: 'Každé pondělí aktualizuj tenhle přehled.',
    schedule: { kind: 'recurring', cron: '0 9 * * 1', timezone: 'Europe/Prague' } })
  const created = (prisma.calls['agentTrigger.create'] as Array<{ data: Record<string, unknown> }>)[0]!.data
  assert.equal(created.targetChannelId, ctx.channel.id)
  assert.equal(created.targetThreadId, ctx.run.threadId)
  const config = created.config as { createdByUserId: string; launchOrigin: { userId: string; uoaIdentity: unknown } }
  assert.equal(config.createdByUserId, 'user-1')
  assert.equal(config.launchOrigin.userId, 'user-1')
  assert.deepEqual(config.launchOrigin.uoaIdentity, identity)
  await runListScheduledTasksTool(ctx)
  assert.ok(JSON.stringify(prisma.calls['agentTrigger.findMany']).includes(`"targetChannelId":"${ctx.channel.id}"`))
})
