import type { SupervisedConversation } from '@nessie/schemas'

import type { AgentRecord, ThreadMessageRecord } from '../../lib/api-client'
import type { FamilyChat } from '../chat/chat-list'
import { messageLine } from '../chat/last-line'
import type { FamilyRecruitKey } from '../helpers/helper-copy'
import type { ListItem } from '../lists/list-model'
import { presentationOf, type FamilyPresentation } from '../../navigation/family-sections'

/**
 * What family Home shows, and in which order, decided without a browser
 * (docs/plans/2026-11-17-family-teams/mockups/a-home.html). Every card reads
 * a section's own data; this file only chooses and orders.
 */

export type HomeViewer = { parent: boolean; supervised: boolean; presentation?: FamilyPresentation }

export type HomeCard =
  | 'ask' | 'forYou' | 'childHelpers' | 'jobs' | 'today' | 'helperReplies' | 'shopping' | 'toDo' | 'children'
  | 'addShopping'

/**
 * Above the columns: what is asked first (Ask and For you; a child's
 * helpers). Then a wide screen's two columns; on a phone they stack, the left
 * column first.
 */
export type HomeLayout = { top: HomeCard[]; left: HomeCard[]; right: HomeCard[] }

/**
 * Home answers what needs the person, then what is happening today
 * (docs/plans/2026-12-22-family-redesign/people.md → Home). A grown-up: Ask,
 * For you, the day and the children, then the lists and what helpers said.
 * A child: their helpers, their jobs and their day, with For you kept short
 * and one field to add to Shopping. A young child: helpers, jobs and the day,
 * and nothing else.
 */
export const homeLayout = (viewer: HomeViewer): HomeLayout => {
  switch (presentationOf(viewer)) {
    case 'young': return { top: ['childHelpers'], left: ['jobs'], right: ['today'] }
    case 'child': return { top: ['childHelpers'], left: ['jobs', 'today'], right: ['forYou', 'addShopping'] }
    case 'grown-up': return {
      top: ['ask', 'forYou'],
      left: viewer.parent ? ['today', 'children'] : ['today'],
      right: ['shopping', 'toDo', 'helperReplies'],
    }
  }
}

/** How many rows a Home card shows: fewer, and larger, the younger the reader. */
export const homeRowLimit = (presentation: FamilyPresentation): number =>
  presentation === 'young' ? 3 : presentation === 'child' ? 4 : LIST_PREVIEW_LIMIT

export type PartOfDay = 'morning' | 'afternoon' | 'evening'

/** Morning until noon, afternoon until six, evening after, and the small hours count as evening. */
export const partOfDay = (now: Date): PartOfDay => {
  const hour = now.getHours()
  if (hour >= 5 && hour < 12) return 'morning'
  if (hour >= 12 && hour < 18) return 'afternoon'
  return 'evening'
}

/** The first word of a person's name, or null when they have none. */
export const firstNameOf = (displayName: string | null | undefined): string | null =>
  displayName?.trim().split(/\s+/)[0] || null

// ── From your helpers ──

export const HELPER_REPLY_DAYS = 7
export const HELPER_REPLY_LIMIT = 3
const DAY_MS = 24 * 60 * 60 * 1000

export type HelperReply = {
  channelId: string
  agentId: string
  messageId: string
  text: string
  at: string
}

/**
 * The newest thing one of the given helpers said in a chat, within the last
 * seven days: a top-level message of theirs that is neither deleted nor
 * withheld, as one line of plain text. A reply with only a file has no line
 * and is passed over, as is anything older.
 */
export const newestHelperReply = (input: {
  channelId: string
  helperIds: ReadonlySet<string>
  messages: readonly ThreadMessageRecord[]
  now: Date
}): HelperReply | null => {
  const since = input.now.getTime() - HELPER_REPLY_DAYS * DAY_MS
  for (const message of [...input.messages].reverse()) {
    if (Date.parse(message.createdAt) < since) return null
    if (message.role === 'system' || message.rootMessageId || !message.agentId) continue
    if (!input.helperIds.has(message.agentId) || message.deletedAt || message.restricted) continue
    const text = messageLine(message)
    if (!text) continue
    return { agentId: message.agentId, at: message.createdAt, channelId: input.channelId, messageId: message.id, text }
  }
  return null
}

/** One reply per chat, newest first, at most three. */
export const helperRepliesToShow = (replies: readonly (HelperReply | null)[]): HelperReply[] =>
  replies
    .flatMap((reply) => (reply ? [reply] : []))
    .sort((left, right) => Date.parse(right.at) - Date.parse(left.at))
    .slice(0, HELPER_REPLY_LIMIT)

/** Chats worth reading for a reply: anything that moved in the last seven days, newest first. */
export const recentEnough = (lastActivityAt: string, now: Date): boolean =>
  Date.parse(lastActivityAt) >= now.getTime() - HELPER_REPLY_DAYS * DAY_MS

// ── A child's helpers ──

