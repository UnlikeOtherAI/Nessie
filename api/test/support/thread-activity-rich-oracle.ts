import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { resolveDisclosureViewer, REPLY_PARTICIPANT_LIMIT } from '@nessie/runtime'
import { evaluateMessageReadAccess } from '../../src/services/message-read-access.js'
import type { listThreadActivity, ThreadActivityInput } from '../../src/services/thread-activity.js'

/** Exhaustive JavaScript reference for the new fields; no aggregate SQL is reused. */
export const assertRichActivity = async (
  prisma: PrismaClient, input: ThreadActivityInput, result: Awaited<ReturnType<typeof listThreadActivity>>,
) => {
  const roots = result.data.items.map((item) => item.rootMessageId)
  const messages = await prisma.message.findMany({ where: { rootMessageId: { in: roots } },
    include: { basisScopes: true, disclosureSources: true, thread: { include: { readStates: {
      where: { userId: input.userId },
    } } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const states = await prisma.messageConversationReadState.findMany({ where: {
    userId: input.userId, rootMessageId: { in: roots },
  } })
  const viewer = await resolveDisclosureViewer(prisma, input.organizationId, input.userId, {
    teamId: input.teamId, requiredScopes: messages.flatMap((message) => message.basisScopes),
  })
  for (const item of result.data.items) {
    const readable: typeof messages = []
    for (const message of messages.filter((row) => row.rootMessageId === item.rootMessageId)) {
      if (!message.deletedAt && message.role !== 'system' && (await evaluateMessageReadAccess(prisma, {
        channelId: message.thread.channelId, organizationId: input.organizationId, message, viewer,
      })).readable) readable.push(message)
    }
    const state = states.find((row) => row.rootMessageId === item.rootMessageId)
    const watermark = state?.lastReadAt ?? readable[0]?.thread.readStates[0]?.lastReadAt
    const unread = readable.filter((message) => message.userId !== input.userId && (!watermark
      || message.createdAt > watermark || (state && message.createdAt.getTime() === watermark.getTime()
        && (state.lastReadMessageId === item.rootMessageId || message.id > (state.lastReadMessageId ?? '')))))
    const preview = readable.slice(-3)
    const latest = readable.filter((message) => message.userId !== input.userId).at(-1)!
    assert.equal(item.root.unreadReplyCount, unread.length)
    assert.equal(item.unread, unread.length > 0)
    assert.equal(item.root.replyCount, readable.length)
    assert.equal(item.root.lastReplyAt, readable.at(-1)?.createdAt.toISOString())
    const participants = [...new Map(readable.filter((message) => message.userId ?? message.agentId)
      .map((message) => [message.userId ?? message.agentId!, message.createdAt.getTime()])).keys()]
    // SQL orders people by their first contribution, then their stable id.
    participants.sort((left, right) => {
      const first = (id: string) => readable.find((message) =>
        (message.userId ?? message.agentId) === id)!.createdAt.getTime()
      return first(left) - first(right) || left.localeCompare(right)
    })
    assert.deepEqual(item.root.replyParticipantIds, participants.slice(0, REPLY_PARTICIPANT_LIMIT))
    const body = (message: { id: string; content: string; createdAt: Date | string }) => ({
      id: message.id, content: message.content,
      createdAt: message.createdAt instanceof Date ? message.createdAt.toISOString() : message.createdAt,
    })
    assert.deepEqual(item.recentReplies.map(body), preview.map(body))
    assert.deepEqual(body(item.latestReply), body(latest))
  }
}
