import assert from 'node:assert/strict'
import test from 'node:test'

import { Prisma, type PrismaClient } from '@prisma/client'

import {
  isReportedInto, isThreadReportedInto, notWorkspaceThreadWhere, reportedIntoThreadWhere,
} from '../src/agent-reported-conversation.js'
import { renameThreadForUser } from '../src/agent-conversation-start.js'
import { sourceTriggerCandidateSelect } from '../src/agent-source-trigger.js'
import { nameConversationFromMessage, replaceInterimConversationTitle } from '../src/conversation-title.js'
import { createSourceTrigger, withSourceRoom, type SourceSeed } from './agent-source-conversation-fixture.js'

/**
 * "Does something report here?" asked of rows in hand and of the database,
 * and automatic naming held to it
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → "Shared
 * contract"): a message never titles a conversation a source reports into, or
 * a workspace, because its label is drawn per reader.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const conversation = (prisma: PrismaClient, seed: SourceSeed, data: Partial<Prisma.ThreadUncheckedCreateInput> = {}) =>
  prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId, startedByUserId: seed.personId,
    ...data } })

runDatabaseTest('the database answers "something reports here" as TypeScript does, thread by thread', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const [targeted, routed, reported, bound, oneOff, manual, skip, quiet, movedOneOff] = await Promise.all(
      Array.from({ length: 9 }, () => conversation(prisma, seed)))
    await createSourceTrigger(prisma, seed, { targetThreadId: targeted!.id })
    await createSourceTrigger(prisma, seed, { targetThreadId: routed!.id, reportThreadId: reported!.id })
    await prisma.agentConversationBinding.create({ data: { channelId: seed.dmId, agentId: seed.agentId,
      threadId: bound!.id, kind: 'crm_watches' } })
    const pending = await createSourceTrigger(prisma, seed, { targetThreadId: oneOff!.id,
      config: { mode: 'once', at: '2099-01-01T00:00:00Z' } })
    await prisma.agentTrigger.update({ where: { id: pending.id }, data: { nextRunAt: new Date('2099-01-01') } })
    const moved = await createSourceTrigger(prisma, seed, { targetThreadId: seed.chatId, reportThreadId: movedOneOff!.id,
      config: { mode: 'once', at: '2099-01-01T00:00:00Z' } })
    await prisma.agentTrigger.update({ where: { id: moved.id }, data: { nextRunAt: new Date('2099-01-01') } })
    await createSourceTrigger(prisma, seed, { type: 'manual', config: {}, targetThreadId: manual!.id })
    await createSourceTrigger(prisma, seed, { targetThreadId: skip!.id,
      config: { cron: '0 9 * * *', skipWhenEmpty: true } })

    const threads = [targeted, routed, reported, bound, oneOff, manual, skip, quiet, movedOneOff]
      .map((thread) => thread!.id)
    const facts = {
      triggers: await prisma.agentTrigger.findMany({ where: { targetChannelId: seed.dmId },
        select: { ...sourceTriggerCandidateSelect, reportThreadId: true, targetThreadId: true } }),
      bindings: await prisma.agentConversationBinding.findMany({ where: { channelId: seed.dmId },
        select: { threadId: true } }),
    }
    const picked = new Set((await prisma.thread.findMany({ where: { id: { in: threads },
      AND: [reportedIntoThreadWhere()] }, select: { id: true } })).map((thread) => thread.id))
    for (const id of threads) assert.equal(picked.has(id), isReportedInto(id, facts), id)
    assert.deepEqual([...picked].sort(), [targeted!.id, reported!.id, bound!.id].sort(),
      'a standing route or a binding; a moved target, a one-off (moved or not), a manual or a skip schedule is not one')
    assert.equal(await isThreadReportedInto(prisma, reported!.id), true)
    assert.equal(await isThreadReportedInto(prisma, quiet!.id), false)
  })
})

runDatabaseTest('the workspace where-form excludes exactly what work_kind marks', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed)
    const shapes: Array<Prisma.InputJsonValue | typeof Prisma.DbNull> = [
      Prisma.DbNull, {}, [], 'text', { internalEvent: { a: 1 } }, { triggerId: 't', taskId: 'x' },
      { triggerId: 't', pageId: 'x' }, { triggerId: 't' }, { taskId: 'x' }, { pageId: 'x', dashboardId: 'd' },
    ]
    const ids: string[] = []
    for (const metadata of shapes) ids.push((await conversation(prisma, seed, { metadata })).id)
    // An owned thread is one its writer made, so it carries the marker
    // (`ensureSubjectThread`); the column alone excludes it.
    const owned = await conversation(prisma, seed, {
      metadata: { internalEvent: { triggerId: trigger.id, event: 'x.y', subjectKey: 's' } },
    })
    await prisma.agentTriggerSubjectThread.create({ data: { triggerId: trigger.id, subjectKey: 's', threadId: owned.id } })
    const kinds = await prisma.$queryRaw<Array<{ id: string; work_kind: string | null }>>`
      SELECT id::text, work_kind FROM threads WHERE id = ANY(${ids}::uuid[])`
    const allowed = new Set((await prisma.thread.findMany({ where: { id: { in: [...ids, owned.id] },
      AND: [notWorkspaceThreadWhere] }, select: { id: true } })).map((thread) => thread.id))
    for (const row of kinds) assert.equal(allowed.has(row.id), row.work_kind === null, row.id)
    assert.equal(allowed.has(owned.id), false, 'a subject thread is a workspace')
  })
})

const nameFrom = (prisma: PrismaClient, seed: SourceSeed, threadId: string, content: string) =>
  prisma.$transaction(async (tx) => {
    const message = await tx.message.create({ data: { threadId, content, role: 'user',
      userId: seed.personId } })
    return await nameConversationFromMessage(tx, { content, messageId: message.id,
      organizationId: seed.organizationId, thread: { agentId: seed.agentId, title: null }, threadId })
  })

const titleOf = async (prisma: PrismaClient, threadId: string) =>
  (await prisma.thread.findUniqueOrThrow({ where: { id: threadId }, select: { title: true } })).title

runDatabaseTest('a message names an ordinary conversation, never one a source reports into or a workspace', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const [ordinary, reported, bound, workspace] = await Promise.all(
      Array.from({ length: 4 }, () => conversation(prisma, seed)))
    await createSourceTrigger(prisma, seed, { targetThreadId: seed.chatId, reportThreadId: reported!.id })
    await prisma.agentConversationBinding.create({ data: { channelId: seed.dmId, agentId: seed.agentId,
      threadId: bound!.id, kind: 'project', projectId: seed.projectId } })
    await prisma.thread.update({ where: { id: workspace!.id }, data: { metadata: { internalEvent: { a: 1 } } } })

    assert.equal(await nameFrom(prisma, seed, ordinary!.id, 'Quarterly numbers for Acme'), 'Quarterly numbers for Acme')
    for (const thread of [reported!, bound!, workspace!]) {
      assert.equal(await nameFrom(prisma, seed, thread.id, 'Secret project codename'), undefined, thread.id)
      assert.equal(await titleOf(prisma, thread.id), null, thread.id)
    }

    // A source that arrives after the interim title stops the model's title replacing it.
    await prisma.agentConversationBinding.create({ data: { channelId: seed.dmId, agentId: seed.agentId,
      threadId: ordinary!.id, kind: 'crm_watches' } })
    assert.equal(await replaceInterimConversationTitle(prisma, { interimTitle: 'Quarterly numbers for Acme',
      threadId: ordinary!.id, title: 'Acme numbers' }), false)
    assert.equal(await titleOf(prisma, ordinary!.id), 'Quarterly numbers for Acme')
    const quiet = await conversation(prisma, seed, { title: 'Interim' })
    assert.equal(await replaceInterimConversationTitle(prisma, { interimTitle: 'Interim', threadId: quiet.id,
      title: 'Short name' }), true)

    // A person's own rename is not automatic naming.
    const renamed = await renameThreadForUser(prisma, { organizationId: seed.organizationId, teamId: seed.teamId,
      threadId: reported!.id, title: 'My reviews', userId: seed.personId })
    assert.equal(renamed.kind, 'renamed')
    assert.equal(await titleOf(prisma, reported!.id), 'My reviews')
  })
})

runDatabaseTest('a chat a trigger reports into at its target is still named from what was written', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const [here, older, interim] = await Promise.all(Array.from({ length: 3 }, () => conversation(prisma, seed)))
    // "Post the cost review here every Monday": the report thread is the chat it was asked in.
    await createSourceTrigger(prisma, seed, { targetThreadId: here!.id, reportThreadId: here!.id })
    // A trigger set up before conversations existed reports at its target.
    await createSourceTrigger(prisma, seed, { targetThreadId: older!.id })
    await createSourceTrigger(prisma, seed, { targetThreadId: interim!.id, reportThreadId: interim!.id })
    // A project room's conversation is named too.
    await createSourceTrigger(prisma, seed, { targetChannelId: seed.roomId, targetThreadId: seed.roomThreadId })

    assert.equal(await nameFrom(prisma, seed, here!.id, 'post the cost review here every Monday'),
      'post the cost review here every Monday')
    assert.equal(await nameFrom(prisma, seed, older!.id, 'Daily standup notes'), 'Daily standup notes')
    assert.equal(await nameFrom(prisma, seed, seed.roomThreadId, 'Room plans'), 'Room plans')
    await prisma.thread.update({ where: { id: interim!.id }, data: { title: 'post the cost review here every…' } })
    assert.equal(await replaceInterimConversationTitle(prisma, { interimTitle: 'post the cost review here every…',
      threadId: interim!.id, title: 'Monday cost review' }), true, 'the model-made title replaces the clipped one')
    assert.equal(await titleOf(prisma, interim!.id), 'Monday cost review')

    // A conversation of its own (a report thread away from the target) is still left alone.
    const own = await conversation(prisma, seed)
    await createSourceTrigger(prisma, seed, { targetThreadId: here!.id, reportThreadId: own.id })
    assert.equal(await nameFrom(prisma, seed, own.id, 'Secret project codename'), undefined)
  })
})
