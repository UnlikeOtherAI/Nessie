/**
 * Organise connected IMAP threads: flags, and moves between folders.
 *
 * Every thread id is authenticated and expanded to its live members before the
 * first write, and the folder's UIDVALIDITY must still be the one the ids were
 * issued under. A stale id changes nothing: after an epoch change its UID names
 * somebody else's message.
 */
import type { ConnectedMailOrganiseAction } from '@nessie/schemas'

import { ImapError, type ImapSession } from './imap.js'
import { DEFAULT_FOLDER, withImap, type MailboxClientOptions, type MailboxEndpoints } from './mailbox-client.js'
import { normalizedMailboxFoldersFromSession } from './mailbox-folders.js'
import {
  discoverThreadHeadersByRoot,
  fetchThreadHeaders,
  mailboxThreadRootOf,
  validateMailboxThreadMembers,
} from './mailbox-thread-headers.js'
import { mailboxThreadRootDigest, parseMailboxThreadToken } from './mailbox-thread-token.js'

export type MailboxOrganiseInput = {
  accountId: string
  folder?: string
  uidValidity?: number
  threadIds: string[]
  action: ConnectedMailOrganiseAction
  targetFolder?: string
}

export type MailboxOrganiseResult = {
  updatedCount: number
  threadIds: string[]
  messageCount: number
  targetFolder?: string
  /** Trash on a mailbox with no Trash folder: the messages were deleted. */
  deletedWithoutTrash?: boolean
}

export class MailboxOrganiseError extends ImapError {
  constructor(
    message: string,
    readonly code: 'INVALID' | 'STALE' | 'THREAD_NOT_FOUND' | 'FOLDER_MISSING' | 'UNSUPPORTED' | 'NOT_ADMITTED',
  ) {
    super(message, code === 'THREAD_NOT_FOUND' || code === 'FOLDER_MISSING' || code === 'STALE'
      ? 'not_found' : 'protocol')
    this.name = 'MailboxOrganiseError'
  }
}

/** Holds the caller's account/grant fence around the writes; it must call `mutate`. */
export type MailboxOrganiseAdmission = (mutate: () => Promise<void>) => Promise<void>

const MAX_THREADS = 100
const UIDS_PER_COMMAND = 200

const FLAG_CHANGES: Partial<Record<ConnectedMailOrganiseAction, string>> = {
  mark_read: '+FLAGS.SILENT (\\Seen)',
  mark_unread: '-FLAGS.SILENT (\\Seen)',
  flag: '+FLAGS.SILENT (\\Flagged)',
  unflag: '-FLAGS.SILENT (\\Flagged)',
}

const validate = (input: MailboxOrganiseInput): void => {
  const invalid = (message: string): never => { throw new MailboxOrganiseError(message, 'INVALID') }
  if (input.threadIds.length < 1 || input.threadIds.length > MAX_THREADS
    || new Set(input.threadIds).size !== input.threadIds.length) invalid('Organise needs 1–100 distinct threads.')
  if (input.action === 'labels') {
    throw new MailboxOrganiseError('This mailbox has folders, not labels.', 'UNSUPPORTED')
  }
  if (input.action === 'move' && !input.targetFolder?.trim()) invalid('Move needs a destination folder.')
  if (input.uidValidity !== undefined && (!Number.isSafeInteger(input.uidValidity) || input.uidValidity < 1)) {
    invalid('The mailbox UIDVALIDITY is invalid.')
  }
}

const stale = (): never => {
  throw new MailboxOrganiseError('The mailbox folder changed; refresh the list.', 'STALE')
}

/** `null`: a trash with nowhere to go. */
const destinationFor = async (session: ImapSession, input: MailboxOrganiseInput): Promise<string | null> => {
  const folders = await normalizedMailboxFoldersFromSession(session, { counts: false })
  if (input.action === 'trash') return folders.find((folder) => folder.role === 'trash')?.id ?? null
  const target = input.action === 'archive'
    ? folders.find((folder) => folder.role === 'archive')
    : folders.find((folder) => folder.id === input.targetFolder && folder.selectable)
  if (!target) {
    throw new MailboxOrganiseError(input.action === 'archive'
      ? 'This mailbox has no Archive folder.' : 'That destination folder does not exist.', 'FOLDER_MISSING')
  }
  return target.id
}

