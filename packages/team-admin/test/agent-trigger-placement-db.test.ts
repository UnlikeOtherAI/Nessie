import assert from 'node:assert/strict'
import test from 'node:test'

import {
  followTriggerDestination, placeTriggerConversation, reconcileTriggerConversations, withoutUnchangedDestination,
} from '../src/agent-source-conversation.js'
import { mapTriggerRecord } from '../src/trigger-core.js'
import { createAgentTrigger } from '../src/trigger-create.js'
import { updateAgentTrigger } from '../src/trigger-lifecycle.js'
import { TriggerConfigRefusalError } from '../src/trigger-config-refusal.js'
import { configureEmailTrigger } from '../src/email-trigger-setup.js'
import { ensureMailRoutingTrigger } from '../src/mail-automation-triggers.js'
import {
  createSourceTrigger, holdAgent, reportThreadOf, whileItWaits, withSourceRoom,
} from './agent-source-conversation-fixture.js'

/**
 * Where a trigger reports from the moment it is written
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D1, "Existing
 * triggers"): the chokepoint every creation path calls, the destination edit,
 * the record every reader is given, and the deploy's reconcile.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('a standing trigger in an agent DM gets a conversation of its own; the target stays', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed, { targetThreadId: seed.generalId })
    const before = await reportThreadOf(prisma, trigger.id)
    const placed = await prisma.$transaction((tx) => placeTriggerConversation(tx, { triggerId: trigger.id, conversation: 'own' }))
    const after = await reportThreadOf(prisma, trigger.id)
    assert.equal(placed.created, true)
    assert.equal(after.reportThreadId, placed.threadId)
    assert.notEqual(after.reportThreadId, seed.generalId)
    assert.equal(after.targetThreadId, seed.generalId, 'the approved address is untouched')
    assert.equal(after.launchRevision, before.launchRevision, 'placing it is no new launch')
    const thread = await prisma.thread.findUniqueOrThrow({ where: { id: placed.threadId! } })
    assert.equal(thread.channelId, seed.dmId)
    assert.equal(thread.startedByUserId, seed.personId)
    // Every reader is told where it reports.
    assert.equal(mapTriggerRecord(await prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } }))
      .targetThreadId, placed.threadId)
    // Placing again changes nothing.
    const again = await prisma.$transaction((tx) => placeTriggerConversation(tx, { triggerId: trigger.id, conversation: 'own' }))
    assert.deepEqual(again, { threadId: placed.threadId, created: false })
  })
})

runDatabaseTest('"post it here" is a report thread equal to the target', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed)
    const placed = await prisma.$transaction((tx) => placeTriggerConversation(tx, { triggerId: trigger.id, conversation: 'here' }))
    assert.deepEqual(placed, { threadId: seed.chatId, created: false })
    assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, seed.chatId)
  })
})

runDatabaseTest('a stored route is never overwritten by placing again, by either choice', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed, { targetThreadId: seed.chatId })
    const own = await prisma.$transaction((tx) => placeTriggerConversation(tx, { triggerId: trigger.id, conversation: 'own' }))
    const here = await prisma.$transaction((tx) => placeTriggerConversation(tx, { triggerId: trigger.id, conversation: 'here' }))
    assert.deepEqual(here, { threadId: own.threadId, created: false })
    assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, own.threadId)
  })
})

test('"post it here" without a named thread is refused before anything is read', async () => {
  // No database: the refusal comes before the first read.
  await assert.rejects(createAgentTrigger({} as never, 'agent', {
    type: 'scheduled', config: { cron: '0 9 * * 1' }, conversation: 'here', targetChannelId: 'room',
  }), (error: unknown) => error instanceof TriggerConfigRefusalError && error.refusals[0]?.path === 'targetThreadId')
})

const refusedHere = (error: unknown) => error instanceof TriggerConfigRefusalError
  && error.refusals[0]?.path === 'targetThreadId'

test('every writer refuses "here" without a thread the caller named, before a default is filled in', async () => {
  // No database: each refusal comes before the first read, so a PA home or a
  // routed room's General the server would pick never passes for a named thread.
  const account = { kind: 'mailbox' as const, id: '00000000-0000-4000-8000-000000000001' }
  const viewer = { organizationId: 'org', teamId: 'team', userId: 'user', isManager: false }
  await assert.rejects(configureEmailTrigger({ prisma: {} } as never, viewer as never, {} as never, 'agent',
    { account, name: 'Watch', conversation: 'here' } as never), refusedHere)
  await assert.rejects(ensureMailRoutingTrigger({} as never, { accountId: account.id, source: 'mailbox', agentId: 'agent',
    launchOrigin: {} as never, actorContext: {} as never, conversation: 'here' }), refusedHere, 'a new rule')
  await assert.rejects(ensureMailRoutingTrigger({} as never, { accountId: account.id, source: 'mailbox', agentId: 'agent',
    launchOrigin: {} as never, actorContext: {} as never, conversation: 'here', explicitExistingId: 'rule',
    destination: { targetChannelId: 'room' } }), refusedHere, 'an existing rule, naming only a room')
})

runDatabaseTest('"here" names General or an ordinary conversation, never a workspace', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const ticket = await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId,
      metadata: { triggerId: seed.agentId, taskId: seed.projectId } } })
    const onTicket = await createSourceTrigger(prisma, seed, { targetThreadId: ticket.id })
    await assert.rejects(prisma.$transaction((tx) => placeTriggerConversation(tx,
      { triggerId: onTicket.id, conversation: 'here' })), refusedHere)
    assert.equal((await reportThreadOf(prisma, onTicket.id)).reportThreadId, null)

    const onGeneral = await createSourceTrigger(prisma, seed, { targetThreadId: seed.generalId })
    assert.deepEqual(await prisma.$transaction((tx) => placeTriggerConversation(tx,
      { triggerId: onGeneral.id, conversation: 'here' })), { threadId: seed.generalId, created: false })
  })
})

runDatabaseTest('outside an agent DM, and for a one-off, nothing is stored', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const shared = await createSourceTrigger(prisma, seed, { targetChannelId: seed.roomId, targetThreadId: seed.roomThreadId })
    const oneOff = await createSourceTrigger(prisma, seed, {
      config: { mode: 'once', at: new Date(Date.now() + 3_600_000).toISOString(), createdByUserId: seed.personId },
      targetThreadId: seed.generalId,
    })
    for (const trigger of [shared, oneOff]) {
      const placed = await prisma.$transaction((tx) => placeTriggerConversation(tx, { triggerId: trigger.id, conversation: 'own' }))
      assert.equal(placed.created, false)
      assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, null)
    }
  })
})

runDatabaseTest('a watch for one arrival answers where it was asked; a repeating one gets a conversation of its own', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const create = (repeat: boolean) => createSourceTrigger(prisma, seed, { type: 'event', name: 'Montage replies',
      config: { events: ['comms.email.received'], createdByUserId: seed.personId,
        watch: { version: 1, source: 'email', label: 'Montage replies', until: '2099-01-01T00:00:00.000Z', repeat } } })
    const once = await create(false)
    // Its choice is not read: like a one-off, it has no conversation to choose.
    for (const conversation of ['here', 'own'] as const) {
      assert.deepEqual(await prisma.$transaction((tx) => placeTriggerConversation(tx, { triggerId: once.id, conversation })),
        { threadId: seed.chatId, created: false })
    }
    assert.equal((await reportThreadOf(prisma, once.id)).reportThreadId, null)
    const repeating = await create(true)
    const own = await prisma.$transaction((tx) => placeTriggerConversation(tx,
      { triggerId: repeating.id, conversation: 'own' }))
    assert.equal(own.created, true)
    assert.equal((await prisma.thread.findUniqueOrThrow({ where: { id: own.threadId! } })).title, 'Montage replies')
  })
})

runDatabaseTest('naming the thread it reports to is no change of destination', () => {
  const existing = { reportThreadId: 'r', targetChannelId: 'c', targetThreadId: 't' }
  assert.deepEqual(withoutUnchangedDestination(existing, { targetThreadId: 'r', name: 'x' }), { name: 'x' })
  assert.deepEqual(withoutUnchangedDestination(existing, { targetChannelId: 'c', targetThreadId: 'r' }), {})
  assert.deepEqual(withoutUnchangedDestination(existing, { targetThreadId: 't' }), { targetThreadId: 't' })
  assert.deepEqual(withoutUnchangedDestination(existing, { targetChannelId: 'other', targetThreadId: 'r' }),
    { targetChannelId: 'other', targetThreadId: 'r' })
})

runDatabaseTest('a destination edit or skipWhenEmpty turned off opens a fresh conversation; a rename does not', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed, { targetThreadId: seed.generalId })
    const first = await prisma.$transaction((tx) => placeTriggerConversation(tx, { triggerId: trigger.id, conversation: 'own' }))
    const edit = async (data: Record<string, unknown>) => prisma.$transaction(async (tx) => {
      const before = await tx.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id },
        select: { config: true, reportThreadId: true, targetChannelId: true, targetThreadId: true, type: true } })
      await tx.agentTrigger.update({ where: { id: trigger.id }, data })
      await followTriggerDestination(tx, { triggerId: trigger.id, before })
    })

    await edit({ name: 'Renamed' })
    assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, first.threadId, 'a rename keeps the route')

    await edit({ targetThreadId: seed.chatId })
    const moved = (await reportThreadOf(prisma, trigger.id)).reportThreadId
    assert.ok(moved && moved !== first.threadId && moved !== seed.chatId, 'a new destination opens a fresh conversation')

    await edit({ config: { cron: '0 9 * * 1', createdByUserId: seed.personId, skipWhenEmpty: true } })
    assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, null, 'skipWhenEmpty reads its own thread')
    await edit({ config: { cron: '0 9 * * 1', createdByUserId: seed.personId } })
    const reopened = (await reportThreadOf(prisma, trigger.id)).reportThreadId
    assert.ok(reopened && reopened !== moved, 'turning it off opens one')
  })
})

runDatabaseTest('naming the thread it was approved at, while it reports elsewhere, is a change of destination', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const scheduled = await createSourceTrigger(prisma, seed, { targetThreadId: seed.chatId })
    const oneOff = await createSourceTrigger(prisma, seed, { targetThreadId: seed.chatId,
      config: { mode: 'once', at: new Date(Date.now() + 3_600_000).toISOString(), createdByUserId: seed.personId } })
    // Moved by the person since: both report into another conversation.
    await prisma.agentTrigger.updateMany({ where: { id: { in: [scheduled.id, oneOff.id] } },
      data: { reportThreadId: seed.secondChatId } })
    const pointBack = async (triggerId: string) => {
      assert.ok(await updateAgentTrigger(prisma, { organizationId: seed.organizationId, triggerId },
        { targetChannelId: seed.dmId, targetThreadId: seed.chatId }))
      return reportThreadOf(prisma, triggerId)
    }
    const routine = await pointBack(scheduled.id)
    assert.equal(routine.targetThreadId, seed.chatId)
    assert.ok(routine.reportThreadId && routine.reportThreadId !== seed.secondChatId,
      'a routine gets a fresh conversation, as any other destination edit gives it')
    assert.equal((await pointBack(oneOff.id)).reportThreadId, null, 'a one-off reports at the thread named')

    // Naming only the room it is already in names no other place.
    await updateAgentTrigger(prisma, { organizationId: seed.organizationId, triggerId: scheduled.id },
      { targetChannelId: seed.dmId })
    assert.equal((await reportThreadOf(prisma, scheduled.id)).reportThreadId, routine.reportThreadId)
  })
})

runDatabaseTest('an edit and the reconcile take the agent\'s row before the trigger\'s, as deleting the agent does', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed, { targetThreadId: seed.generalId })
    await whileItWaits(prisma, trigger.id, holdAgent(seed.agentId), () =>
      reconcileTriggerConversations(prisma, { organizationIds: [seed.organizationId] }))
    const opened = (await reportThreadOf(prisma, trigger.id)).reportThreadId
    assert.ok(opened && opened !== seed.generalId)

    const edit = () => updateAgentTrigger(prisma, { organizationId: seed.organizationId, triggerId: trigger.id },
      { targetChannelId: seed.dmId, targetThreadId: seed.chatId })
    assert.ok(await whileItWaits(prisma, trigger.id, holdAgent(seed.agentId), edit))
    const edited = await reportThreadOf(prisma, trigger.id)
    assert.equal(edited.targetThreadId, seed.chatId)
    assert.ok(edited.reportThreadId && edited.reportThreadId !== opened, 'a fresh conversation, opened once its turn came')

    // The agent deleted while the edit waited for it: there is nothing left to edit.
    assert.equal(await whileItWaits(prisma, trigger.id, holdAgent(seed.agentId, { deleted: true }), edit), null)
    assert.deepEqual(await reportThreadOf(prisma, trigger.id), edited)
  })
})

runDatabaseTest('an edit that makes a one-off repeat opens its conversation through the edit path', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const oneOff = await createSourceTrigger(prisma, seed, {
      config: { mode: 'once', at: new Date(Date.now() + 3_600_000).toISOString(), createdByUserId: seed.personId },
      targetThreadId: seed.chatId,
    })
    await prisma.$transaction((tx) => placeTriggerConversation(tx, { triggerId: oneOff.id, conversation: 'own' }))
    assert.equal((await reportThreadOf(prisma, oneOff.id)).reportThreadId, null, 'a one-off answers in its chat')
    const scope = { organizationId: seed.organizationId, triggerId: oneOff.id }
    // The patch a client sends to make it repeat: a cron, naming no mode. The one-off's mode and time go with it,
    // or the scheduler would still fire it once.
    await updateAgentTrigger(prisma, scope, { config: { cron: '0 9 * * 1' } })
    const row = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: oneOff.id } })
    const config = row.config as Record<string, unknown>
    assert.equal(config['mode'], undefined)
    assert.equal(config['at'], undefined)
    assert.equal(config['cron'], '0 9 * * 1')
    assert.equal(config['createdByUserId'], seed.personId, 'who it acts as is kept')
    assert.ok(row.nextRunAt && row.nextRunAt.getTime() > Date.now(), 'its next run follows the cron')
    const repeating = await reportThreadOf(prisma, oneOff.id)
    assert.ok(repeating.reportThreadId && repeating.reportThreadId !== seed.chatId,
      'once it repeats it gets a conversation of its own')
    assert.equal(repeating.targetThreadId, seed.chatId, 'the approved address is untouched')
  })
})

runDatabaseTest('reconcile gives General-targeted standing DM triggers a conversation, once, and leaves chats alone', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const general = await createSourceTrigger(prisma, seed, { targetThreadId: seed.generalId })
    const chat = await createSourceTrigger(prisma, seed, { targetThreadId: seed.chatId })
    const elsewhere = await createSourceTrigger(prisma, seed, { targetChannelId: seed.roomId, targetThreadId: seed.roomThreadId })
    const before = await reportThreadOf(prisma, general.id)
    // Scoped to this test's organisation: the shared database holds other suites' rooms.
    const scope = { organizationIds: [seed.organizationId] }
    await reconcileTriggerConversations(prisma, scope)
    const after = await reportThreadOf(prisma, general.id)
    assert.ok(after.reportThreadId && after.reportThreadId !== seed.generalId)
    assert.equal(after.launchRevision, before.launchRevision, 'no approval or revision change')
    assert.equal((await reportThreadOf(prisma, chat.id)).reportThreadId, null, 'a chat-bound trigger stays in its chat')
    assert.equal((await reportThreadOf(prisma, elsewhere.id)).reportThreadId, null)
    assert.equal(await prisma.message.count({ where: { threadId: after.reportThreadId! } }), 0, 'no message')
    await reconcileTriggerConversations(prisma, scope)
    assert.equal((await reportThreadOf(prisma, general.id)).reportThreadId, after.reportThreadId, 'idempotent')
  })
})
