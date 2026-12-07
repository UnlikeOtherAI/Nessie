/**
 * Gmail folders and thread organisation. Gmail has labels, not folders: a
 * folder is a label, and archiving or moving is adding and removing labels.
 */
import type { ConnectedMailFolder, ConnectedMailFolderRole, ConnectedMailOrganiseAction } from '@nessie/schemas'

import { GmailApiError } from '../errors.js'
import { GMAIL_API_BASE, requestJson, type FetchLike } from '../http.js'
import { gmailFolderLabelId } from './mail-search-query.js'
import { listGmailLabels, modifyGmailThread, trashGmailThread, type GmailLabelRef } from './read.js'

const SYSTEM_FOLDERS: Record<string, { role: ConnectedMailFolderRole; name: string }> = {
  INBOX: { role: 'inbox', name: 'Inbox' },
  STARRED: { role: 'flagged', name: 'Starred' },
  DRAFT: { role: 'drafts', name: 'Drafts' },
  SENT: { role: 'sent', name: 'Sent' },
  SPAM: { role: 'junk', name: 'Spam' },
  TRASH: { role: 'trash', name: 'Trash' },
}

const ROLE_ORDER: ConnectedMailFolderRole[] = [
  'inbox', 'flagged', 'drafts', 'sent', 'archive', 'junk', 'trash', 'custom',
]

const MAX_FOLDERS = 100
const CONCURRENCY = 4

const settleBounded = async <T, R>(
  values: readonly T[], work: (value: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> => {
  const results: PromiseSettledResult<R>[] = []
  let next = 0
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, values.length) }, async () => {
    while (next < values.length) {
      const index = next++
      results[index] = (await Promise.allSettled([work(values[index]!)]))[0]!
    }
  }))
  return results
}

const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined

/** `labels.list` carries no counts; only `labels.get` does. */
const folderCounts = async (fetchImpl: FetchLike, accessToken: string, labelId: string) => {
  try {
    const { body } = await requestJson(
      fetchImpl, 'labels.get', `${GMAIL_API_BASE}/labels/${encodeURIComponent(labelId)}`,
      { headers: { authorization: `Bearer ${accessToken}` } },
    )
    const label = body as Record<string, unknown>
    const total = count(label['threadsTotal']) ?? count(label['messagesTotal'])
    return {
      unreadCount: count(label['threadsUnread']) ?? count(label['messagesUnread']) ?? 0,
      ...(total === undefined ? {} : { totalCount: total }),
    }
  } catch (error) {
    // Deleted between the list and this read.
    if (error instanceof GmailApiError && error.status === 404) return { unreadCount: 0 }
    throw error
  }
}

export const listGmailFolders = async (
  fetchImpl: FetchLike,
  accessToken: string,
): Promise<ConnectedMailFolder[]> => {
  const labels = (await listGmailLabels(fetchImpl, accessToken))
    .filter((label: GmailLabelRef) => label.type !== 'system' || label.id in SYSTEM_FOLDERS)
    .map((label) => ({
      id: label.id,
      name: (SYSTEM_FOLDERS[label.id]?.name ?? label.name).slice(0, 500) || label.id,
      role: SYSTEM_FOLDERS[label.id]?.role ?? 'custom' as const,
    }))
    .sort((left, right) => ROLE_ORDER.indexOf(left.role) - ROLE_ORDER.indexOf(right.role)
      || left.name.localeCompare(right.name))
    .slice(0, MAX_FOLDERS)
  const counted = await settleBounded(labels, (label) => folderCounts(fetchImpl, accessToken, label.id))
  const folders: ConnectedMailFolder[] = labels.map((label, index) => {
    const result = counted[index]!
    if (result.status === 'rejected') throw result.reason
    return { ...label, ...result.value, selectable: true }
  })
  folders.push({ id: 'archive', name: 'Archive', role: 'archive', unreadCount: 0, selectable: true })
  return folders.sort((left, right) => ROLE_ORDER.indexOf(left.role) - ROLE_ORDER.indexOf(right.role))
}

export type GmailOrganiseInput = {
  threadIds: string[]
  action: ConnectedMailOrganiseAction
  /** The folder the threads are being viewed in; a move takes them out of it. */
  folder?: string
  targetFolder?: string
  addLabelIds?: string[]
  removeLabelIds?: string[]
}

export type GmailOrganiseResult = {
  updatedCount: number
  threadIds: string[]
  failedThreadIds: string[]
}

export class GmailOrganiseError extends Error {
  constructor(reason: string) {
    super(`[comms-google] cannot organise mail: ${reason}`)
    this.name = 'GmailOrganiseError'
  }
}

