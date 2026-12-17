import assert from 'node:assert/strict'
import test from 'node:test'

import { randomUUID } from 'node:crypto'

import { Prisma } from '@prisma/client'

import {
  afterUpdatedWhere, feedVisibleMessageSql, readAdmittedInBatches, SPOKEN_BATCHES, spokenThreadIds,
} from '../src/feed-visible-message.js'
import { withSourceRoom } from './agent-source-conversation-fixture.js'

/** The feed-visible rule, stated once in SQL, and the reads that ask it on its partial index. */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('the rule draws exactly the messages the feed draws', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const rows: Array<{ data: Prisma.MessageUncheckedCreateInput; visible: boolean }> = [
      { data: { threadId: seed.chatId, role: 'user', content: 'hi' }, visible: true },
      { data: { threadId: seed.chatId, role: 'assistant', content: 'hello' }, visible: true },
      { data: { threadId: seed.chatId, role: 'system', content: 'kickoff' }, visible: false },
      { data: { threadId: seed.chatId, role: 'user', content: 'gone', deletedAt: new Date() }, visible: false },
      { data: { threadId: seed.chatId, role: 'system', content: 'asked',
        metadata: { channelAccess: 'requested' } }, visible: true },
      { data: { threadId: seed.chatId, role: 'system', content: 'other', metadata: { channelAccess: 'other' } },
        visible: false },
      { data: { threadId: seed.chatId, role: 'system', content: 'started',
        metadata: { ticketWorkEvent: { kind: 'woken' } } }, visible: true },
      { data: { threadId: seed.chatId, role: 'system', content: 'unknown',
        metadata: { ticketWorkEvent: { kind: 'not-a-kind' } } }, visible: false },
    ]
    const created = []
    for (const row of rows) created.push({ ...row, id: (await prisma.message.create({ data: row.data })).id })
    const all = created.map((row) => row.id)
    const viaSql = new Set((await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT m.id FROM messages m
      WHERE m.id IN (${Prisma.join(all.map((id) => Prisma.sql`${id}::uuid`))}) AND ${feedVisibleMessageSql('m')}`))
      .map((row) => row.id))
    for (const row of created) {
      assert.equal(viaSql.has(row.id), row.visible, `sql: ${row.data.content}`)
    }
  })
})

runDatabaseTest('the partial index names every literal the rule names', async () => {
  await withSourceRoom(async (prisma) => {
    // The planner serves `feedVisibleMessageSql` from the partial index only
    // when the two predicates name the same constants: a kind added to the
    // rule without a new index silently drops back to scanning a thread.
    const [index] = await prisma.$queryRaw<Array<{ indexdef: string }>>(Prisma.sql`
      SELECT indexdef FROM pg_indexes WHERE indexname = 'messages_feed_visible_thread_created_idx'`)
    assert.ok(index, 'the feed-visible index exists')
    const rule = feedVisibleMessageSql('m').sql
    const literals = [...rule.matchAll(/'([^']+)'/g)].map((match) => match[1])
      .filter((literal) => !['system', 'channelAccess', 'ticketWorkEvent', 'kind'].includes(literal ?? ''))
    assert.ok(literals.length >= 7, 'the rule writes its constants into the SQL text')
    for (const literal of literals) assert.ok(index.indexdef.includes(`'${literal}'`), `index names ${literal}`)
  })
})

runDatabaseTest('a thread read admits by "spoken" before its limit, in batches', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const silent = await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId } })
    await prisma.message.create({ data: { threadId: silent.id, role: 'system', content: 'kickoff' } })
    await prisma.message.create({ data: { threadId: seed.secondChatId, role: 'assistant', content: 'said' } })
    const spoken = await spokenThreadIds(prisma, [silent.id, seed.secondChatId, seed.chatId])
    assert.deepEqual([...spoken], [seed.secondChatId])

    // The silent thread is the newest; a limit of one still finds the spoken one behind it.
    const order = [silent.id, seed.secondChatId]
    const reads: Array<string | null> = []
    const kept = await readAdmittedInBatches<{ id: string }>(prisma, {
      read: async (after) => {
        reads.push(after?.id ?? null)
        const from = after ? order.indexOf(after.id) + 1 : 0
        return order.slice(from).map((id) => ({ id }))
      },
      admit: (_row, isSpoken) => isSpoken,
      take: 1,
    })
    assert.deepEqual(kept.map((row) => row.id), [seed.secondChatId])
    assert.deepEqual(reads, [null], 'a short batch ends the read')
  })
})

runDatabaseTest('a read stops after its last batch: a spoken row just inside is found, just outside is not', async () => {
  await withSourceRoom(async (prisma, seed) => {
    await prisma.message.create({ data: { threadId: seed.secondChatId, role: 'assistant', content: 'said' } })
    // Silent rows (ids no message names) in front of the one spoken thread, read in the order given.
    const readBehind = async (silent: number, batches?: readonly number[]) => {
      const order = [...Array.from({ length: silent }, () => randomUUID()), seed.secondChatId]
      const sizes: number[] = []
      const kept = await readAdmittedInBatches<{ id: string }>(prisma, {
        read: async (after, take) => {
          sizes.push(take)
          const from = after ? order.indexOf(after.id) + 1 : 0
          return order.slice(from, from + take).map((id) => ({ id }))
        },
        admit: (_row, isSpoken) => isSpoken,
        take: 1,
        ...(batches ? { batches } : {}),
      })
      return { found: kept.map((row) => row.id), sizes }
    }
    const total = SPOKEN_BATCHES.reduce((sum, size) => sum + size, 0)
    assert.equal(total, 7500)
    const inside = await readBehind(total - 1)
    assert.deepEqual(inside.found, [seed.secondChatId], 'the last row the batches reach is admitted')
    assert.deepEqual(inside.sizes, [...SPOKEN_BATCHES], 'three reads, each with one probe')
    const outside = await readBehind(total)
    assert.deepEqual(outside.found, [], 'a row past the last batch is never read')
    assert.deepEqual(outside.sizes, [...SPOKEN_BATCHES], 'and nothing is read after it')
    // A caller's own batches bound it the same way.
    assert.deepEqual((await readBehind(2, [2, 3])).found, [seed.secondChatId])
    assert.deepEqual((await readBehind(5, [2, 3])).found, [])
  })
})

runDatabaseTest('threads that tie on updatedAt are each read once across batch edges', async () => {
  await withSourceRoom(async (prisma, seed) => {
    const threads = []
    for (let index = 0; index < 5; index += 1) {
      threads.push(await prisma.thread.create({ data: { channelId: seed.dmId, agentId: seed.agentId } }))
    }
    const ids = threads.map((thread) => thread.id)
    // The lowest id is the last in (updatedAt desc, id desc) order, and the only one spoken in.
    const last = [...ids].sort()[0]!
    await prisma.message.create({ data: { threadId: last, role: 'user', content: 'hello' } })
    const tie = new Date('2026-12-17T09:00:00.000Z')
    await prisma.$executeRaw(Prisma.sql`UPDATE threads SET updated_at = ${tie} WHERE id = ANY(${ids}::uuid[])`)
    const seen: string[] = []
    const kept = await readAdmittedInBatches<{ id: string; updatedAt: Date }>(prisma, {
      read: async (after, take) => {
        const rows = await prisma.thread.findMany({
          where: { AND: [{ id: { in: ids } }, afterUpdatedWhere(after)] },
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          take,
          select: { id: true, updatedAt: true },
        })
        seen.push(...rows.map((row) => row.id))
        return rows
      },
      admit: (_row, isSpoken) => isSpoken,
      take: 1,
      batches: [2, 2, 2],
    })
    assert.deepEqual(kept.map((row) => row.id), [last])
    assert.equal(seen.length, 5, 'every tied thread was read')
    assert.equal(new Set(seen).size, 5, 'and none twice')
  })
})
