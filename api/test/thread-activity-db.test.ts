import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { encodeKeysetCursor } from '@nessie/schemas'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'

import {
  countUnreadThreadActivity, listThreadActivity, markThreadActivityRead, ThreadActivityReadChangedError,
} from '../src/services/thread-activity.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * The Threads inbox against real rows: what it lists, in which order, how it
 * pages and what it counts must be exactly the entitled, disclosure-filtered
 * set — the SQL paging may not widen or narrow it. Cleanup is scoped to the
 * seeded organisation; nothing here counts global rows.
 */
dbTest('thread activity lists entitled followed conversations, pages them in SQL and counts unread', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const viewer = randomUUID()
  const other = randomUUID()
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 4, 9, minute))
  try {
    await prisma.organization.create({ data: { id: organizationId, name: `thread-activity-${organizationId}` } })
    await prisma.user.createMany({ data: [
      { id: viewer, email: `${viewer}@test.local`, displayName: 'Viewer' },
      { id: other, email: `${other}@test.local`, displayName: 'Other' },
    ] })
    await prisma.organizationMember.createMany({ data: [
      { organizationId, userId: viewer, role: 'member' },
      { organizationId, userId: other, role: 'member' },
    ] })
    const project = await prisma.project.create({ data: { name: 'Inbox', organizationId } })
    const team = await prisma.team.create({ data: { name: 'Inbox', projectId: project.id } })
    const otherProject = await prisma.project.create({ data: { name: 'Elsewhere', organizationId } })
    const otherTeam = await prisma.team.create({ data: { name: 'Elsewhere', projectId: otherProject.id } })
    const room = async (input: {
      teamId: string; projectId: string; visibility: 'public' | 'private'; members: string[]
    }) => {
      const label = `room-${randomUUID()}`
      const channel = await prisma.channel.create({ data: {
        organizationId, projectId: input.projectId, teamId: input.teamId, label, slug: label,
        type: 'standard', visibility: input.visibility,
        members: { create: input.members.map((userId) => ({ userId, createdAt: at(-1) })) },
      } })
      const thread = await prisma.thread.create({ data: { channelId: channel.id } })
      return { channel, thread }
    }
    const general = await room({ teamId: team.id, projectId: project.id,
      visibility: 'public', members: [viewer, other] })
    const elsewhere = await room({ teamId: otherTeam.id, projectId: otherProject.id,
      visibility: 'public', members: [viewer, other] })
    const closed = await room({ teamId: team.id, projectId: project.id, visibility: 'private', members: [other] })

    const post = async (threadId: string, input: {
      minute: number; userId?: string | null; rootMessageId?: string; withheld?: boolean
      role?: 'user' | 'assistant' | 'system'
    }) => prisma.message.create({ data: {
      threadId, rootMessageId: input.rootMessageId ?? null,
      userId: input.userId === undefined ? other : input.userId,
      role: input.role ?? 'user', content: `message at ${input.minute}`, createdAt: at(input.minute),
      ...(input.withheld ? { basisScopes: { create: { organizationId, scopeType: 'user', scopeId: other } } } : {}),
    } })
    // A: the latest reply is withheld and the newest is the viewer's own, so the
    // row's activity is the earlier readable reply; the count excludes the withheld one.
    const a = await post(general.thread.id, { minute: 0, userId: viewer })
    const aReadable = await post(general.thread.id, { minute: 10, rootMessageId: a.id })
    await post(general.thread.id, { minute: 30, rootMessageId: a.id, withheld: true })
    await post(general.thread.id, { minute: 31, rootMessageId: a.id, userId: viewer })
    await post(general.thread.id, { minute: 32, rootMessageId: a.id, role: 'system', userId: null })
    // B: an agent's reply (no user) is somebody else's.
    const b = await post(general.thread.id, { minute: 1, userId: viewer })
    const bReply = await post(general.thread.id, { minute: 20, rootMessageId: b.id, userId: null, role: 'assistant' })
    // C: read past its reply.
    const c = await post(general.thread.id, { minute: 2 })
    const cReply = await post(general.thread.id, { minute: 15, rootMessageId: c.id })
    await prisma.messageConversationReadState.create({ data: {
      rootMessageId: c.id, userId: viewer, lastReadAt: at(15), lastReadMessageId: cReply.id,
    } })
    // D..H: plain unread rows to page through.
    const plain = Array.from({ length: 5 }, () => randomUUID())
    const plainMessage = { threadId: general.thread.id, userId: other, role: 'user' as const }
    await prisma.message.createMany({ data: plain.map((id, i) => ({
      ...plainMessage, id, createdAt: at(3 + i), content: `message at ${3 + i}`,
    })) })
    await prisma.message.createMany({ data: plain.map((rootMessageId, i) => ({
      ...plainMessage, rootMessageId, createdAt: at(40 + i), content: `message at ${40 + i}`,
    })) })
    // Never listed: another team's room, a private room the viewer is not in,
    // only the viewer's own replies, a withheld root, a deleted root.
    const foreign = await post(elsewhere.thread.id, { minute: 4 })
    await post(elsewhere.thread.id, { minute: 50, rootMessageId: foreign.id })
    const hidden = await post(closed.thread.id, { minute: 5 })
    await post(closed.thread.id, { minute: 51, rootMessageId: hidden.id })
    const ownOnly = await post(general.thread.id, { minute: 6, userId: viewer })
    await post(general.thread.id, { minute: 52, rootMessageId: ownOnly.id, userId: viewer })
    const withheldRoot = await post(general.thread.id, { minute: 7, withheld: true })
    await post(general.thread.id, { minute: 53, rootMessageId: withheldRoot.id })
    const deletedRoot = await post(general.thread.id, { minute: 8 })
    await post(general.thread.id, { minute: 54, rootMessageId: deletedRoot.id })
    await prisma.message.update({ where: { id: deletedRoot.id }, data: { deletedAt: at(55) } })
    const followed = [a.id, b.id, c.id, ...plain, foreign.id, hidden.id, ownOnly.id, withheldRoot.id, deletedRoot.id]
    await prisma.messageThreadFollow.createMany({
      data: followed.map(rootMessageId => ({ rootMessageId, userId: viewer })),
    })

    const personDisplays = { resolve: async () => [] } as unknown as LivePersonDisplayResolver
    const list = (input: { cursor?: string; limit?: number; unreadOnly?: boolean } = {}) => listThreadActivity(prisma, {
      organizationId, teamId: team.id, userId: viewer, personDisplays, ...input,
    })

    const expectedOrder = [...plain.toReversed(), b.id, c.id, a.id]
    const seen: string[] = []
    let cursor: string | undefined
    let pages = 0
    do {
      const page = await list({ limit: 3, ...(cursor ? { cursor } : {}) })
      assert.equal(page.data.unreadTotal, 7, 'every page carries the same unread total')
      seen.push(...page.data.items.map((item) => item.rootMessageId))
      cursor = page.meta.nextCursor ?? undefined
      assert.equal(page.meta.hasMore, cursor !== undefined)
      pages += 1
    } while (cursor && pages < 10)
    assert.deepEqual(seen, expectedOrder, 'newest readable activity first, each row once, nothing unentitled')

    const first = await list()
    const rowA = first.data.items.find((item) => item.rootMessageId === a.id)!
    assert.equal(rowA.latestReply.id, aReadable.id, 'a withheld reply is never the shown activity')
    assert.equal(rowA.replyCount, 2,
      'the count is the readable set, own replies included, withheld and system excluded')
    assert.equal(rowA.unread, true)
    const rowB = first.data.items.find((item) => item.rootMessageId === b.id)!
    assert.equal(rowB.latestReply.id, bReply.id)
    assert.equal(rowB.latestReply.author, undefined)
    assert.equal(first.data.items.find((item) => item.rootMessageId === c.id)!.unread, false)
    assert.equal(rowA.channelId, general.channel.id)
    assert.equal(rowA.threadTitle, null, 'a General row keeps saying only where it is')

    const unread = await list({ unreadOnly: true })
    assert.deepEqual(unread.data.items.map((item) => item.rootMessageId), expectedOrder.filter((id) => id !== c.id))
    assert.equal(unread.data.unreadTotal, 7)

    const six = await list({ unreadOnly: true, limit: 6 })
    assert.equal(six.meta.hasMore, true)
    const tail = await list({ unreadOnly: true, limit: 5, cursor: six.meta.nextCursor! })
    assert.deepEqual(tail.data.items.map((item) => item.rootMessageId), [a.id])
    assert.equal(tail.meta.hasMore, false)
    const beyond = await list({
      cursor: encodeKeysetCursor({ createdAt: at(0), id: '00000000-0000-0000-0000-000000000000' }),
    })
    assert.deepEqual(beyond.data.items, [])
    assert.equal(beyond.data.unreadTotal, 7, 'a page past the end still reports the total')
    const scope = { organizationId, teamId: team.id, userId: viewer }
    let badgeRechecks = 0
    const badge = prisma.$extends({ query: { message: { async findMany({ args, query }) {
      assert.equal(args.select?.content, undefined, 'the badge never fetches message bodies')
      assert.equal(args.select?.user, undefined, 'the badge never fetches authors')
      if (args.where?.id) {
        assert.ok(args.where.thread, 'the badge repeats the room access check')
        assert.ok(args.select?.basisScopes && args.select.disclosureSources)
        badgeRechecks++
      }
      return query(args)
    } } } }) as unknown as PrismaClient
    assert.equal(await countUnreadThreadActivity(badge, scope), unread.data.unreadTotal)
    assert.equal(badgeRechecks, 1)
    const memberId = (await prisma.channelMember.findUniqueOrThrow({
      where: { channelId_userId: { channelId: general.channel.id, userId: viewer } },
    })).id
    await prisma.messageUnreadMark.create({ data: { memberId, messageId: aReadable.id } })
    assert.deepEqual(await markThreadActivityRead(prisma, scope), [general.thread.id])
    assert.equal(await prisma.messageUnreadMark.count({ where: { memberId, messageId: aReadable.id } }), 0)
    assert.deepEqual(await markThreadActivityRead(prisma, scope), [], 'repeating the action is a no-op')
    const caughtUp = await list({ unreadOnly: true })
    assert.deepEqual(caughtUp.data.items, [])
    assert.equal(caughtUp.data.unreadTotal, 0, 'an empty unread page still reports the total')

    assert.equal(await countUnreadThreadActivity(badge, scope), 0)
    await post(general.thread.id, { minute: 60, rootMessageId: a.id })
    assert.equal((await list({ unreadOnly: true })).data.unreadTotal, 1)
    assert.equal(await countUnreadThreadActivity(badge, scope), 1)
    const member = { channelId: general.channel.id, userId: viewer }
    await prisma.channelMember.delete({ where: { channelId_userId: member } })
    const afterLeaving = await list({ unreadOnly: true })
    assert.equal(afterLeaving.data.unreadTotal, 0)
    assert.deepEqual(afterLeaving.data.items, [])
    assert.equal(await countUnreadThreadActivity(badge, scope), 0)
    await prisma.channelMember.create({ data: member })
    assert.equal((await list({ unreadOnly: true })).data.unreadTotal, 0)

    // The selected team is the boundary: the other team's follow is its own inbox.
    const otherTeamView = await listThreadActivity(prisma, {
      organizationId, teamId: otherTeam.id, userId: viewer, personDisplays,
    })
    assert.deepEqual(otherTeamView.data.items.map((item) => item.rootMessageId), [foreign.id])
    assert.equal(otherTeamView.data.unreadTotal, 1)
  } finally {
    await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
    await prisma.user.deleteMany({ where: { id: { in: [viewer, other] } } })
    await prisma.$disconnect()
  }
})

