import {
  awaitT3LocalBridge, awaitT3SessionLists, refreshT3OrganizeList, t3OrganizeViewer,
} from '@nessie/executor-manage'
import { ticketKey, type AuthorizedActionContext, type T3SessionList, type T3SessionRow } from '@nessie/schemas'
import { t3SessionFailure, type T3SessionFailure, type T3SessionTarget } from './dev-t3-session-actions.js'
import type { T3SessionDeps } from './dev-t3-local-session.js'
import { readT3SessionAccess, t3SessionKey } from './dev-thread-organize.js'

/** Every T3 session on a person's computers in one answer, for a program that cannot keep a page open. */

export const T3_SESSION_STATES = ['needs_you', 'working', 'idle', 'snoozed', 'settled', 'archived'] as const
export type T3SessionState = (typeof T3_SESSION_STATES)[number]
const OPEN_STATES: readonly T3SessionState[] = ['needs_you', 'working', 'idle']

export const t3SessionState = (
  row: Pick<T3SessionRow, 'archived' | 'settled' | 'snoozed' | 'section' | 'status' | 'running'>,
): T3SessionState => {
  if (row.archived || row.section === 'archived') return 'archived'
  if (row.settled || row.section === 'settled') return 'settled'
  if (row.snoozed || row.section === 'snoozed') return 'snoozed'
  if (row.status && ['approval', 'input', 'action', 'request'].includes(row.status)) return 'needs_you'
  return row.running || row.section === 'working'
    || (row.status && ['preparing', 'working', 'waiting'].includes(row.status)) ? 'working' : 'idle'
}

const silence = (list: T3SessionList): string | null => {
  if (list.serviceOnly) return 'Nessie Computer runs there without a signed-in person, so it cannot see T3 Code.'
  // A computer that never sent a list is not enabled either, so what keeps it from sending one comes first.
  if (!list.available) return 'The computer is offline, paused or outside its session hours.'
  if (!list.enabled) return 'Showing T3 Code sessions is turned off for this computer.'
  return list.snapshot ? null
    : 'T3 Code on this computer did not answer in time. Check that it is open there, or call again.'
}

const lastActivity = (row: T3SessionRow) => row.activityAt ?? row.updatedAt

type Ticket = { taskId: string; key: string | null; title: string; status: string }
export type T3CatalogueSession = ReturnType<typeof present>

const present = (list: T3SessionList, row: T3SessionRow, ticket: Ticket | null) => ({
  source: 't3' as const,
  executorId: list.executorId,
  computer: list.label,
  environmentId: list.snapshot!.environmentId,
  threadId: row.id,
  title: row.title,
  project: row.projectTitle ?? null,
  provider: row.provider ?? null,
  model: row.model ?? null,
  state: t3SessionState(row),
  status: row.status ?? null,
  lastActivityAt: lastActivity(row),
  ...(row.branch ? { branch: row.branch } : {}),
  ...(row.group ? { group: row.group.name } : {}),
  ...(row.pinned ? { pinned: true } : {}),
  ...(row.snoozedUntil && t3SessionState(row) === 'snoozed' ? { snoozedUntil: row.snoozedUntil } : {}),
  ...(row.pullRequestCount
    ? { pullRequests: { count: row.pullRequestCount, state: row.pullRequestState ?? null } } : {}),
  ticket,
})

const encodeCursor = (session: T3CatalogueSession) =>
  Buffer.from(JSON.stringify([session.lastActivityAt, session.executorId, session.threadId])).toString('base64url')

const decodeCursor = (cursor: string): [string, string, string] | null => {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    return Array.isArray(value) && value.length === 3 && value.every(part => typeof part === 'string')
      ? value as [string, string, string] : null
  } catch { return null }
}

/** Latest first; the ids only settle two sessions that moved in the same instant. */
const order = (left: readonly string[], right: readonly string[]) =>
  right[0]!.localeCompare(left[0]!) || left[1]!.localeCompare(right[1]!) || left[2]!.localeCompare(right[2]!)
const position = (session: T3CatalogueSession) =>
  [session.lastActivityAt, session.executorId, session.threadId] as const

/** An id, the exact name, or part of a name. Two computers can carry the same name, so this may keep several. */
export function matchComputers<T extends { id: string; label: string }>(computers: readonly T[], wanted: string): T[] {
  const name = wanted.trim().toLowerCase()
  const byId = computers.filter(computer => computer.id === name)
  if (byId.length) return byId
  const exact = computers.filter(computer => computer.label.trim().toLowerCase() === name)
  return exact.length ? exact : computers.filter(computer => computer.label.toLowerCase().includes(name))
}

const readTickets = async (deps: T3SessionDeps, ticketIds: ReadonlyMap<string, string>) => {
  const ids = [...new Set(ticketIds.values())]
  if (!ids.length) return new Map<string, Ticket>()
  const tasks = await deps.prisma.task.findMany({ where: { id: { in: ids } }, select: {
    id: true, number: true, title: true, status: true,
    externalLink: { select: { externalKey: true } }, project: { select: { abbreviation: true } },
  } })
  return new Map(tasks.map(task => [task.id, {
    taskId: task.id,
    key: ticketKey(task.project?.abbreviation, task.number) ?? task.externalLink?.externalKey ?? null,
    title: task.title ?? '',
    status: task.status,
  }]))
}

