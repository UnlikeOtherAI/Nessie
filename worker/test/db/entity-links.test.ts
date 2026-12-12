import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { Prisma, PrismaClient } from '@prisma/client'
import { presentedTicketIdsOf } from '@nessie/schemas'

import {
  backfillMessageTicketLinks, ENTITY_LINK_BACKFILL_PASSES,
} from '../../src/control/entity-link-backfill.js'
import { createAgentMessage, replaceAgentMessageContent } from '../../src/run/execute/agent-message.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { runDatabaseTest } from './support.js'

/**
 * "Presented in" is written in the message's own write and kept true by it
 * (docs/plans/2026-12-09-nessie-ontology/step3-related-sweep.md): a message
 * that presents tickets projects them in the transaction that creates it, a
 * replaced version replaces its rows, a deleted message takes them, and the
 * backfill of older messages records its progress with each batch so a worker
 * that stops resumes where it was and ends with the set a full rebuild gives.
 */

const world = async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID().slice(0, 8)
  const organization = await prisma.organization.create({ data: { name: `entity-links-${suffix}` } })
  const project = await prisma.project.create({ data: { name: `p-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `t-${suffix}`, projectId: project.id } })
  const room = await prisma.channel.create({ data: {
    label: `room-${suffix}`, organizationId: organization.id, projectId: project.id,
    slug: `room-${suffix}`, teamId: team.id, type: 'standard', visibility: 'public',
  } })
  const thread = await prisma.thread.create({ data: { channelId: room.id, title: 'General' } })
  const agent = await prisma.agent.create({ data: {
    name: `a-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id,
  } })
  const tickets = await Promise.all([1, 2, 3, 4].map((n) => prisma.task.create({ data: {
    organizationId: organization.id, projectId: project.id, title: `Ticket ${n}`,
  } })))
  const context = {
    boundAgentIds: [],
    channel: { id: room.id, organizationId: organization.id, projectId: project.id, teamId: team.id },
    consumedSources: createConsumedSourceSink(),
    run: { id: randomUUID(), threadId: thread.id },
  } as unknown as RunContext
  return {
    prisma, organizationId: organization.id, thread, agent, tickets: tickets.map((ticket) => ticket.id), context,
  }
}
type World = Awaited<ReturnType<typeof world>>

const teardown = async (w: World) => {
  await w.prisma.organization.delete({ where: { id: w.organizationId } })
  await w.prisma.$disconnect()
}

const rowsOf = async (w: World, messageId: string) => (await w.prisma.entityLink.findMany({
  where: { sourceKind: 'message', sourceId: messageId }, orderBy: { toId: 'asc' },
})).map((row) => row.toId)

const sorted = (ids: string[]) => [...ids].sort()

const post = (w: World, metadata: Prisma.InputJsonValue | undefined) => createAgentMessage(w.prisma, w.context, {
  agentId: w.agent.id, content: 'Here are the tickets.', role: 'assistant', threadId: w.thread.id, metadata,
})

runDatabaseTest('an agent message projects the tickets it presents, in its own write, once each', async () => {
  const w = await world()
  try {
    const [a, b, c] = w.tickets as [string, string, string]
    const list = await post(w, { taskListPresentation: { schemaVersion: 1, taskIds: [a, b] } })
    assert.deepEqual(await rowsOf(w, list.id), sorted([a, b]))
    // The one-ticket pointer is read too, and a ticket named twice is one row.
    const both = await post(w, { taskListPresentation: { schemaVersion: 1, taskIds: [b] },
      taskPresentation: { schemaVersion: 1, taskId: b } })
    assert.deepEqual(await rowsOf(w, both.id), [b])
    const pointer = await post(w, { taskPresentation: { schemaVersion: 1, taskId: c } })
    assert.deepEqual(await rowsOf(w, pointer.id), [c])
    // A message that names none writes none, and a malformed pointer is not one.
    const plain = await post(w, { other: 1 })
    const malformed = await post(w, { taskListPresentation: { schemaVersion: 1, taskIds: ['nope'] } })
    assert.deepEqual([await rowsOf(w, plain.id), await rowsOf(w, malformed.id)], [[], []])
    const row = await w.prisma.entityLink.findFirstOrThrow({ where: { sourceId: list.id } })
    assert.deepEqual([row.linkType, row.toKind, row.sourceKind, row.organizationId],
      ['message.presents', 'ticket', 'message', w.organizationId])
  } finally { await teardown(w) }
})

