import assert from 'node:assert/strict'
import test from 'node:test'

import type { Prisma, PrismaClient } from '@prisma/client'

import {
  ensureBoundConversation, listConversationSources, moveConversationUpdates, type MoveConversationActor,
  type MoveConversationUpdatesOutcome,
} from '../src/agent-source-conversation.js'
import { ensureSharedAgentDm } from '../src/agent-conversation.js'
import {
  conversationOf, createSourceTrigger, reportThreadOf, withSourceRoom, type SourceSeed,
} from './agent-source-conversation-fixture.js'

/**
 * "Move this to another conversation"
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D3): one write,
 * by the DM's own person only, into an ordinary conversation of the same DM
 * with the same agent, carrying sources the person may not read (named by
 * kind), never a `skipWhenEmpty` schedule, and never a new rule.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const personOf = (seed: SourceSeed, userId = seed.personId, teamId = seed.teamId): MoveConversationActor =>
  ({ userId, organizationId: seed.organizationId, teamId })

const move = (prisma: PrismaClient, input: Parameters<typeof moveConversationUpdates>[1]) =>
  prisma.$transaction((tx) => moveConversationUpdates(tx, input))

const refusal = (outcome: MoveConversationUpdatesOutcome) => outcome.kind === 'refused' ? outcome.reason : null

const UNKNOWN = '00000000-0000-4000-8000-000000000000'

runDatabaseTest('the person moves everything that reports into a chat, in one write, with no new revision', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const own = await createSourceTrigger(prisma, seed, { name: 'Model review' })
    const oneOff = await createSourceTrigger(prisma, seed, { name: 'Remind me',
      config: { mode: 'once', at: '2099-01-01T09:00:00.000Z', createdByUserId: seed.personId } })
    await prisma.agentTrigger.update({ where: { id: oneOff.id }, data: { nextRunAt: new Date('2099-01-01') } })
    const manual = await createSourceTrigger(prisma, seed, { name: 'Press me', type: 'manual',
      config: { createdByUserId: seed.personId } })
    const elsewhere = await createSourceTrigger(prisma, seed, { name: 'Stays', targetThreadId: seed.secondChatId })
    const bound = conversationOf(await prisma.$transaction((tx) => ensureBoundConversation(tx, { agentId: seed.agentId,
      channelId: seed.dmId, personUserId: seed.personId, kind: 'crm_watches' })))
    await prisma.agentConversationBinding.updateMany({ where: { threadId: bound.threadId },
      data: { threadId: seed.chatId } })
    const before = await reportThreadOf(prisma, own.id)

    const outcome = await move(prisma, { actor: personOf(seed), from: { threadId: seed.chatId }, to: 'new',
      title: 'Model reviews' })
    assert.equal(outcome.kind, 'moved')
    if (outcome.kind !== 'moved') return
    assert.equal(outcome.created, true)
    assert.deepEqual(outcome.moved.map((source) => [String(source.name), source.kind, source.fromThreadId]).sort(), [
      ['Model review', 'schedule', seed.chatId], ['Press me', 'manual', seed.chatId],
      ['Remind me', 'schedule', seed.chatId], ['null', 'crm_watches', seed.chatId],
    ])
    const created = await prisma.thread.findUniqueOrThrow({ where: { id: outcome.threadId } })
    assert.deepEqual([created.channelId, created.agentId, created.startedByUserId, created.title],
      [seed.dmId, seed.agentId, seed.personId, 'Model reviews'])

    const after = await reportThreadOf(prisma, own.id)
    assert.equal(after.reportThreadId, outcome.threadId)
    assert.equal(after.targetThreadId, seed.chatId, 'the target, where it was approved, stays')
    assert.equal(after.launchRevision, before.launchRevision, 'a move is not a new rule')
    for (const id of [oneOff.id, manual.id]) assert.equal((await reportThreadOf(prisma, id)).reportThreadId, outcome.threadId)
    assert.equal((await reportThreadOf(prisma, elsewhere.id)).reportThreadId, null, 'another chat\'s source stays')
    assert.equal((await prisma.agentConversationBinding.findFirstOrThrow({ where: { channelId: seed.dmId } }))
      .threadId, outcome.threadId)

    const sources = await listConversationSources(prisma, { viewer: personOf(seed), threadId: outcome.threadId })
    assert.equal(sources?.length, 4)
  })
})

runDatabaseTest('only the DM\'s own person may move, in their own team, and a refusal says nothing more', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed)
    const admin = { ...personOf(seed, seed.adminId), isOrganizationAdmin: true }
    for (const actor of [personOf(seed, seed.teammateId), admin, personOf(seed, seed.personId, seed.otherTeamId)]) {
      const outcome = await move(prisma, { actor, from: { threadId: seed.chatId }, to: 'new' })
      assert.deepEqual(outcome, { kind: 'refused', reason: 'not_found' }, actor.userId)
      // Another person's source and a missing one read alike.
      for (const id of [trigger.id, UNKNOWN]) {
        assert.deepEqual(await move(prisma, { actor, from: { sourceIds: [id] }, to: { threadId: seed.secondChatId } }),
          { kind: 'refused', reason: 'not_found', sourceId: id })
      }
    }
    assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, null)
    assert.equal(await listConversationSources(prisma, { viewer: personOf(seed, seed.teammateId),
      channelId: seed.dmId }), null)
  })
})

runDatabaseTest('every destination that is not an ordinary conversation of this DM is refused, with its reason', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed)
    const thread = (data: Partial<Prisma.ThreadUncheckedCreateInput>) =>
      prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId, ...data } })
    const mailboxRoom = await prisma.channel.create({ data: { label: 'Mailbox', slug: `mailbox-${seed.dmId}`,
      organizationId: seed.organizationId, projectId: seed.projectId, teamId: seed.teamId,
      systemChannelType: 'agent_email' } })
    const mailbox = await prisma.agentMailbox.create({ data: { organizationId: seed.organizationId,
      agentId: seed.agentId, teamId: seed.teamId, address: `scout-${seed.dmId}@example.test`,
      channelId: mailboxRoom.id } })
    const emailThread = await thread({})
    await prisma.emailConversation.create({ data: { organizationId: seed.organizationId, mailboxId: mailbox.id,
      subject: 'Invoice', threadId: emailThread.id, lastMessageAt: new Date() } })
    // A real email thread has no agent: it is an email thread, not the general one.
    const agentlessEmail = await thread({ agentId: null })
    await prisma.emailConversation.create({ data: { organizationId: seed.organizationId, mailboxId: mailbox.id,
      subject: 'Receipt', threadId: agentlessEmail.id, lastMessageAt: new Date() } })
    const subjectThread = await thread({})
    await prisma.agentTriggerSubjectThread.create({ data: { triggerId: trigger.id, subjectKey: 's',
      threadId: subjectThread.id } })
    const destinations: Array<[string, string]> = [
      [seed.generalId, 'general'],
      [(await thread({ metadata: { taskId: seed.projectId, triggerId: trigger.id } })).id, 'workspace'],
      [(await thread({ metadata: { pageId: seed.projectId, triggerId: trigger.id } })).id, 'workspace'],
      [(await thread({ metadata: { internalEvent: { triggerId: trigger.id } } })).id, 'workspace'],
      [subjectThread.id, 'workspace'],
      [(await thread({ metadata: { personalSmsKey: 'k' } })).id, 'sms'],
      [(await thread({ metadata: { personalSmsInboxKey: 'k' } })).id, 'sms'],
      [(await thread({ metadata: { personalGuestBookingRequestId: 'k' } })).id, 'booking'],
      [emailThread.id, 'email'],
      [agentlessEmail.id, 'email'],
      [(await thread({ metadata: { wireframePackageId: seed.projectId } })).id, 'wireframe'],
      [(await thread({ metadata: { dashboardId: seed.projectId } })).id, 'dashboard'],
      [(await thread({ metadata: { commsConversationId: seed.projectId } })).id, 'clients'],
      [(await thread({ metadata: { clientsServiceRequestId: seed.projectId } })).id, 'clients'],
      [(await prisma.thread.create({ data: { channelId: mailboxRoom.id, agentId: seed.agentId } })).id,
        'destination_not_found'],
      [seed.roomThreadId, 'destination_not_found'],
      [UNKNOWN, 'destination_not_found'],
      [(await thread({ agentId: seed.otherAgentId })).id, 'other_agent'],
      // A thread with no agent is General only when it is the room's own; a
      // marked one keeps its marker's reason.
      [(await thread({ agentId: null })).id, 'other_agent'],
      [(await thread({ agentId: null, metadata: { internalEvent: { triggerId: trigger.id } } })).id, 'workspace'],
      [(await thread({ agentId: null, metadata: { personalSmsKey: 'agentless' } })).id, 'sms'],
      [(await thread({ agentId: null, metadata: { commsConversationId: seed.projectId } })).id, 'clients'],
      [seed.chatId, 'same_conversation'],
    ]
    for (const [threadId, reason] of destinations) {
      const outcome = await move(prisma, { actor: personOf(seed), from: { threadId: seed.chatId }, to: { threadId } })
      assert.deepEqual(outcome, { kind: 'refused', reason }, threadId)
    }
    assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, null, 'nothing moved')
    const external = await thread({ metadata: { deepsignal: { conversationId: 'c' } } })
    const ordinary = await move(prisma, { actor: personOf(seed), from: { threadId: seed.chatId },
      to: { threadId: external.id } })
    assert.equal(ordinary.kind, 'moved', 'an external agent\'s conversation id is not a marker')
    // Internal mail from another agent posted into a chat leaves it an ordinary chat.
    const mailed = await thread({})
    await prisma.agentMailboxMessage.create({ data: { organizationId: seed.organizationId,
      fromAgentId: seed.otherAgentId, toAgentId: seed.agentId, channelId: seed.dmId, threadId: mailed.id,
      body: 'Here is the brief' } })
    const intoMailed = await move(prisma, { actor: personOf(seed), from: { threadId: external.id },
      to: { threadId: mailed.id } })
    assert.equal(intoMailed.kind, 'moved', 'an agent mailbox message is not email ownership')
    await prisma.agentMailbox.deleteMany({ where: { agentId: seed.agentId } })
  })
})

runDatabaseTest('named sources that already report there are kept; when all do, the move is refused', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const there = await createSourceTrigger(prisma, seed, { name: 'There', targetThreadId: seed.secondChatId })
    const here = await createSourceTrigger(prisma, seed, { name: 'Here' })
    assert.deepEqual(await move(prisma, { actor: personOf(seed), from: { sourceIds: [there.id] },
      to: { threadId: seed.secondChatId } }), { kind: 'refused', reason: 'same_conversation' })
    const before = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: there.id } })
    const outcome = await move(prisma, { actor: personOf(seed), from: { sourceIds: [there.id, here.id] },
      to: { threadId: seed.secondChatId } })
    assert.equal(outcome.kind, 'moved')
    if (outcome.kind !== 'moved') return
    assert.deepEqual(outcome.moved.map((source) => [source.id, source.fromThreadId]), [[here.id, seed.chatId]])
    assert.deepEqual(outcome.keptBehind.map((source) => [source.id, source.reason]), [[there.id, 'already_there']])
    const after = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: there.id } })
    assert.deepEqual([after.reportThreadId, after.updatedAt], [null, before.updatedAt], 'not written at all')
  })
})

runDatabaseTest('a skipWhenEmpty schedule never moves: refused when named, kept behind when swept', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const skip = await createSourceTrigger(prisma, seed, { name: 'Inbox sweep',
      config: { cron: '0 9 * * *', skipWhenEmpty: true, createdByUserId: seed.personId } })
    const named = await move(prisma, { actor: personOf(seed), from: { sourceIds: [skip.id] }, to: 'new' })
    assert.deepEqual(named, { kind: 'refused', reason: 'skip_when_empty', sourceId: skip.id })
    const alone = await move(prisma, { actor: personOf(seed), from: { threadId: seed.chatId }, to: 'new' })
    assert.equal(refusal(alone), 'skip_when_empty')

    const other = await createSourceTrigger(prisma, seed, { name: 'Daily' })
    const namedWithOther = await move(prisma, { actor: personOf(seed), from: { sourceIds: [other.id, skip.id] },
      to: 'new' })
    assert.deepEqual(namedWithOther, { kind: 'refused', reason: 'skip_when_empty', sourceId: skip.id },
      'named alongside another, the whole move is refused rather than half done')
    const swept = await move(prisma, { actor: personOf(seed), from: { threadId: seed.chatId },
      to: { threadId: seed.secondChatId } })
    assert.equal(swept.kind, 'moved')
    if (swept.kind !== 'moved') return
    assert.deepEqual(swept.moved.map((source) => source.id), [other.id])
    assert.deepEqual(swept.keptBehind.map((source) => [source.id, source.reason]), [[skip.id, 'skip_when_empty']])
    assert.equal((await reportThreadOf(prisma, skip.id)).reportThreadId, null)
  })
})

runDatabaseTest('a source the person may not read moves too and is named only by its kind', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const theirs = await createSourceTrigger(prisma, seed, { name: 'Teammate secret',
      config: { cron: '0 9 * * *', createdByUserId: seed.teammateId } })
    const mine = await createSourceTrigger(prisma, seed, { name: 'Mine', type: 'webhook', config: { apiKey: 'x',
      launchOrigin: { userId: seed.personId, organizationId: seed.organizationId, teamId: seed.teamId } } })
    const listed = await listConversationSources(prisma, { viewer: personOf(seed), threadId: seed.chatId })
    assert.deepEqual(listed?.map((source) => [source.id, source.kind, source.name]).sort(),
      [[theirs.id, 'schedule', null], [mine.id, 'event', 'Mine']].sort())

    const outcome = await move(prisma, { actor: personOf(seed), from: { sourceIds: [theirs.id] },
      to: { threadId: seed.secondChatId } })
    assert.equal(outcome.kind, 'moved')
    if (outcome.kind !== 'moved') return
    assert.deepEqual(outcome.moved, [{ id: theirs.id, kind: 'schedule', name: null, projectId: null,
      threadId: seed.secondChatId, fromThreadId: seed.chatId }])
    assert.equal((await reportThreadOf(prisma, theirs.id)).reportThreadId, seed.secondChatId)
    assert.equal((await reportThreadOf(prisma, mine.id)).reportThreadId, null, 'only the named source moved')
  })
})

runDatabaseTest('a trigger is named for whoever set it up, by every field its writers store', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const origin = (userId: string) => ({ userId, organizationId: seed.organizationId, teamId: seed.teamId })
    const named = async (config: Record<string, unknown>, isOrganizationAdmin = false) => {
      const trigger = await createSourceTrigger(prisma, seed, { name: 'Named', config: { cron: '0 9 * * *', ...config } })
      const listed = await listConversationSources(prisma, { viewer: { ...personOf(seed), isOrganizationAdmin },
        threadId: seed.chatId })
      await prisma.agentTrigger.delete({ where: { id: trigger.id } })
      return listed?.find((source) => source.id === trigger.id)?.name ?? null
    }
    assert.equal(await named({ createdByUserId: seed.personId }), 'Named', 'their private trigger')
    assert.equal(await named({ authorUserId: seed.personId }), 'Named', 'a team trigger they wrote')
    assert.equal(await named({ launchOrigin: origin(seed.personId) }), 'Named', 'an older team row')
    assert.equal(await named({ authorizerOrigin: origin(seed.personId) }), 'Named', 'made team-wide from theirs')
    assert.equal(await named({ installedByUserId: seed.personId }), 'Named', 'an event they installed')
    assert.equal(await named({ authorUserId: seed.teammateId }), null, 'a teammate\'s team trigger')
    assert.equal(await named({ authorUserId: seed.teammateId }, true), 'Named', 'an admin reads team triggers')
    assert.equal(await named({ createdByUserId: seed.teammateId }, true), null, 'never another\'s private one')
    assert.equal(await named({ createdByUserId: seed.teammateId, authorUserId: seed.personId }), null,
      'a private trigger is its current owner\'s, whoever first wrote it')
    // A takeover rewrites the origin and leaves the author: the trigger is whoever's it now runs as.
    assert.equal(await named({ authorUserId: seed.teammateId, launchOrigin: origin(seed.personId) }), 'Named',
      'taken over from its first author')
    assert.equal(await named({ authorUserId: seed.personId, launchOrigin: origin(seed.teammateId) }), null,
      'taken over by a teammate')
    assert.equal(await named({ createdByUserId: seed.personId, mailboxRouting: { accountId: seed.projectId,
      teamId: seed.teamId, source: 'mailbox' } }), null, 'a mailbox rule needs live access to its connection')
  })
})

runDatabaseTest('a workflow is named only to whoever reads the team\'s workflow definitions', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const definition = await prisma.workflowDefinition.create({ data: { organizationId: seed.organizationId,
      teamId: seed.teamId, name: 'Hiring pipeline', graph: {} } })
    const revision = await prisma.workflowRevision.create({ data: { definitionId: definition.id, version: 1,
      graph: {} } })
    const installation = await prisma.workflowInstallationV2.create({ data: { revisionId: revision.id } })
    try {
      conversationOf(await prisma.$transaction((tx) => ensureBoundConversation(tx, { agentId: seed.agentId,
        channelId: seed.dmId, personUserId: seed.personId, kind: 'workflow', workflowInstallationId: installation.id })))
      const nameFor = async (isOrganizationAdmin: boolean) => (await listConversationSources(prisma,
        { viewer: { ...personOf(seed), isOrganizationAdmin }, channelId: seed.dmId }))?.[0]?.name
      assert.equal(await nameFor(false), null)
      assert.equal(await nameFor(true), 'Hiring pipeline')
    } finally {
      // Revisions are immutable and never deleted (`workflow_revision_immutable`); as
      // worker/test/db/workflow-v2.test.ts does, the definition is left behind, here in a
      // team of its own so the seeded organisation can still be deleted.
      await prisma.workflowInstallationV2.delete({ where: { id: installation.id } })
      const kept = await prisma.organization.create({ data: { name: `workflow-kept-${definition.id}` } })
      const keptProject = await prisma.project.create({ data: { name: 'Kept', organizationId: kept.id } })
      const keptTeam = await prisma.team.create({ data: { name: 'Kept', projectId: keptProject.id } })
      await prisma.workflowDefinition.update({ where: { id: definition.id },
        data: { organizationId: kept.id, teamId: keptTeam.id } })
    }
  })
})

runDatabaseTest('named sources come from the actor\'s own room; any other is not found, echoed alike', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const here = await createSourceTrigger(prisma, seed, { name: 'Here' })
    const there = await createSourceTrigger(prisma, seed, { name: 'There', targetThreadId: seed.secondChatId })
    const room = await createSourceTrigger(prisma, seed, { name: 'Room', targetChannelId: seed.roomId,
      targetThreadId: seed.roomThreadId })
    const outcome = await move(prisma, { actor: personOf(seed), from: { sourceIds: [here.id, there.id] }, to: 'new' })
    assert.equal(outcome.kind, 'moved')
    assert.deepEqual(await move(prisma, { actor: personOf(seed), from: { sourceIds: [here.id, room.id] }, to: 'new' }),
      { kind: 'refused', reason: 'not_found', sourceId: room.id })
    assert.deepEqual(await move(prisma, { actor: personOf(seed), from: { sourceIds: [here.id, UNKNOWN] }, to: 'new' }),
      { kind: 'refused', reason: 'not_found', sourceId: UNKNOWN }, 'every named source must be this DM\'s')
    assert.deepEqual(await move(prisma, { actor: personOf(seed), from: { sourceIds: [UNKNOWN, here.id] }, to: 'new' }),
      { kind: 'refused', reason: 'not_found', sourceId: UNKNOWN }, 'whichever comes first')
    // Two of the person's own DMs: the first named source decides the room, the other is not found.
    const otherDm = await ensureSharedAgentDm(prisma, { agentId: seed.otherAgentId, agentName: 'Other',
      organizationId: seed.organizationId, projectId: seed.projectId, teamId: seed.teamId, userId: seed.personId })
    const otherChat = await prisma.thread.create({ data: { channelId: otherDm, agentId: seed.otherAgentId,
      startedByUserId: seed.personId } })
    const otherSource = await prisma.agentTrigger.create({ data: { agentId: seed.otherAgentId, type: 'scheduled',
      name: 'Other', config: { cron: '0 9 * * 1', createdByUserId: seed.personId }, targetChannelId: otherDm,
      targetThreadId: otherChat.id } })
    for (const [first, second] of [[there.id, otherSource.id], [otherSource.id, there.id]] as const) {
      assert.deepEqual(await move(prisma, { actor: personOf(seed), from: { sourceIds: [first, second] }, to: 'new' }),
        { kind: 'refused', reason: 'not_found', sourceId: second })
    }
    assert.equal((await reportThreadOf(prisma, here.id)).reportThreadId, outcome.kind === 'moved'
      ? outcome.threadId : null)
    assert.equal(refusal(await move(prisma, { actor: personOf(seed), from: { sourceIds: [] }, to: 'new' })),
      'nothing_to_move')
  })
})

runDatabaseTest('platform, finished, retired, mailbox, untrusted and ticket sources are neither listed nor moved', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const live = await createSourceTrigger(prisma, seed, { name: 'Live' })
    const mailbox = await prisma.agentMailbox.create({ data: { organizationId: seed.organizationId,
      agentId: seed.agentId, teamId: seed.teamId, address: `scout-${seed.dmId}@example.test`, channelId: seed.roomId } })
    const excluded = [
      await prisma.agentTrigger.update({ where: { id: (await createSourceTrigger(prisma, seed)).id },
        data: { managedSourceKey: `agent-reminder:${live.id}` } }),
      await createSourceTrigger(prisma, seed, { config: { mode: 'once', at: '2020-01-01T00:00:00.000Z' } }),
      await prisma.agentTrigger.update({ where: { id: (await createSourceTrigger(prisma, seed)).id },
        data: { retiredAt: new Date() } }),
      await createSourceTrigger(prisma, seed, { type: 'ticket_changed', config: {} }),
      await createSourceTrigger(prisma, seed, { type: 'webhook', config: { untrustedInput: { kind: 'form' } } }),
      await prisma.agentTrigger.update({ where: { admittedMailboxId: mailbox.id },
        data: { targetChannelId: seed.dmId, targetThreadId: seed.chatId } }),
      await createSourceTrigger(prisma, seed, { targetChannelId: seed.roomId, targetThreadId: seed.roomThreadId }),
    ]
    const listed = await listConversationSources(prisma, { viewer: personOf(seed), channelId: seed.dmId })
    assert.deepEqual(listed?.map((source) => source.id), [live.id])
    const outcome = await move(prisma, { actor: personOf(seed), from: { threadId: seed.chatId }, to: 'new' })
    assert.equal(outcome.kind, 'moved')
    for (const trigger of excluded) {
      assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, null, trigger.id)
    }
    await prisma.agentMailbox.deleteMany({ where: { agentId: seed.agentId } })
  })
})

runDatabaseTest('a destination edit committed while the move waits for its lock is not overwritten', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed, { name: 'Edited' })
    // The edit takes the row first and holds it; the move reads the old route, then waits.
    const edit = prisma.$transaction(async (tx) => {
      await tx.agentTrigger.update({ where: { id: trigger.id }, data: { targetThreadId: seed.secondChatId } })
      await tx.$executeRaw`SELECT pg_sleep(0.5)`
    }, { timeout: 20_000 })
    await new Promise((resolve) => setTimeout(resolve, 150))
    const moved = move(prisma, { actor: personOf(seed), from: { threadId: seed.chatId }, to: 'new' })
    const [, outcome] = await Promise.all([edit, moved])
    assert.deepEqual(outcome, { kind: 'refused', reason: 'nothing_to_move' }, 'it no longer reports there')
    const after = await reportThreadOf(prisma, trigger.id)
    assert.deepEqual([after.targetThreadId, after.reportThreadId], [seed.secondChatId, null])
  })
})
