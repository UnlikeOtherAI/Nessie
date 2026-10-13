import { ImapError, type ImapSession } from './imap.js'
import { DEFAULT_FOLDER, withImap, type MailboxClientOptions, type MailboxEndpoints } from './mailbox-client.js'

export type MailboxMarkReadInput = { folder?: string; uidValidity: number; uids: number[] }

export const validateMailboxMarkReadInput = (input: MailboxMarkReadInput): void => {
  const validUid = (value: number) => Number.isSafeInteger(value) && value > 0 && value <= 0xffffffff
  if (!validUid(input.uidValidity) || input.uids.length < 1 || input.uids.length > 50
    || input.uids.some((uid) => !validUid(uid)) || new Set(input.uids).size !== input.uids.length) {
    throw new ImapError('Mark read needs UIDVALIDITY and 1–50 distinct message UIDs.', 'protocol')
  }
  if (input.folder !== undefined && (input.folder.length > 200 || !input.folder.trim())) {
    throw new ImapError('The mailbox folder is invalid.', 'protocol')
  }
}

/** The admission callback holds the account/grant fence throughout the single STORE. */
export const markSelectedMailboxMessagesRead = async (
  session: ImapSession,
  input: MailboxMarkReadInput,
  admit: (store: () => Promise<void>) => Promise<void>,
): Promise<number> => {
  validateMailboxMarkReadInput(input)
  const selected = await session.selectFolder(input.folder?.trim() || DEFAULT_FOLDER)
  if (selected.uidValidity !== input.uidValidity) {
    throw new ImapError('The mailbox UIDVALIDITY changed. Read the current message references again.', 'protocol')
  }
  const uids = input.uids.join(',')
  const found = new Set(await session.searchUids([`UID ${uids}`]))
  if (found.size !== input.uids.length || input.uids.some((uid) => !found.has(uid))) {
    throw new ImapError('One of those message UIDs no longer exists. Nothing was marked read.', 'not_found')
  }
  await admit(async () => { await session.run([`UID STORE ${uids} +FLAGS.SILENT (\\Seen)`]) })
  return input.uids.length
}

export const markMailboxMessagesRead = async (
  endpoints: MailboxEndpoints,
  input: MailboxMarkReadInput,
  options: MailboxClientOptions,
  admit: (store: () => Promise<void>) => Promise<void>,
): Promise<number> => {
  validateMailboxMarkReadInput(input)
  return withImap(endpoints, options, (session) => markSelectedMailboxMessagesRead(session, input, admit))
}