runDatabaseTest('a replaced version replaces its rows, a replay adds none, and deletion takes them', async () => {
  const w = await world()
  try {
    const [a, b] = w.tickets as [string, string]
    const message = await post(w, { taskListPresentation: { schemaVersion: 1, taskIds: [a] } })
    const replaceWith = (metadata: Prisma.InputJsonValue) => replaceAgentMessageContent(w.prisma, w.context, {
      messageId: message.id, content: 'Edited.', metadata })
    await replaceWith({ taskListPresentation: { schemaVersion: 1, taskIds: [b] } })
    assert.deepEqual(await rowsOf(w, message.id), [b], 'the new version names b only')
    await replaceWith({ taskListPresentation: { schemaVersion: 1, taskIds: [b] } })
    assert.deepEqual(await rowsOf(w, message.id), [b], 'the same version again changes nothing')
    await replaceWith({ taskListPresentation: { schemaVersion: 1, taskIds: [a, b] } })
    assert.deepEqual(await rowsOf(w, message.id), sorted([a, b]))
    await replaceWith({ note: 'no tickets any more' })
    assert.deepEqual(await rowsOf(w, message.id), [], 'dropping the presentation drops the rows')

    const again = await post(w, { taskListPresentation: { schemaVersion: 1, taskIds: [a] } })
    await w.prisma.message.update({ where: { id: again.id }, data: { deletedAt: new Date() } })
    assert.deepEqual(await rowsOf(w, again.id), [], 'a tombstoned message takes its rows')
    const removed = await post(w, { taskListPresentation: { schemaVersion: 1, taskIds: [b] } })
    await w.prisma.message.delete({ where: { id: removed.id } })
    assert.deepEqual(await rowsOf(w, removed.id), [], 'a deleted message takes its rows')
  } finally { await teardown(w) }
})

/** Messages written before the projection existed: metadata names tickets, no rows. */
const seedOlderMessages = async (w: World, count: number) => {
  const ids: string[] = []
  for (let index = 0; index < count; index += 1) {
    const ticket = w.tickets[index % w.tickets.length] as string
    const metadata = index % 3 === 0 ? { other: index }
      : index % 3 === 1 ? { taskListPresentation: { schemaVersion: 1, taskIds: [ticket, w.tickets[(index + 1) % 4]] } }
        : { taskPresentation: { schemaVersion: 1, taskId: ticket } }
    ids.push((await w.prisma.message.create({ data: {
      content: `older ${index}`, role: 'assistant', threadId: w.thread.id, agentId: w.agent.id, metadata,
    } })).id)
  }
  return ids
}

/** What a full rebuild would write for these messages, from the same reader the writers use. */
const fullRebuild = async (w: World, ids: string[]) => {
  const messages = await w.prisma.message.findMany({ where: { id: { in: ids }, deletedAt: null } })
  return messages.flatMap((message) => (presentedTicketIdsOf(message.metadata) ?? [])
    .map((ticket) => `${message.id}:${ticket}`)).sort()
}

const stored = async (w: World, ids: string[]) => (await w.prisma.entityLink.findMany({
  where: { sourceId: { in: ids } },
})).map((row) => `${row.sourceId}:${row.toId}`).sort()

