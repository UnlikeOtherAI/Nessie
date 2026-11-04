import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { encodeKeysetCursor } from '@nessie/schemas'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'

import { listThreadActivity } from '../src/services/thread-activity.js'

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
    const room = async (input: { teamId: string; projectId: string; visibility: 'public' | 'private'; members: string[] }) => {
      const label = `room-${randomUUID()}`
      const channel = await prisma.channel.create({ data: {
        organizationId, projectId: input.projectId, teamId: input.teamId, label, slug: label,
        type: 'standard', visibility: input.visibility,
        members: { create: input.members.map((userId) => ({ userId })) },
      } })
      const thread = await prisma.thread.create({ data: { channelId: channel.id } })
      return { channel, thread }
    }
    const general = await room({ teamId: team.id, projectId: project.id, visibility: 'public', members: [viewer, other] })
    const elsewhere = await room({ teamId: otherTeam.id, projectId: otherProject.id, visibility: 'public', members: [viewer, other] })
    const closed = await room({ teamId: team.id, projectId: project.id, visibility: 'private', members: [other] })

    const post = async (threadId: string, input: {
      minute: number; userId?: string | null; rootMessageId?: string; withheld?: boolean; role?: 'user' | 'assistant' | 'system'
    }) => prisma.message.create({ data: {
      threadId, rootMessageId: input.rootMessageId ?? null,
      userId: input.userId === undefined ? other : input.userId,
      role: input.role ?? 'user', content: `message at ${input.minute}`, createdAt: at(input.minute),
      ...(input.withheld ? { basisScopes: { create: { organizationId, scopeType: 'user', scopeId: other } } } : {}),
    } })
    const follow = (rootMessageId: string) =>
      prisma.messageThreadFollow.create({ data: { rootMessageId, userId: viewer } })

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
    const plain = []
    for (let index = 0; index < 5; index += 1) {
      const root = await post(general.thread.id, { minute: 3 + index })
      plain.push({ root, reply: await post(general.thread.id, { minute: 40 + index, rootMessageId: root.id }) })
    }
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
    const followed = [a, b, c, ...plain.map((row) => row.root), foreign, hidden, ownOnly, withheldRoot, deletedRoot]
    for (const root of followed) await follow(root.id)

    const personDisplays = { resolve: async () => [] } as unknown as LivePersonDisplayResolver
    const list = (input: { cursor?: string; limit?: number; unreadOnly?: boolean } = {}) => listThreadActivity(prisma, {
      organizationId, teamId: team.id, userId: viewer, personDisplays, ...input,
    })

    const expectedOrder = [...plain.map((row) => row.root.id).reverse(), b.id, c.id, a.id]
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
    assert.equal(rowA.replyCount, 2, 'the count is the readable set, own replies included, withheld and system excluded')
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
    const stillUnread = [a, b, ...plain.map((row) => row.root)]
    await prisma.messageConversationReadState.createMany({ data: stillUnread.map((root) => ({
      rootMessageId: root.id, userId: viewer, lastReadAt: at(59),
    })) })
    const caughtUp = await list({ unreadOnly: true })
    assert.deepEqual(caughtUp.data.items, [])
    assert.equal(caughtUp.data.unreadTotal, 0, 'an empty unread page still reports the total')

    // The selected team is the boundary: the other team's follow is its own inbox.
    const otherTeamView = await listThreadActivity(prisma, {
      organizationId, teamId: otherTeam.id, userId: viewer, personDisplays,
    })
    assert.deepEqual(otherTeamView.data.items.map((item) => item.rootMessageId), [foreign.id])
  } finally {
    await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
    await prisma.user.deleteMany({ where: { id: { in: [viewer, other] } } })
    await prisma.$disconnect()
  }
})
