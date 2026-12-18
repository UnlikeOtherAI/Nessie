import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'

import { runConversationFacts } from '../../src/run/execute/run-conversation-facts.js'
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

type Input = {
  interactive: boolean; requesterUserId: string | null; readerUserId?: string | null; hasMoveTool?: boolean
}
type Confinement = { isHandoffTurn?: boolean; clientsReply?: boolean; confined?: boolean; emailTriggerReply?: boolean;
  sentryTriage?: boolean; delegationInvocationId?: string }

const facts = async (prisma: PrismaClient, seed: SourceSeed, run: { threadId: string; triggerId?: string | null },
  input: Input, channelId = seed.dmId, confinement: Confinement = {}) => {
  const recorded: Recorded = []
  const assembled: Recorded = []
  // Only the assembled phase may be written: the note is read before the person's turn opens.
  const sink = { add: (scope: Recorded[number]) => recorded.push(scope),
    assembled: () => ({ add: (scope: Recorded[number]) => { assembled.push(scope); recorded.push(scope) } }) }
  const context = { agent: { id: seed.agentId }, channel: { id: channelId },
    run: { triggerId: null, delegationInvocationId: confinement.delegationInvocationId ?? null, ...run },
    consumedSources: sink,
    ...(confinement.emailTriggerReply ? { emailTriggerReply: {} } : {}),
    ...(confinement.sentryTriage ? { sentryTriageScope: { projectId: seed.projectId } } : {}) }
  const { text, offerMove } = await conversationPlaceFacts(prisma, context as never, {
    interactive: input.interactive, requesterUserId: input.requesterUserId,
    readerUserId: input.readerUserId === undefined ? seed.personId : input.readerUserId,
    hasMoveTool: input.hasMoveTool ?? false, ownsTurn: async () => true,
    run: { isHandoffTurn: confinement.isHandoffTurn ?? false, clientsReply: confinement.clientsReply ?? false,
      confined: confinement.confined ?? false },
  })
  assert.deepEqual(assembled, recorded, 'every scope the note records is assembled context')
  assert.equal(offerMove, Boolean(text?.includes('agent_conversation_move')))
  return { text, recorded }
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

runDatabaseTest('a confined or delegated run hears nothing about this conversation', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const own = await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId } })
    const trigger = await createSourceTrigger(prisma, seed, { name: 'Weekly review', reportThreadId: own.id,
      config: { cron: '0 9 * * 1', createdByUserId: seed.personId } })
    const run = { threadId: own.id, triggerId: trigger.id }
    assert.match((await facts(prisma, seed, run, routine)).text ?? '', /Weekly review/, 'the control hears it')
    for (const confinement of [{ emailTriggerReply: true }, { sentryTriage: true }, { clientsReply: true },
      { confined: true }, { delegationInvocationId: seed.chatId }, { isHandoffTurn: true }] satisfies Confinement[]) {
      const { text, recorded } = await facts(prisma, seed, run, routine, seed.dmId, confinement)
      assert.equal(text, null, JSON.stringify(confinement))
      assert.deepEqual(recorded, [])
    }
  })
})

runDatabaseTest('a run a move left behind is not told the old conversation is its own', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const old = await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId } })
    const moved = await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId } })
    const trigger = await createSourceTrigger(prisma, seed, { name: 'Weekly review', reportThreadId: moved.id,
      config: { cron: '0 9 * * 1', createdByUserId: seed.personId } })
    const { text } = await facts(prisma, seed, { threadId: old.id, triggerId: trigger.id }, routine)
    assert.doesNotMatch(text ?? '', /reports into this conversation of its own/)
    const now = await facts(prisma, seed, { threadId: moved.id, triggerId: trigger.id }, routine)
    assert.match(now.text ?? '', /reports into this conversation of its own/)
  })
})

runDatabaseTest('an unattended run that does not read as the DM\'s person names sources by kind only', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const bound = await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId } })
    await prisma.agentConversationBinding.create({ data: { channelId: seed.dmId,
      agentId: seed.agentId, threadId: bound.id, kind: 'project', projectId: seed.projectId } })
    const trigger = await createSourceTrigger(prisma, seed, { name: 'Weekly review', reportThreadId: bound.id,
      config: { cron: '0 9 * * 1', createdByUserId: seed.personId } })
    const asAgent = await facts(prisma, seed, { threadId: bound.id, triggerId: trigger.id },
      { ...routine, readerUserId: null })
    assert.match(asAgent.text ?? '', /this project's tickets/)
    assert.match(asAgent.text ?? '', /a schedule source/)
    assert.doesNotMatch(asAgent.text ?? '', /Weekly review|\(id /)
    assert.deepEqual(asAgent.recorded, [])
  })
})

