import assert from 'node:assert/strict'

import type { PrismaClient } from '@prisma/client'

import { conversationPlaceFacts } from '../../src/run/execute/run-conversation-note.js'
import {
  createSourceTrigger, withSourceRoom, type SourceSeed,
} from '../../../packages/team-admin/test/agent-source-conversation-fixture.js'
import { runDatabaseTest } from './support.js'

/**
 * Where a run's conversation sits, said as a run fact
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D3): to the
 * routine's own run and to the DM person's own turn, naming only what the
 * person may read, and recording a named project's scope.
 */

type Recorded = Array<{ scopeType: string; scopeId: string }>

const facts = async (prisma: PrismaClient, seed: SourceSeed, run: { threadId: string; triggerId?: string | null },
  input: { interactive: boolean; requesterUserId: string | null }, channelId = seed.dmId) => {
  const recorded: Recorded = []
  const context = { agent: { id: seed.agentId }, channel: { id: channelId },
    run: { triggerId: null, ...run }, consumedSources: { add: (scope: Recorded[number]) => recorded.push(scope) } }
  return { text: await conversationPlaceFacts(prisma, context as never, input), recorded }
}

const routine = { interactive: false, requesterUserId: null }

runDatabaseTest('the routine\'s own run is told where it was set up, in this DM only', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const own = await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId } })
    const trigger = await createSourceTrigger(prisma, seed, { name: 'Weekly review', reportThreadId: own.id,
      config: { cron: '0 9 * * 1', createdByUserId: seed.personId } })
    const { text } = await facts(prisma, seed, { threadId: own.id, triggerId: trigger.id }, routine)
    assert.match(text ?? '', new RegExp(`set up in another conversation of this DM \\(threadId=${seed.chatId}\\)`))
    assert.match(text ?? '', new RegExp(`"Weekly review" \\(id ${trigger.id}\\)`))

    // A run at its target is not told it was set up elsewhere.
    const atTarget = await facts(prisma, seed, { threadId: seed.chatId, triggerId: trigger.id }, routine)
    assert.doesNotMatch(atTarget.text ?? '', /set up in another conversation/)

    // A trigger whose target is another room is never named, even by a run in this DM.
    const roomTrigger = await createSourceTrigger(prisma, seed, { targetChannelId: seed.roomId,
      targetThreadId: seed.roomThreadId })
    const elsewhere = await facts(prisma, seed, { threadId: seed.secondChatId, triggerId: roomTrigger.id }, routine)
    assert.equal(elsewhere.text, null)
  })
})

runDatabaseTest('the person\'s own turn hears what reports here; nobody else\'s turn does', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const own = await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId } })
    await createSourceTrigger(prisma, seed, { name: 'Mine', reportThreadId: own.id,
      config: { cron: '0 9 * * 1', createdByUserId: seed.personId } })
    // A teammate's team trigger: the person may not read its name, so it has no id either.
    const theirs = await createSourceTrigger(prisma, seed, { name: 'Teammate plan', reportThreadId: own.id,
      config: { cron: '0 9 * * 1', authorUserId: seed.teammateId } })
    const person = { interactive: true, requesterUserId: seed.personId }
    const { text } = await facts(prisma, seed, { threadId: own.id }, person)
    assert.match(text ?? '', /"Mine" \(id [0-9a-f-]+\)/)
    assert.match(text ?? '', /a schedule source/)
    assert.doesNotMatch(text ?? '', new RegExp(theirs.id))
    assert.doesNotMatch(text ?? '', /Teammate plan/)
    assert.doesNotMatch(text ?? '', /set up in another conversation/, 'a person\'s turn is not the routine\'s')

    assert.equal((await facts(prisma, seed, { threadId: seed.secondChatId }, person)).text, null,
      'a chat nothing reports into says nothing')
    assert.equal((await facts(prisma, seed, { threadId: own.id },
      { interactive: true, requesterUserId: seed.teammateId })).text, null, 'only the DM\'s own person')
  })
})

runDatabaseTest('a named project records its scope; an unreadable one is "this project\'s tickets"', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const bound = await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId } })
    const binding = await prisma.agentConversationBinding.create({ data: { channelId: seed.dmId,
      agentId: seed.agentId, threadId: bound.id, kind: 'project', projectId: seed.projectId } })
    const person = { interactive: true, requesterUserId: seed.personId }
    const named = await facts(prisma, seed, { threadId: bound.id }, person)
    assert.match(named.text ?? '', new RegExp(`tickets \\(id ${binding.id}\\)`))
    assert.deepEqual(named.recorded, [{ scopeType: 'project', scopeId: seed.projectId }])

    await prisma.projectMember.deleteMany({ where: { projectId: seed.projectId, userId: seed.personId } })
    const unnamed = await facts(prisma, seed, { threadId: bound.id }, person)
    assert.match(unnamed.text ?? '', /this project's tickets/)
    assert.doesNotMatch(unnamed.text ?? '', new RegExp(binding.id))
    assert.deepEqual(unnamed.recorded, [])
  })
})
