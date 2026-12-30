import { ImapError, type ImapPart, type ImapSession } from './imap.js'
import { normalizedMailboxFoldersFromSession } from './mailbox-folders.js'

/**
 * SMTP hands a message over and files nothing, so a sender's own mail app
 * appends the copy its person looks for in Sent. Nessie does the same, once.
 */

export type SentCopyOutcome =
  | 'filed'
  /** The provider, or an earlier attempt, had already put it there. */
  | 'already_there'
  /** This provider files what is sent through it; a second copy would be a duplicate. */
  | 'provider_files_it'

/** Exchange Online and Outlook.com keep a copy of everything their SMTP servers take. */
const MICROSOFT_HOSTS = ['office365.com', 'office.com', 'outlook.com', 'hotmail.com', 'live.com']

export const providerFilesSentMail = (imapHost: string, capabilities: ReadonlySet<string>): boolean => {
  // Gmail announces itself on whatever hostname it is reached by.
  if (capabilities.has('X-GM-EXT-1')) return true
  const host = imapHost.trim().toLowerCase()
  return MICROSOFT_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`))
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const two = (value: number): string => String(value).padStart(2, '0')

/** RFC 3501 `date-time`, so the copy sorts by when it was sent. */
const appendDate = (value: Date): string =>
  `"${two(value.getUTCDate())}-${MONTHS[value.getUTCMonth()]}-${value.getUTCFullYear()} `
  + `${two(value.getUTCHours())}:${two(value.getUTCMinutes())}:${two(value.getUTCSeconds())} +0000"`

type SentCopySession = Pick<ImapSession, 'capabilities' | 'run' | 'selectFolder' | 'searchMessageIdUids'>

/** The folder this mailbox calls Sent, or one made the way its other folders are named. */
const sentFolder = async (session: SentCopySession): Promise<string> => {
  const folders = await normalizedMailboxFoldersFromSession(session, { counts: false })
  const sent = folders.find((folder) => folder.role === 'sent' && folder.selectable)
  if (sent) return sent.id
  // A server that keeps every folder under INBOX refuses one made beside it.
  const nested = folders.map((folder) => /^INBOX([./\\])/i.exec(folder.id)?.[0]).find((prefix) => prefix)
  const beside = folders.some((folder) => folder.role !== 'inbox' && !/^INBOX[./\\]/i.test(folder.id))
  const name = nested && !beside ? `${nested}Sent` : 'Sent'
  await session.run(['CREATE ', { literal: name }])
  // Mail apps list what is subscribed. A server without subscriptions loses nothing.
  await session.run(['SUBSCRIBE ', { literal: name }]).catch((error: unknown) => {
    if (!(error instanceof ImapError)) throw error
  })
  return name
}

/** Search first, then append: a copy the provider or a lost attempt left is never doubled. */
export const fileSentCopy = async (
  session: SentCopySession,
  input: { imapHost: string; messageId: string; mime: string; sentAt: Date },
): Promise<SentCopyOutcome> => {
  if (providerFilesSentMail(input.imapHost, await session.capabilities())) return 'provider_files_it'
  const folder = await sentFolder(session)
  await session.selectFolder(folder)
  if ((await session.searchMessageIdUids(input.messageId)).length > 0) return 'already_there'
  const append: ImapPart[] = [
    'APPEND ', { literal: folder }, ` (\\Seen) ${appendDate(input.sentAt)} `,
    { literal: input.mime.replace(/\r?\n/g, '\r\n') },
  ]
  await session.run(append)
  return 'filed'
}
