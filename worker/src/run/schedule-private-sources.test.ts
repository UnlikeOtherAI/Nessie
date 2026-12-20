import assert from 'node:assert/strict'
import test from 'node:test'

import { createConsumedSourceSink } from './execute/disclosure-basis.js'
import { runScheduleTaskTool } from './schedule-tools.js'
import { makeContext, makeFakePrisma } from './schedule-tools.fixture.js'

/**
 * A scheduled task's saved instructions travel to its fire with no basis or
 * lineage (`trigger-run.ts` posts them as an unstamped kickoff). So after a
 * shared agent read private conversation, a task may report only into the room
 * those words came from
 * (docs/standards/disclosure-boundaries/private-conversation-lineage.md →
 * "Where a private conversation's material may go").
 */

const FUTURE_ISO = '2999-01-01T09:00:00.000Z'

const withSources = (
  prisma: ReturnType<typeof makeFakePrisma>,
  sources: Array<{ author: string | null; channel: string }>,
  agentKind: 'shared' | 'personal_assistant' = 'shared',
) => {
  const sink = createConsumedSourceSink()
  for (const source of sources) {
    sink.addPrivateConversationSource({ sourceAuthorUserId: source.author, sourceChannelId: source.channel })
  }
  return { ...makeContext(prisma, { agentKind }), consumedSources: sink }
}

const elsewhere = () => makeFakePrisma({ channel: { id: 'channel-2', label: 'research' },
  thread: { id: 'thread-2' }, binding: { id: 'binding-1' } })

test('a task made from this private room may report back into it', async () => {
  const prisma = makeFakePrisma()
  await runScheduleTaskTool(withSources(prisma, [{ author: 'user-1', channel: 'channel-1' },
    { author: 'user-2', channel: 'channel-1' }]), {
    instructions: 'Zítra ráno shrň, co jsme tu probrali.', schedule: { kind: 'once', at: FUTURE_ISO } })
  const create = (prisma.calls['agentTrigger.create'] as Array<{ data: Record<string, unknown> }>)[0]!
  assert.equal(create.data.targetChannelId, 'channel-1')
})

test('private words never ride a task into another room, even the author\'s own', async () => {
  for (const sources of [[{ author: 'user-1', channel: 'channel-1' }],
    [{ author: null, channel: 'channel-1' }]]) {
    const prisma = elsewhere()
    await assert.rejects(runScheduleTaskTool(withSources(prisma, sources), {
      instructions: 'post the summary to research', schedule: { kind: 'interval', every_minutes: 60 },
      target: 'research' }), /can only report back into this conversation/)
    assert.equal(prisma.calls['agentTrigger.create'], undefined)
  }
})

test('words recalled from another private room do not ride a task home either', async () => {
  const prisma = makeFakePrisma()
  await assert.rejects(runScheduleTaskTool(withSources(prisma, [{ author: 'user-1', channel: 'channel-1' },
    { author: 'user-1', channel: 'another-private-room' }]), {
    instructions: 'remind me', schedule: { kind: 'once', at: FUTURE_ISO } }), /can only report back/)
  assert.equal(prisma.calls['agentTrigger.create'], undefined)
})

test('an amendment keeps its destination, so it is held to the same rule', async () => {
  const original = { id: '9162cbb3-7b39-4298-8014-25d6de6c4fec',
    name: 'Digest', enabled: true, status: 'active', type: 'interval',
    nextRunAt: new Date('2999-01-01T00:05:00Z'), targetChannelId: 'channel-2', targetThreadId: 'thread-2',
    config: { prompt: 'Post the digest', interval_minutes: 60, createdViaTool: true, createdByUserId: 'user-1' } }
  const prisma = makeFakePrisma({ findFirstTrigger: original })
  await assert.rejects(runScheduleTaskTool(withSources(prisma, [{ author: 'user-1', channel: 'channel-1' }]), {
    id: original.id, instructions: 'include what I told you privately' }), /can only report back/)
  assert.equal(prisma.calls['agentTrigger.updateMany'], undefined)
})

test('a run with nothing private, and the Personal Assistant, keep scheduling anywhere they could', async () => {
  const shared = elsewhere()
  await runScheduleTaskTool(withSources(shared, []), { instructions: 'post to research',
    schedule: { kind: 'interval', every_minutes: 60 }, target: 'research' })
  assert.equal((shared.calls['agentTrigger.create'] as unknown[]).length, 1)
  const assistant = elsewhere()
  await runScheduleTaskTool(withSources(assistant, [{ author: 'user-1', channel: 'channel-1' }], 'personal_assistant'),
    { instructions: 'post to research', schedule: { kind: 'interval', every_minutes: 60 }, target: 'research' })
  assert.equal((assistant.calls['agentTrigger.create'] as unknown[]).length, 1)
})
