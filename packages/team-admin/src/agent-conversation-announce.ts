import { Prisma } from '@prisma/client'

import type { PrismaLike } from './agent-conversation-access.js'
import { loadAgentDirectRoom } from './agent-direct-room.js'
import { triggerReportThreadId } from './agent-trigger-route.js'
import { publishConversationUpdated } from './conversation-title.js'
import { feedVisibleMessageSql } from './feed-visible-message.js'

/**
 * Open screens learn that an agent DM's list of conversations changed
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors,
 * "Realtime"). A conversation is listed once something visible is said in
 * it, and named by what reports into it, so two server facts change a list
 * that no `message.new` alone tells the admin: a conversation automation
 * writes in gets its first visible message, and a trigger that reports into
 * an agent DM is created, edited, paused, resumed, retargeted, retired or
 * deleted. Each is announced once, after
 * its commit, as the content-free `conversation.updated` on the room's scope;
 * the admin refetches that agent's lists, its trigger reads and the
 * conversation's sources. Best effort: a dropped event costs a refresh, so
 * nothing here throws. An ordinary chat turn never calls these.
 */

type Realtime = Parameters<typeof publishConversationUpdated>[0]

/** Where a conversation sits: its agent DM, as `conversation.updated` names it. */
export type ConversationPlace = { agentId: string; channelId: string; threadId: string }

const warn = (what: string) => (error: unknown) => {
  console.warn(`[conversations] ${what} was not announced`, error)
}

/** The conversation's place when it is in an agent DM, else null. */
const placeOfThread = async (db: PrismaLike, threadId: string): Promise<ConversationPlace | null> => {
  const thread = await db.thread.findUnique({ where: { id: threadId }, select: { channelId: true } })
  const room = thread ? await loadAgentDirectRoom(db, thread.channelId) : null
  return room ? { agentId: room.agentId, channelId: room.channelId, threadId } : null
}

/**
 * Announce an agent-DM conversation whose first visible message was written
 * at or after `since` (the start of the work that wrote it: an automation
 * run, a ticket card). A conversation already spoken in before was listed
 * then, and is not announced again. Whether something still reports into it
 * is not asked: a source moved or retired while its run was writing leaves a
 * conversation that is listed all the same. The function a writer of such a
 * message calls once, after its commit.
 */
export const announceFirstVisibleMessage = async (
  db: PrismaLike,
  realtime: Realtime,
  input: { threadId: string; since: Date },
): Promise<void> => {
  try {
    const [first] = await db.$queryRaw<Array<{ createdAt: Date }>>(Prisma.sql`
      SELECT m.created_at AS "createdAt" FROM messages m
      WHERE m.thread_id = ${input.threadId}::uuid AND ${feedVisibleMessageSql('m')}
      ORDER BY m.created_at ASC LIMIT 1`)
    if (!first || first.createdAt < input.since) return
    const place = await placeOfThread(db, input.threadId)
    if (place) await publishConversationUpdated(realtime, place)
  } catch (error) {
    warn('a first visible message')(error)
  }
}

/**
 * The agent-DM conversation a trigger reports into (`triggerReportThreadId`),
 * or null when it has none, is gone, or reports elsewhere. A writer reads it
 * before a change that may move or remove the trigger, and after one that
 * may place it, and announces both (`announceConversationPlaces`).
 */
export const triggerConversationPlace = async (
  db: PrismaLike,
  triggerId: string,
): Promise<ConversationPlace | null> => {
  try {
    const trigger = await db.agentTrigger.findUnique({ where: { id: triggerId },
      select: { reportThreadId: true, targetThreadId: true } })
    const threadId = trigger ? triggerReportThreadId(trigger) : null
    return threadId ? await placeOfThread(db, threadId) : null
  } catch (error) {
    warn('a trigger\'s conversation')(error)
    return null
  }
}

/** Announce each distinct place once; nulls (no agent DM) are skipped. */
export const announceConversationPlaces = async (
  realtime: Realtime,
  places: ReadonlyArray<ConversationPlace | null>,
): Promise<void> => {
  const seen = new Set<string>()
  for (const place of places) {
    if (!place || seen.has(place.threadId)) continue
    seen.add(place.threadId)
    await publishConversationUpdated(realtime, place).catch(warn('a trigger\'s conversation'))
  }
}