type Step = { kind: 'trash' } | { kind: 'untrash' } | { kind: 'modify'; add: string[]; remove: string[] }

const modify = (add: string[], remove: string[]): Step => ({ kind: 'modify', add, remove })

/** Labels Gmail sets itself, and Trash, which has its own endpoint. */
const UNASSIGNABLE = new Set(['DRAFT', 'SENT', 'TRASH'])

const moveSteps = (folder: string | undefined, target: string): Step[] => {
  if (target === 'archive') {
    return [...(folder === 'trash' || folder === 'TRASH' ? [{ kind: 'untrash' } as const] : []),
      modify([], folder === 'spam' || folder === 'junk' || folder === 'SPAM' ? ['INBOX', 'SPAM'] : ['INBOX'])]
  }
  const label = gmailFolderLabelId(target)!
  if (label === 'TRASH') return [{ kind: 'trash' }]
  if (UNASSIGNABLE.has(label) || label === 'STARRED') {
    throw new GmailOrganiseError('mail cannot be moved to that folder')
  }
  const source = gmailFolderLabelId(folder)
  // Leaving a label means removing it; Drafts, Sent and Starred are not places mail moves out of.
  const leaving = source && !UNASSIGNABLE.has(source) && source !== 'STARRED' ? [source] : []
  return [
    ...(source === 'TRASH' ? [{ kind: 'untrash' } as const] : []),
    modify([label], [...new Set(['INBOX', ...leaving])].filter((id) => id !== label)),
  ]
}

const stepsFor = (input: GmailOrganiseInput): Step[] => {
  switch (input.action) {
    case 'mark_read': return [modify([], ['UNREAD'])]
    case 'mark_unread': return [modify(['UNREAD'], [])]
    case 'flag': return [modify(['STARRED'], [])]
    case 'unflag': return [modify([], ['STARRED'])]
    case 'archive': return [modify([], ['INBOX'])]
    case 'trash': return [{ kind: 'trash' }]
    case 'move': {
      if (!input.targetFolder) throw new GmailOrganiseError('move needs a destination')
      return moveSteps(input.folder, input.targetFolder)
    }
    case 'labels': {
      const add = input.addLabelIds ?? []
      const remove = input.removeLabelIds ?? []
      if (add.length + remove.length === 0) throw new GmailOrganiseError('no labels were named')
      if ([...add, ...remove].some((id) => UNASSIGNABLE.has(id))) {
        throw new GmailOrganiseError('that label cannot be changed')
      }
      return [modify(add, remove)]
    }
  }
}

const organiseThread = async (
  fetchImpl: FetchLike, accessToken: string, threadId: string, steps: Step[],
): Promise<void> => {
  for (const step of steps) {
    if (step.kind === 'trash') await trashGmailThread(fetchImpl, accessToken, threadId)
    else if (step.kind === 'untrash') {
      await requestJson(fetchImpl, 'threads.untrash',
        `${GMAIL_API_BASE}/threads/${encodeURIComponent(threadId)}/untrash`,
        { method: 'POST', headers: { authorization: `Bearer ${accessToken}` } })
    } else {
      await modifyGmailThread(fetchImpl, accessToken,
        { threadId, addLabelIds: step.add, removeLabelIds: step.remove })
    }
  }
}

/**
 * Gmail has no atomic batch across threads, so the result names what failed. A
 * refused credential, or a failure of every thread, is thrown instead.
 */
export const organiseGmailThreads = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: GmailOrganiseInput,
): Promise<GmailOrganiseResult> => {
  if (input.threadIds.length < 1 || input.threadIds.length > 100
    || new Set(input.threadIds).size !== input.threadIds.length) {
    throw new GmailOrganiseError('1–100 distinct threads are required')
  }
  const steps = stepsFor(input)
  const results = await settleBounded(input.threadIds,
    (threadId) => organiseThread(fetchImpl, accessToken, threadId, steps))
  const failures = results.flatMap((result) => result.status === 'rejected' ? [result.reason as unknown] : [])
  const refused = failures.find((error) =>
    error instanceof GmailApiError && (error.status === 401 || error.scopeMissing))
  if (refused) throw refused
  if (failures.length === input.threadIds.length) throw failures[0]
  const threadIds = input.threadIds.filter((_, index) => results[index]!.status === 'fulfilled')
  return {
    updatedCount: threadIds.length,
    threadIds,
    failedThreadIds: input.threadIds.filter((_, index) => results[index]!.status === 'rejected'),
  }
}