for (const change of ['arrival', 'new-basis', 'changed-basis', 'hidden-count', 'hydration', 'continuous'] as const) {
  dbTest(`thread activity excludes disclosure changes during ${change}`, async () => {
    const prisma = new PrismaClient()
    const organizationId = randomUUID()
    const viewer = randomUUID()
    const other = randomUUID()
    try {
      await prisma.organization.create({ data: { id: organizationId, name: `activity-race-${organizationId}` } })
      await prisma.user.createMany({ data: [viewer, other].map(id => ({ id, email: `${id}@test.local` })) })
      await prisma.organizationMember.createMany({ data: [viewer, other].map(userId => ({ organizationId, userId })) })
      const project = await prisma.project.create({ data: { name: 'Race', organizationId } })
      const team = await prisma.team.create({ data: { name: 'Race', projectId: project.id } })
      const channel = await prisma.channel.create({ data: {
        organizationId, projectId: project.id, teamId: team.id, label: 'Race', slug: randomUUID(),
        type: 'standard', visibility: 'public', members: { create: [{ userId: viewer, createdAt: new Date('2026-11-03') }, { userId: other }] },
      } })
      const thread = await prisma.thread.create({ data: { channelId: channel.id } })
      const at = (minute: number) => new Date(Date.UTC(2026, 10, 4, 10, minute))
      const post = (minute: number, rootMessageId?: string, scopeId?: string) => prisma.message.create({ data: {
        threadId: thread.id, userId: other, role: 'user', content: `canary-${minute}`, createdAt: at(minute),
        rootMessageId, ...(scopeId ? { basisScopes: { create: { organizationId, scopeType: 'user', scopeId } } } : {}),
      } })
      const root = await post(0)
      const older = await post(1, root.id)
      const newer = change === 'arrival' ? null : await post(2, root.id,
        change === 'changed-basis' || change === 'hidden-count' ? viewer : undefined)
      const newest = change === 'hidden-count' ? await post(3, root.id) : null
      await prisma.messageThreadFollow.create({ data: { rootMessageId: root.id, userId: viewer } })
      await prisma.messageConversationReadState.create({ data: {
        rootMessageId: root.id, userId: viewer, lastReadAt: at(newest ? 3 : 1),
        lastReadMessageId: newest?.id ?? older.id,
      } })
      const hide = async (id: string) => {
        await prisma.messageBasisScope.deleteMany({ where: { messageId: id } })
        await prisma.messageBasisScope.create({
          data: { messageId: id, organizationId, scopeType: 'user', scopeId: other },
        })
      }
      let preflight = false
      let hydrations = 0
      const racing = prisma.$extends({ query: { message: { async findMany({ args, query }) {
        if (args.where?.basisScopes && !preflight) {
          const result = await query(args)
          preflight = true
          if (change === 'arrival') await post(2, root.id, other)
          else if (change !== 'hydration' && change !== 'continuous') await hide(newer!.id)
          return result
        }
        if (args.select?.content && args.where?.id) {
          if (change === 'hydration' && hydrations === 0) await hide(newer!.id)
          if (change === 'continuous') await hide(hydrations === 0 ? newer!.id : older.id)
          hydrations++
        }
        return query(args)
      } } } }) as unknown as PrismaClient
      const read = () => listThreadActivity(racing, { organizationId, teamId: team.id, userId: viewer,
        personDisplays: { resolve: async () => [] } as unknown as LivePersonDisplayResolver })
      if (change === 'continuous') {
        await assert.rejects(read, ThreadActivityReadChangedError)
      } else {
        const page = await read()
        assert.equal(page.data.items.length, 1)
        assert.equal(page.data.items[0]!.latestReply.id, newest?.id ?? older.id)
        assert.equal(page.data.items[0]!.replyCount, newest ? 2 : 1, 'private replies do not affect counts')
        assert.equal(page.data.unreadTotal, 0, 'private replies do not affect the unread badge')
        assert.equal(JSON.stringify(page).includes('canary-2'), false, 'private reply content never leaves the read')
      }
      assert.equal(preflight, true)
      if (change === 'hydration' || change === 'continuous') {
        // The badge only selects unread rows. Give it two unread replies so
        // losing both during the two admissions must fail closed.
        await prisma.messageConversationReadState.deleteMany({ where: { rootMessageId: root.id, userId: viewer } })
        await prisma.messageBasisScope.deleteMany({ where: { messageId: { in: [newer!.id, older.id] } } })
        let checks = 0
        const badgeRace = prisma.$extends({ query: { message: { async findMany({ args, query }) {
          if (args.where?.id) {
            if (checks === 0) await hide(newer!.id)
            else if (change === 'continuous') await hide(older.id)
            checks++
          }
          return query(args)
        } } } }) as unknown as PrismaClient
        const count = () => countUnreadThreadActivity(badgeRace, { organizationId, teamId: team.id, userId: viewer })
        if (change === 'continuous') await assert.rejects(count, ThreadActivityReadChangedError)
        else assert.equal(await count(), 1)
        assert.equal(checks, 2)
      }
    } finally {
      await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
      await prisma.user.deleteMany({ where: { id: { in: [viewer, other] } } })
      await prisma.$disconnect()
    }
  })
}