export type T3CatalogueQuery = {
  computer?: string
  project?: string
  state?: T3SessionState | 'open' | 'all'
  query?: string
  limit?: number
  cursor?: string
}

const noAccess = () => t3SessionFailure(403, 'DEV_UNAVAILABLE', 'Dev is not available to this person in the selected team.')

export async function listT3Sessions(deps: T3SessionDeps, actor: AuthorizedActionContext, input: T3CatalogueQuery) {
  if (!await t3OrganizeViewer(deps.prisma, actor)) return noAccess()
  const after = input.cursor ? decodeCursor(input.cursor) : null
  if (input.cursor && !after) return t3SessionFailure(400, 'CURSOR_INVALID', 'Pass nextCursor exactly as it was returned.')
  const { admitted, lists: known, ticketIds } = await readT3SessionAccess(deps, actor,
    await awaitT3SessionLists(deps.prisma, deps.encryptionKeyRing, actor))
  // Access can end while the computers answer.
  if (!admitted) return noAccess()
  const lists = input.computer
    ? matchComputers(known.map(list => ({ id: list.executorId, label: list.label, list })), input.computer)
      .map(entry => entry.list)
    : known
  if (input.computer && !lists.length) {
    return t3SessionFailure(404, 'COMPUTER_NOT_FOUND', known.length
      ? `No computer matches. Computers with T3 Code sessions: ${known.map(list => list.label).join(', ')}.`
      : 'This person has no computer of their own connected in the selected team.')
  }
  const tickets = await readTickets(deps, ticketIds)
  const sessions = lists.flatMap(list => list.snapshot?.rows.map(row => present(list, row,
    tickets.get(ticketIds.get(t3SessionKey(list.executorId, row.id)) ?? '') ?? null)) ?? [])
  const wantedStates = input.state === 'all' ? T3_SESSION_STATES
    : !input.state || input.state === 'open' ? OPEN_STATES : [input.state]
  const project = input.project?.trim().toLowerCase()
  const words = input.query?.trim().toLowerCase().split(/\s+/u).filter(Boolean) ?? []
  const matching = sessions.filter(session => {
    if (!wantedStates.includes(session.state)) return false
    if (project && !session.project?.toLowerCase().includes(project)) return false
    if (!words.length) return true
    const text = [session.title, session.project, session.branch, session.group, session.provider, session.model,
      session.ticket?.key, session.ticket?.title, session.threadId].filter(Boolean).join('\n').toLowerCase()
    return words.every(word => text.includes(word))
  }).sort((left, right) => order(position(left), position(right)))
  const rest = after ? matching.filter(session => order(position(session), after) > 0) : matching
  const page = rest.slice(0, input.limit ?? 25)
  return { ok: true as const, data: {
    computers: lists.map(list => {
      const counts: Partial<Record<T3SessionState, number>> = {}
      for (const row of list.snapshot?.rows ?? []) {
        const state = t3SessionState(row)
        counts[state] = (counts[state] ?? 0) + 1
      }
      const reason = silence(list)
      return {
        executorId: list.executorId,
        name: list.label,
        environmentId: list.snapshot?.environmentId ?? null,
        answered: Boolean(list.snapshot),
        ...(reason ? { reason } : {}),
        sessions: counts,
        // The computer sends its latest thousand sessions and says when it holds more.
        ...(list.snapshot?.more ? { olderSessionsNotListed: true } : {}),
      }
    }),
    sessions: page,
    matching: matching.length,
    nextCursor: rest.length > page.length ? encodeCursor(page.at(-1)!) : null,
  } }
}

/**
 * Make sure a session can be read or steered now. Its computer sends the list, and accepts work for a session on
 * that list, only while somebody is looking; this call is that look.
 */
export async function reachT3Session(deps: T3SessionDeps, actor: AuthorizedActionContext,
  { executorId, threadId }: T3SessionTarget): Promise<T3SessionFailure | { ok: true; list: T3SessionList }> {
  if (!await t3OrganizeViewer(deps.prisma, actor)) return noAccess()
  let [list] = await awaitT3SessionLists(deps.prisma, deps.encryptionKeyRing, actor, executorId)
  if (!list) {
    return t3SessionFailure(404, 'COMPUTER_NOT_FOUND',
      'No computer of this person has that executorId in the selected team. Take it from nessie_t3_session_list.')
  }
  if (list.snapshot && !list.snapshot.rows.some(row => row.id === threadId)) {
    // A session started moments ago may not be on the list yet.
    list = await refreshT3OrganizeList(deps.prisma, deps.encryptionKeyRing, actor, list, threadId) ?? list
  }
  const reason = silence(list)
  if (reason) return t3SessionFailure(503, 'COMPUTER_NOT_ANSWERING', reason)
  if (!list.snapshot!.rows.some(row => row.id === threadId)) {
    return t3SessionFailure(404, 'SESSION_NOT_FOUND',
      'That session is not on this computer. Take executorId and threadId from the same nessie_t3_session_list row.')
  }
  await awaitT3LocalBridge(deps.prisma, actor, executorId)
  return { ok: true, list }
}