runDatabaseTest('the backfill records its progress, resumes after a failed step, and ends with a full rebuild', async () => {
  const w = await world()
  try {
    const backfillWhere = { namespace: 'entity_link_backfill' }
    const backfillKey = { namespace_scopeKey: { namespace: 'entity_link_backfill', scopeKey: 'message.presents' } }
    await w.prisma.systemCursor.deleteMany({ where: backfillWhere })
    const ids = await seedOlderMessages(w, 11)
    const expected = await fullRebuild(w, ids)
    assert.ok(expected.length > 0)
    assert.deepEqual(await stored(w, ids), [], 'nothing is projected before the walk')

    // A step that fails after projecting its batch leaves no rows and no progress behind.
    const faulty = { $transaction: <T>(run: (tx: Prisma.TransactionClient) => Promise<T>) =>
      w.prisma.$transaction((tx) => run(new Proxy(tx, { get: (target, name) => {
        if (name === 'systemCursor') {
          return { findUnique: target.systemCursor.findUnique.bind(target.systemCursor),
            upsert: () => { throw new Error('the worker stopped') } }
        }
        const value = Reflect.get(target, name) as unknown
        return typeof value === 'function' ? value.bind(target) : value
      } }))) } as unknown as PrismaClient
    await assert.rejects(backfillMessageTicketLinks(faulty, 4), /the worker stopped/)
    assert.deepEqual(await stored(w, ids), [], 'the failed step wrote nothing')
    assert.equal(await w.prisma.systemCursor.count({ where: backfillWhere }), 0, 'and recorded no progress')

    // Healthy steps: progress is recorded with each batch, and a second client resumes from it.
    const first = await backfillMessageTicketLinks(w.prisma, 4)
    const recorded = await w.prisma.systemCursor.findUniqueOrThrow({ where: backfillKey })
    const recordedMeta = (recorded.metadata ?? {}) as { examined?: number; passes?: number }
    assert.equal(first.examined, 4)
    assert.ok(recorded.cursorText, 'the cursor is the last message the step walked past')
    assert.equal(recordedMeta.examined, 4)
    await w.prisma.$disconnect()
    const resumed = new PrismaClient()
    try {
      let steps = 0
      for (;;) {
        const step = await backfillMessageTicketLinks(resumed, 4)
        steps += 1
        if (step.rested) break
        assert.ok(steps < 60, 'the walk ends: two passes over a dozen messages take a few steps, never dozens')
      }
      assert.deepEqual(await resumed.entityLink.findMany({ where: { sourceId: { in: ids } } })
        .then((rows) => rows.map((row) => `${row.sourceId}:${row.toId}`).sort()), expected,
      'after the walk the rows are exactly a full rebuild')
      const state = await resumed.systemCursor.findUniqueOrThrow({ where: backfillKey })
      const stateMeta = (state.metadata ?? {}) as { examined?: number; projected?: number; passes?: number }
      assert.equal(stateMeta.passes, ENTITY_LINK_BACKFILL_PASSES)
      assert.equal(state.cursorText, null)
      // A rested walk does nothing, and a replayed pass writes no duplicate.
      assert.deepEqual(await backfillMessageTicketLinks(resumed, 4),
        { examined: 0, projected: 0, passComplete: false, rested: true })
      await resumed.systemCursor.update({ where: backfillKey, data: { metadata: { ...stateMeta, passes: 0 } } })
      while (!(await backfillMessageTicketLinks(resumed, 4)).rested) { /* a second walk */ }
      assert.deepEqual(await resumed.entityLink.findMany({ where: { sourceId: { in: ids } } })
        .then((rows) => rows.map((row) => `${row.sourceId}:${row.toId}`).sort()), expected)
    } finally {
      await resumed.systemCursor.deleteMany({ where: backfillWhere })
      await resumed.organization.delete({ where: { id: w.organizationId } })
      await resumed.$disconnect()
    }
  } catch (error) {
    await teardown(w).catch(() => undefined)
    throw error
  }
})