runDatabaseTest('only the person\'s own turn, holding the tool, is told agent_conversation_move moves what reports here',
  async () => {
    await withSourceRoom(async (prisma, seed) => {
      const own = await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId } })
      const trigger = await createSourceTrigger(prisma, seed, { name: 'Weekly review', reportThreadId: own.id,
        config: { cron: '0 9 * * 1', createdByUserId: seed.personId } })
      const person = { interactive: true, requesterUserId: seed.personId }
      assert.match((await facts(prisma, seed, { threadId: own.id }, { ...person, hasMoveTool: true })).text ?? '',
        /agent_conversation_move/)
      assert.doesNotMatch((await facts(prisma, seed, { threadId: own.id }, person)).text ?? '',
        /agent_conversation_move/, 'a run without the tool is not pointed at it')
      assert.doesNotMatch((await facts(prisma, seed, { threadId: own.id, triggerId: trigger.id },
        { ...routine, hasMoveTool: true })).text ?? '', /agent_conversation_move/, 'a routine cannot be asked')
      assert.equal((await facts(prisma, seed, { threadId: seed.secondChatId }, { ...person, hasMoveTool: true })).text,
        null, 'nothing reports into a plain chat, so nothing is offered')
      await prisma.agentTrigger.update({ where: { id: trigger.id }, data: {
        config: { cron: '0 9 * * 1', createdByUserId: seed.personId, skipWhenEmpty: true },
      } })
      // The database clears the separate report route. A skip-when-empty schedule
      // reads and reports in its original target, never in the former destination.
      const previous = await facts(prisma, seed, { threadId: own.id }, { ...person, hasMoveTool: true })
      assert.equal(previous.text, null)
      const fixed = await facts(prisma, seed, { threadId: seed.chatId }, { ...person, hasMoveTool: true })
      assert.match(fixed.text ?? '', /Weekly review/)
      assert.doesNotMatch(fixed.text ?? '', /agent_conversation_move/)
    })
  })

runDatabaseTest('a chat turn\'s continuation, holding only the receipt of who started it, is not a routine', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const own = await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId } })
    await createSourceTrigger(prisma, seed, { name: 'Weekly review', reportThreadId: own.id,
      config: { cron: '0 9 * * 1', createdByUserId: seed.personId } })
    // As `recordManualStartDelivery` writes it: no room, because it reports nowhere.
    const receipt = await prisma.agentTrigger.create({ data: { agentId: seed.agentId, type: 'manual',
      enabled: false, status: 'paused' } })
    assert.equal((await facts(prisma, seed, { threadId: own.id, triggerId: receipt.id }, routine)).text, null)
  })
})

runDatabaseTest('the move is offered only on a turn its tool would admit', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const own = await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId } })
    await createSourceTrigger(prisma, seed, { name: 'Weekly review', reportThreadId: own.id,
      config: { cron: '0 9 * * 1', createdByUserId: seed.personId } })
    const message = await prisma.message.create({ data: { threadId: own.id, role: 'user', userId: seed.personId,
      content: 'Hello', metadata: { authorship: 'person' } } })
    const start = async (kind: string, parent?: string) => {
      const trigger = await prisma.agentTrigger.create({ data: {
        agentId: seed.agentId, type: 'manual', enabled: false, status: 'paused',
      } })
      const delivery = await prisma.agentTriggerDelivery.create({ data: {
        triggerId: trigger.id, dedupeKey: randomUUID(), source: 'explicit_human_start', status: 'delivered',
        deliveredAt: new Date(), payload: { kind, actorId: seed.personId, threadId: own.id,
          subjectId: parent ?? message.id, organizationId: seed.organizationId, teamId: seed.teamId },
      } })
      return prisma.run.create({ data: { threadId: own.id, agentId: seed.agentId, triggerMessageId: message.id,
        triggerId: trigger.id, triggerDeliveryId: delivery.id, ...(parent ? { restartOfRunId: parent } : {}),
        status: 'completed' } })
    }
    const chat = await start('conversation_message')
    const restart = await start('run_restart', chat.id)
    const launch = await start('computer_launch')
    const note = async (turn: { agentCredentialId?: string; resumedByUserId?: string; replays?: boolean; launch?: boolean
      purpose?: string; otherViewer?: boolean; excluded?: boolean }) => {
      const sink = { add: () => undefined, assembled: () => ({ add: () => undefined }) }
      const result = await runConversationFacts(prisma, { agent: { id: seed.agentId }, channel: { id: seed.dmId },
        run: turn.launch ? launch : turn.replays ? restart : chat, consumedSources: sink,
        replyRootMessageId: null } as never, {
        payload: { interactive: true, messageId: message.id,
          ...(turn.resumedByUserId ? { resumedByUserId: turn.resumedByUserId } : {}),
          actorContext: { actor: { actorType: 'user', actorId: seed.personId },
            actionContext: { agentCredentialId: turn.agentCredentialId, purpose: turn.purpose,
              effectiveUserId: turn.otherViewer ? seed.teammateId : seed.personId } } } as never,
        liveRequester: true, viewer: { kind: 'user', userId: seed.personId } as never, isHandoffTurn: false,
        admission: { clientsReply: false, confined: false, selectedOperationIds: turn.excluded ? new Set() : null },
        resolvedToolIds: new Set(['agent_conversation_move']),
      })
      assert.equal(result.offerMove, Boolean(result.text?.includes('agent_conversation_move')))
      return result.text ?? ''
    }
    assert.match(await note({}), /agent_conversation_move/)
    assert.match(await note({ resumedByUserId: seed.personId }), /agent_conversation_move/)
    // A Restart or Continue the person pressed is theirs; one with nobody named as pressing it is not.
    assert.match(await note({ replays: true, resumedByUserId: seed.personId }), /agent_conversation_move/)
    // A connected app's message is the person's: its turn is offered the move as theirs is.
    assert.match(await note({ agentCredentialId: seed.chatId }), /agent_conversation_move/)
    for (const refused of [{ launch: true }, { resumedByUserId: seed.teammateId }, { replays: true },
      { otherViewer: true }, { excluded: true }, { purpose: 'system' }]) {
      const text = await note(refused)
      assert.match(text, /Weekly review/, 'it still hears what reports here')
      assert.doesNotMatch(text, /agent_conversation_move/, JSON.stringify(refused))
    }
    await prisma.message.update({ where: { id: message.id }, data: { metadata: {} } })
    assert.doesNotMatch(await note({}), /agent_conversation_move/, 'a receipt alone does not establish authorship')
  })
})