/** The live members of every thread, authenticated the same way the reader does it. */
const threadUids = async (
  session: ImapSession,
  input: MailboxOrganiseInput,
  selected: { uidNext: number | null; uidValidity: number | null },
  folder: string,
  secret: string,
): Promise<number[]> => {
  const missing = (): never => {
    throw new MailboxOrganiseError('One of those conversations is no longer there.', 'THREAD_NOT_FOUND')
  }
  const tokens = input.threadIds.map((threadId) =>
    parseMailboxThreadToken(threadId, { accountId: input.accountId, folder, secret }) ?? missing())
  if (tokens.some((token) => token.uidValidity !== selected.uidValidity)) stale()
  if (selected.uidNext === null) throw new ImapError('The server did not provide a safe mailbox UID window.', 'protocol')
  const seeds = new Map((await fetchThreadHeaders(session, [...new Set(tokens.map((token) => token.seedUid))]))
    .map((header) => [header.uid, header]))
  const threads = tokens.map((token) => {
    const seed = seeds.get(token.seedUid) ?? missing()
    const root = mailboxThreadRootOf(seed)
    if (mailboxThreadRootDigest({ rootMessageId: root, uid: token.seedUid, uidValidity: selected.uidValidity })
      !== token.rootDigest) missing()
    return { token, seed, root }
  })
  const roots = [...new Set(threads.flatMap((thread) => thread.root ? [thread.root] : []))]
  const related = roots.length
    ? (await discoverThreadHeadersByRoot(session, roots, selected.uidNext)).byRoot
    : new Map<string, never[]>()
  return [...new Set(threads.flatMap(({ token, seed, root }) => {
    const headers = [...(root ? related.get(root) ?? [] : []).filter((header) => header.uid !== seed.uid), seed]
    return (validateMailboxThreadMembers(token, headers, secret) ?? missing()).map((member) => member.uid)
  }))]
}

const chunks = (uids: number[]): string[] => Array.from(
  { length: Math.ceil(uids.length / UIDS_PER_COMMAND) },
  (_, index) => uids.slice(index * UIDS_PER_COMMAND, (index + 1) * UIDS_PER_COMMAND).join(','),
)

/**
 * Delete exactly these messages. Without UIDPLUS a bare EXPUNGE would also
 * destroy anything else already marked deleted, so it runs only when nothing
 * else is; otherwise ours stay marked for the mail app to remove.
 */
const deleteUids = async (session: ImapSession, uids: number[], uidPlus: boolean): Promise<void> => {
  for (const set of chunks(uids)) await session.run([`UID STORE ${set} +FLAGS.SILENT (\\Deleted)`])
  if (uidPlus) {
    for (const set of chunks(uids)) await session.run([`UID EXPUNGE ${set}`])
    return
  }
  const ours = new Set(uids)
  if ((await session.searchUids(['DELETED'])).every((uid) => ours.has(uid))) await session.run(['EXPUNGE'])
}

export const organiseSelectedMailboxThreads = async (
  session: ImapSession,
  input: MailboxOrganiseInput,
  secret: string,
  beforeMutation: MailboxOrganiseAdmission = (mutate) => mutate(),
): Promise<MailboxOrganiseResult> => {
  validate(input)
  if (!secret) throw new ImapError('Mailbox thread tokens are not configured.', 'protocol')
  const folder = input.folder?.trim() || DEFAULT_FOLDER
  const selected = await session.selectFolder(folder)
  if (selected.uidValidity === null) {
    throw new ImapError('The mail server did not provide a safe mailbox UIDVALIDITY.', 'protocol')
  }
  if (input.uidValidity !== undefined && input.uidValidity !== selected.uidValidity) stale()
  const uids = await threadUids(session, input, selected, folder, secret)
  const flags = FLAG_CHANGES[input.action]
  const destination = flags ? null : await destinationFor(session, input)
  const capabilities = flags ? new Set<string>() : await session.capabilities()
  const uidPlus = capabilities.has('UIDPLUS')
  let admitted = false
  await beforeMutation(async () => {
    admitted = true
    if (flags) {
      for (const set of chunks(uids)) await session.run([`UID STORE ${set} ${flags}`])
    } else if (destination === null) {
      await deleteUids(session, uids, uidPlus)
    } else if (destination !== folder) {
      const move = capabilities.has('MOVE')
      for (const set of chunks(uids)) {
        await session.run([`UID ${move ? 'MOVE' : 'COPY'} ${set} `, { literal: destination }])
      }
      if (!move) await deleteUids(session, uids, uidPlus)
    }
  })
  if (!admitted) throw new MailboxOrganiseError('The mailbox change was not admitted.', 'NOT_ADMITTED')
  return {
    updatedCount: input.threadIds.length,
    threadIds: [...input.threadIds],
    messageCount: uids.length,
    ...(destination !== null ? { targetFolder: destination } : {}),
    ...(input.action === 'trash' && destination === null ? { deletedWithoutTrash: true } : {}),
  }
}

export const organiseMailboxThreads = async (
  endpoints: MailboxEndpoints,
  input: MailboxOrganiseInput,
  options: MailboxClientOptions,
  beforeMutation?: MailboxOrganiseAdmission,
): Promise<MailboxOrganiseResult> => {
  validate(input)
  if (options.externalReader) throw new MailboxOrganiseError('A read-only mailbox cannot be organised.', 'UNSUPPORTED')
  return withImap(endpoints, options, (session) =>
    organiseSelectedMailboxThreads(session, input, options.threadTokenSecret ?? '', beforeMutation))
}