export type HomeHelper = { agent: AgentRecord; recruitKey: FamilyRecruitKey | null }
export type HelperDoor = { helper: HomeHelper; channelId: string | null }

/**
 * The helpers a child can open from Home, in the order the server lists them:
 * each with the one-to-one chat they already have with it, or none when the
 * server would start one for them (`memberConversations` or `dmAddressable`,
 * the rule `POST /api/v1/messaging/channels/conversations` applies). A helper they could
 * neither open nor start is left out rather than offered as a button that fails.
 */
export const childHelperDoors = (helpers: readonly HomeHelper[], chats: readonly FamilyChat[]): HelperDoor[] =>
  helpers.flatMap((helper): HelperDoor[] => {
    const own = chats.find((chat) => chat.kind === 'helper' && !chat.personalAssistant
      && chat.helpers.length === 1 && chat.helpers[0]!.id === helper.agent.id)
    if (own) return [{ channelId: own.channel.id, helper }]
    return helper.agent.memberConversations === true || helper.agent.dmAddressable === true
      ? [{ channelId: null, helper }] : []
  })

// ── Lists ──

export const LIST_PREVIEW_LIMIT = 5

const startOfDay = (date: Date): number => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()

/**
 * What a Home list card draws: the list's open items, and the ones ticked off
 * here since Home opened, each kept where it stood so a tick does not make the
 * list jump. In the list's own order: its position, else oldest first.
 */
export const itemsInPlace = (
  open: readonly ListItem[],
  ticked: readonly ListItem[],
  tickedHere: ReadonlySet<string>,
): ListItem[] => {
  const placed = (item: ListItem): number => item.task.position ?? Number.MAX_SAFE_INTEGER
  return [...open, ...ticked.filter((item) => tickedHere.has(item.task.id))]
    .sort((left, right) => placed(left) - placed(right)
      || Date.parse(left.task.createdAt) - Date.parse(right.task.createdAt))
}

/** Overdue first, then today's, then the rest; inside each, the list's own order. */
const urgency = (item: ListItem, now: Date): number => {
  const due = item.task.dueDate ? new Date(item.task.dueDate) : null
  if (!due || Number.isNaN(due.getTime())) return 2
  const day = startOfDay(due)
  const today = startOfDay(now)
  if (day < today) return 0
  const timed = due.getHours() !== 0 || due.getMinutes() !== 0
  if (day === today) return timed && due.getTime() < now.getTime() ? 0 : 1
  return 2
}

/**
 * To do on Home: up to five items given to this person or to nobody, overdue
 * and today's first. `items` is already in the list's own order, which the
 * sort keeps inside each group.
 */
export const toDoPicks = (items: readonly ListItem[], meUserId: string, now: Date): ListItem[] =>
  items
    .filter((item) => !item.task.assigneeUserId || item.task.assigneeUserId === meUserId)
    .map((item, index) => ({ index, item, rank: urgency(item, now) }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .slice(0, LIST_PREVIEW_LIMIT)
    .map(({ item }) => item)

// ── Your jobs ──

export type Jobs = { done: number; total: number }

/**
 * A person's jobs for today, from the To do list: what is given to them and
 * still open, and what of theirs was ticked today. "2 of 5" counts the second
 * against both; yesterday's ticks are forgotten.
 */
export const jobsOf = (
  open: readonly ListItem[],
  ticked: readonly ListItem[],
  userId: string,
  now: Date,
): Jobs => {
  const today = startOfDay(now)
  const mine = (item: ListItem) => item.task.assigneeUserId === userId
  const done = ticked.filter((item) => mine(item) && Date.parse(item.task.updatedAt) >= today).length
  return { done, total: done + open.filter(mine).length }
}

/**
 * The rows "Your jobs" draws: the person's open jobs, overdue and today's
 * first, with the ones ticked here kept where they stood, at most `limit`.
 */
export const jobRows = (
  open: readonly ListItem[],
  ticked: readonly ListItem[],
  tickedHere: ReadonlySet<string>,
  userId: string,
  now: Date,
  limit: number,
): ListItem[] =>
  itemsInPlace(open, ticked, tickedHere)
    .filter((item) => item.task.assigneeUserId === userId)
    .map((item, index) => ({ index, item, rank: urgency(item, now) }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .slice(0, limit)
    .map(({ item }) => item)

// ── Children ──

export type ChildChatLine = { today: number; lastWith: SupervisedConversation['agents'] } | null

/**
 * One line about a child's chats with helpers, from what a parent may already
 * read: how many moved today, and who the newest was with. Null when the child
 * has no chats yet.
 */
export const childChatLine = (conversations: readonly SupervisedConversation[], now: Date): ChildChatLine => {
  if (conversations.length === 0) return null
  const today = startOfDay(now)
  const newest = [...conversations]
    .sort((left, right) => Date.parse(right.lastMessageAt) - Date.parse(left.lastMessageAt))[0]!
  return {
    today: conversations.filter((conversation) => Date.parse(conversation.lastMessageAt) >= today).length,
    lastWith: newest.agents,
  }
}
