import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma } from '@prisma/client'

import {
  createSourceTrigger, rejection, reportThreadOf, withSourceRoom,
} from './agent-source-conversation-fixture.js'

/**
 * The data of docs/plans/2026-12-17-agent-conversation-organisation.md, held by
 * Postgres: a report thread is always a thread of the target's room, it
 * follows the target, a schedule reading its own thread never has one, and a
 * move is not a new rule (the launch revision stays). Bindings, occurrence
 * threads and the computed workspace kind are checked here too.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('a report thread must be a thread of the target room, and needs a target room', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed)
    assert.equal(await rejection(prisma, Prisma.sql`UPDATE agent_triggers SET report_thread_id = ${seed.roomThreadId}::uuid
      WHERE id = ${trigger.id}::uuid`), '23503', 'a thread of another room is refused by the composite key')
    assert.equal(await rejection(prisma, Prisma.sql`UPDATE agent_triggers SET report_thread_id = ${seed.secondChatId}::uuid
      WHERE id = ${trigger.id}::uuid`), null, 'a thread of the same room is accepted')
    assert.equal(await rejection(prisma, Prisma.sql`INSERT INTO agent_triggers (id, agent_id, type, config, report_thread_id, updated_at)
      VALUES (${randomUUID()}::uuid, ${seed.agentId}::uuid, 'scheduled', '{}', ${seed.secondChatId}::uuid, now())`), '23514',
    'with no target room MATCH SIMPLE would skip the key, so the CHECK refuses it')
  })
})

runDatabaseTest('deleting the report thread clears only the route; the target stays', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed, { reportThreadId: seed.secondChatId })
    await prisma.thread.delete({ where: { id: seed.secondChatId } })
    const after = await reportThreadOf(prisma, trigger.id)
    assert.equal(after.reportThreadId, null)
    assert.equal(after.targetChannelId, seed.dmId)
    assert.equal(after.targetThreadId, seed.chatId)
  })
})

runDatabaseTest('deleting the whole DM succeeds with a report thread in it', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed, { reportThreadId: seed.secondChatId })
    await prisma.channel.delete({ where: { id: seed.dmId } })
    const after = await reportThreadOf(prisma, trigger.id)
    assert.deepEqual([after.reportThreadId, after.targetChannelId, after.targetThreadId], [null, null, null])
  })
})

runDatabaseTest('a changed target clears the report thread unless the same write names a new one', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed, { reportThreadId: seed.secondChatId })

    await prisma.agentTrigger.update({ where: { id: trigger.id }, data: { name: 'Renamed' } })
    assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, seed.secondChatId, 'a rename keeps it')

    await prisma.agentTrigger.update({ where: { id: trigger.id }, data: { targetThreadId: seed.generalId } })
    assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, null, 'a new target thread clears it')

    await prisma.agentTrigger.update({ where: { id: trigger.id }, data: { reportThreadId: seed.secondChatId } })
    // Naming the old report thread again is not naming a new one.
    await prisma.agentTrigger.update({ where: { id: trigger.id },
      data: { targetThreadId: seed.chatId, reportThreadId: seed.secondChatId } })
    assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, null)

    // The destination edit: a new target and a fresh conversation, one statement.
    const fresh = await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId } })
    await prisma.agentTrigger.update({ where: { id: trigger.id },
      data: { targetThreadId: seed.generalId, reportThreadId: fresh.id } })
    assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, fresh.id, 'the new one is kept')

    // Another room: cleared, so the composite key never sees the old room's thread.
    await prisma.agentTrigger.update({ where: { id: trigger.id },
      data: { targetChannelId: seed.roomId, targetThreadId: seed.roomThreadId } })
    assert.equal((await reportThreadOf(prisma, trigger.id)).reportThreadId, null)
  })
})

runDatabaseTest('a skipWhenEmpty schedule never keeps a report thread, inserted or edited', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const inserted = await createSourceTrigger(prisma, seed, {
      config: { cron: '0 9 * * *', skipWhenEmpty: true }, reportThreadId: seed.secondChatId,
    })
    assert.equal((await reportThreadOf(prisma, inserted.id)).reportThreadId, null)

    const edited = await createSourceTrigger(prisma, seed, { reportThreadId: seed.secondChatId })
    await prisma.agentTrigger.update({ where: { id: edited.id },
      data: { config: { cron: '0 9 * * *', skipWhenEmpty: false } } })
    assert.equal((await reportThreadOf(prisma, edited.id)).reportThreadId, seed.secondChatId, 'false is not true')
    await prisma.agentTrigger.update({ where: { id: edited.id },
      data: { config: { cron: '0 9 * * *', skipWhenEmpty: true } } })
    assert.equal((await reportThreadOf(prisma, edited.id)).reportThreadId, null)
  })
})

runDatabaseTest('writing report_thread_id alone leaves the launch revision and the authorization guard alone', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const created = await createSourceTrigger(prisma, seed)
    // A personal authorization at revision 1: the rollback guard refuses any
    // change to it that does not bring a new revision.
    const trigger = await prisma.agentTrigger.update({ where: { id: created.id }, data: {
      personalInferenceAuthorization: { grant: 'kept' }, personalInferenceAuthorizationRevision: 1 } })
    const before = await reportThreadOf(prisma, trigger.id)
    await prisma.agentTrigger.update({ where: { id: trigger.id }, data: { reportThreadId: seed.secondChatId } })
    await prisma.$executeRaw`UPDATE agent_triggers SET report_thread_id = ${seed.generalId}::uuid
      WHERE id = ${trigger.id}::uuid`
    const after = await reportThreadOf(prisma, trigger.id)
    assert.equal(after.reportThreadId, seed.generalId)
    assert.equal(after.launchRevision, before.launchRevision, 'a move is not a new rule')
    const authorization = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id },
      select: { personalInferenceAuthorization: true, personalInferenceAuthorizationRevision: true } })
    assert.deepEqual(authorization, { personalInferenceAuthorization: { grant: 'kept' },
      personalInferenceAuthorizationRevision: 1 })

    // Control: the revision does move for a real rule change, so the check above can fail.
    await prisma.agentTrigger.update({ where: { id: trigger.id }, data: { targetThreadId: seed.secondChatId } })
    assert.notEqual((await reportThreadOf(prisma, trigger.id)).launchRevision, before.launchRevision)
  })
})

runDatabaseTest('an occurrence\'s run thread is written once; only deleting the thread clears it', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const trigger = await createSourceTrigger(prisma, seed)
    const unset = await prisma.agentTriggerDelivery.create({ data: { triggerId: trigger.id } })
    await prisma.agentTriggerDelivery.update({ where: { id: unset.id }, data: { runThreadId: seed.chatId } })
    assert.equal((await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: unset.id } })).runThreadId,
      seed.chatId, 'null to a value once')

    const delivery = await prisma.agentTriggerDelivery.create({ data: { triggerId: trigger.id,
      runThreadId: seed.secondChatId } })
    assert.equal(await rejection(prisma, Prisma.sql`UPDATE agent_trigger_deliveries
      SET run_thread_id = ${seed.chatId}::uuid WHERE id = ${delivery.id}::uuid`), '23514',
    'never another real thread')
    assert.equal(await rejection(prisma, Prisma.sql`UPDATE agent_trigger_deliveries
      SET run_thread_id = NULL WHERE id = ${delivery.id}::uuid`), '23514', 'never cleared by a writer')
    assert.equal(await rejection(prisma, Prisma.sql`UPDATE agent_trigger_deliveries
      SET run_thread_id = ${randomUUID()}::uuid WHERE id = ${unset.id}::uuid`), '23514')
    assert.equal(await rejection(prisma, Prisma.sql`UPDATE agent_trigger_deliveries
      SET run_thread_id = run_thread_id, retry_count = retry_count + 1 WHERE id = ${delivery.id}::uuid`), null,
    'rewriting the same value is no change')

    await prisma.thread.delete({ where: { id: seed.secondChatId } })
    const after = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: delivery.id } })
    assert.equal(after.runThreadId, null, 'the foreign key clears it')
  })
})

runDatabaseTest('a binding names a thread of its own room, one source once, with the right key for its kind', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const insert = (kind: string, threadId: string, projectId: string | null = null, workflowId: string | null = null) =>
      rejection(prisma, Prisma.sql`INSERT INTO agent_conversation_bindings
        (id, channel_id, agent_id, thread_id, kind, project_id, workflow_installation_id)
        VALUES (${randomUUID()}::uuid, ${seed.dmId}::uuid, ${seed.agentId}::uuid, ${threadId}::uuid, ${kind},
          ${projectId}::uuid, ${workflowId}::uuid)`)
    assert.equal(await insert('crm_watches', seed.roomThreadId), '23503', 'another room\'s thread')
    assert.equal(await insert('anything', seed.chatId), '23514', 'an unknown kind')
    assert.equal(await insert('project', seed.chatId), '23514', 'a project binding without its project')
    assert.equal(await insert('crm_watches', seed.chatId, seed.projectId), '23514', 'a project id on another kind')
    assert.equal(await insert('workflow', seed.chatId), '23514', 'a workflow binding without its installation')
    assert.equal(await insert('crm_watches', seed.chatId), null)
    assert.equal(await insert('crm_watches', seed.secondChatId), '23505', 'NULLS NOT DISTINCT: one CRM conversation')
    assert.equal(await insert('project', seed.chatId, seed.projectId), null)
    assert.equal(await insert('project', seed.secondChatId, seed.projectId), '23505', 'one per project')

    await prisma.thread.delete({ where: { id: seed.chatId } })
    assert.equal(await prisma.agentConversationBinding.count({ where: { channelId: seed.dmId } }), 0,
      'a binding goes with its conversation')
  })
})

runDatabaseTest('work_kind is computed from the three workspace markers, and the client never writes it', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const triggerId = randomUUID()
    const cases: Array<[Prisma.InputJsonValue | undefined, string | null]> = [
      [{ internalEvent: { triggerId, event: 'x.y', subjectKey: 's' } }, 'event'],
      [{ taskId: randomUUID(), triggerId }, 'ticket'],
      [{ pageId: randomUUID(), triggerId }, 'document'],
      [{ taskId: randomUUID() }, null],
      [{ personalSmsKey: 'k' }, null],
      [['internalEvent'], null],
      [undefined, null],
    ]
    for (const [metadata, expected] of cases) {
      const thread = await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId,
        ...(metadata === undefined ? {} : { metadata }) } })
      const [row] = await prisma.$queryRaw<Array<{ work_kind: string | null }>>`SELECT work_kind FROM threads
        WHERE id = ${thread.id}::uuid`
      assert.equal(row?.work_kind, expected, JSON.stringify(metadata))
    }
    const thread = await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId } })
    await prisma.thread.update({ where: { id: thread.id }, data: { metadata: { taskId: randomUUID(), triggerId } } })
    const [row] = await prisma.$queryRaw<Array<{ work_kind: string | null }>>`SELECT work_kind FROM threads
      WHERE id = ${thread.id}::uuid`
    assert.equal(row?.work_kind, 'ticket', 'recomputed on update')
    assert.equal(await rejection(prisma, Prisma.sql`UPDATE threads SET work_kind = 'ticket'
      WHERE id = ${seed.chatId}::uuid`), '428C9', 'a generated column cannot be written')
  })
})
