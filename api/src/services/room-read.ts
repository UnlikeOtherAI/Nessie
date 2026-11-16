import type { PrismaClient } from '@prisma/client'
import {
  loadRootsWithUnreadReplies, loadUnreadCountsByThread, type LivePersonDisplayResolver,
} from '@nessie/team-admin'

import {
  findThreadForUser,
  listReadableChannelThreadIds,
  markThreadRead,
  type ThreadReader,
} from './message-read-state.js'
import { listThreadActivity } from './thread-activity.js'

/**
 * Read acknowledgements wider than one conversation: a whole room, or
 * everything the Threads inbox lists as unread.
 *
 * Neither writes a cursor of its own. Each is the person's own
 * acknowledgements, made one exact conversation at a time through
 * `markThreadRead` with the request's authority, so a root or a reply the
 * reader may not read is refused here exactly as it is when that reply panel
 * is opened, and its badge stays. Work per call is bounded; the answer says
 * whether anything was left for another call.
 */

/** Threads of one room whose roots one call acknowledges. */
export const ROOM_READ_THREAD_LIMIT = 50
/** Reply threads one call acknowledges, in a room or across Threads. */
export const WIDE_READ_CONVERSATION_LIMIT = 100

export type WideReadResult = {
  /** False when the call stopped at its bound with more left unread. */
  complete: boolean
  /** The threads acknowledged, for the reader's other sessions to refresh. */
  threadIds: string[]
}

/**
 * Everything in one room that this person may read: the main chat and every
 * conversation in it, their roots and their reply threads. Null when the room
 * is not theirs to open in the selected team.
 */
export const markRoomRead = async (
  prisma: PrismaClient,
  channelId: string,
  reader: ThreadReader,
): Promise<WideReadResult | null> => {
  const readable = await listReadableChannelThreadIds(prisma, channelId, reader)
  if (!readable) return null
  const unread = await loadUnreadCountsByThread(prisma, readable, reader.userId)
  const waiting = readable.filter((threadId) => (unread.get(threadId) ?? 0) > 0)
  const threads = waiting.slice(0, ROOM_READ_THREAD_LIMIT)
  for (const threadId of threads) {
    await markThreadRead(prisma, { ...reader, threadId })
  }
  const roots = await loadRootsWithUnreadReplies(
    prisma, threads, reader.userId, WIDE_READ_CONVERSATION_LIMIT + 1,
  )
  for (const root of roots.slice(0, WIDE_READ_CONVERSATION_LIMIT)) {
    // A refusal leaves that reply thread unread: the reader may not read it.
    await markThreadRead(prisma, { ...reader, threadId: root.threadId, rootMessageId: root.rootMessageId })
  }
  return {
    complete: waiting.length <= ROOM_READ_THREAD_LIMIT && roots.length <= WIDE_READ_CONVERSATION_LIMIT,
    threadIds: threads,
  }
}

/**
 * Every reply thread the Threads inbox lists as unread for this person. The
 * inbox's own fail-closed read model chooses them, so what is acknowledged is
 * what the inbox would show; each container thread is asked again with
 * `findThreadForUser`, as the single-conversation route asks it.
 */
export const markFollowedThreadsRead = async (
  prisma: PrismaClient,
  reader: ThreadReader,
  /** The inbox names each card's authors; the read model needs its reader. */
  personDisplays: LivePersonDisplayResolver | undefined,
): Promise<WideReadResult> => {
  const page = await listThreadActivity(prisma, {
    ...reader,
    personDisplays,
    limit: WIDE_READ_CONVERSATION_LIMIT,
    unreadOnly: true,
  })
  const openable = new Map<string, Promise<boolean>>()
  const threadIds = new Set<string>()
  for (const item of page.data.items) {
    const allowed = openable.get(item.threadId) ?? findThreadForUser(
      prisma, item.threadId, reader.userId, reader.organizationId, reader.teamId,
      reader.uoaIdentity, undefined, reader.sourceActor,
    ).then(Boolean)
    openable.set(item.threadId, allowed)
    if (!(await allowed)) continue
    const marked = await markThreadRead(prisma, {
      ...reader, rootMessageId: item.rootMessageId, threadId: item.threadId,
    })
    if (marked) threadIds.add(item.threadId)
  }
  return { complete: !page.meta.hasMore, threadIds: [...threadIds] }
}
