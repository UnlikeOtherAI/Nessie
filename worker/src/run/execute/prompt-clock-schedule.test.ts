import assert from 'node:assert/strict'
import test from 'node:test'
import { buildPromptCacheKey, type ToolSchemaDescriptor } from '@nessie/runtime'
import { makeContext as makeScheduleContext, makeFakePrisma } from '../schedule-tools.fixture.js'
import { runScheduleTaskTool } from '../schedule-tools.js'
import { makeContext } from './prompt.fixture.js'
import { providerInputOriginOf } from './provenanced-provider-input.js'
import { buildModelPrompt } from './prompt.js'

test('a ten-minute schedule from the 21:39 preparation clock is future and keeps the stable cache anchor', async t => {
  const now = new Date('2026-10-07T21:39:26.789Z')
  t.mock.timers.enable({ apis: ['Date'], now: now.getTime() })
  const request = 'Remind me in ten minutes to check the laundry quotes.'
  const prompt = buildModelPrompt([], makeContext('Aria'), request, null, { now })
  const later = buildModelPrompt([], makeContext('Aria'), request, null, {
    now: new Date('2026-10-07T21:42:03.456Z'),
  })
  const tools: ToolSchemaDescriptor[] = [{ toolName: 'schedule_task', description: 'Schedule a task', inputSchema: {} }]
  assert.deepEqual(prompt[0], later[0])
  const key = buildPromptCacheKey('kimi-for-coding', prompt, tools)
  assert.ok(key)
  assert.equal(key, buildPromptCacheKey('kimi-for-coding', later, tools))

  const clock = prompt.find(message => message.content?.startsWith('Current date and time:'))
  assert.equal(clock?.role, 'system')
  const instant = clock?.content?.match(/^Current date and time: .+; exactly (\S+), at run preparation\./)?.[1]
  assert.ok(instant, 'the volatile clock must expose the exact UTC preparation instant')
  assert.equal(instant, now.toISOString())
  assert.notEqual(clock?.content, later.find(message => message.content?.startsWith('Current date and time:'))?.content)
  assert.doesNotMatch(prompt[0]?.content ?? '', /2026-10-07T21:/)

  // Exercise the typed tool input using an explicit offset, without simulating
  // a model's interpretation of the request. The real provider retest is separate.
  const delayMs = 10 * 60_000
  const at = new Date(Date.parse(instant) + delayMs).toISOString()
  const prisma = makeFakePrisma()
  const context = makeScheduleContext(prisma)
  const result = await runScheduleTaskTool(context, {
    instructions: 'Check the laundry quotes', schedule: { kind: 'once', at },
  })
  const created = (prisma.calls['agentTrigger.create'] as Array<{
    data: { nextRunAt: Date; config: { at: string } };
  }>)[0]!
  assert.equal(at, '2026-10-07T21:49:26.789Z')
  assert.equal(created.data.config.at, at)
  assert.equal(created.data.nextRunAt.getTime() - Date.now(), delayMs)
  assert.match(result.outputPreview, /21:49:26\.789Z/)

  // The former hour-rounded clock would resolve the same offset into the past.
  const roundedAt = new Date(Date.parse('2026-10-07T21:00:00.000Z') + delayMs).toISOString()
  await assert.rejects(runScheduleTaskTool(context, {
    instructions: 'Check the laundry quotes', schedule: { kind: 'once', at: roundedAt },
  }), /must be in the future/)
  assert.equal(prisma.calls['agentTrigger.create']?.length, 1)
})

test('scheduling guidance only appears for an admitted tool outside a dashboard', () => {
  const context = makeContext('Aria')
  const prompt = (hasScheduleTask: boolean, hasCalendarUpdate = false, hasCalendarSearch = false) =>
    buildModelPrompt([], context, 'Hello', null, { hasScheduleTask, hasCalendarUpdate, hasCalendarSearch })
      .map(message => message.content).join('\n')
  const guidance = /Checks use schedule_task without a calendar/
  assert.doesNotMatch(prompt(false), guidance)
  assert.match(prompt(true), guidance)
  assert.doesNotMatch(prompt(false), /calendar editor/)
  assert.match(prompt(true), /For meetings explain missing access/)
  assert.doesNotMatch(prompt(true, true), /No built-in calendar editor/)
  assert.match(prompt(true, true), /For meeting edits, verify calendar access first/)
  assert.doesNotMatch(prompt(true, true), /calendar_events_list/)
  assert.match(prompt(true, true, true), /For meetings use calendar_events_list first.*approval/)
  assert.match(prompt(true, false, true), /No built-in calendar editor/)
  const turns = buildModelPrompt([{ role: 'assistant', content: 'Give me the ID and I can move it.' }],
    context, 'Can you?', null, { hasScheduleTask: true })
  const editor = turns.findIndex(turn => turn.content?.includes('No built-in calendar editor'))
  const previous = turns.findIndex(turn => turn.role === 'assistant')
  assert.ok(previous >= 0 && previous < editor && editor < turns.length - 1)
  assert.equal(providerInputOriginOf(turns[editor]!), 'run_facts')
  assert.match(turns[editor]?.content ?? '', /Pick missing days\/times yourself/)
  assert.match(turns[editor]?.content ?? '', /Put projects in instructions, omit target unless posting elsewhere/)
  context.channel.dashboardId = '00000000-0000-4000-8000-000000000001'
  assert.doesNotMatch(prompt(true), guidance)
  assert.doesNotMatch(prompt(true), /calendar editor/)
  assert.match(prompt(true), /Schedule updates into this conversation/)
})
