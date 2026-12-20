import type { PrismaClient } from '@prisma/client'
import {
  listGmailMailThreads,
  readGmailMailThread,
  GmailApiError,
} from '@nessie/comms-google'
import {
  ImapError,
  listMailboxMailThreads,
  readMailboxMailConversation,
} from '@nessie/agent-mail'
import { listMicrosoftThreads, readMicrosoftConversation } from '@nessie/comms-microsoft'
import {
  ConnectedMailConversationSchema,
  ConnectedMailPageSchema,
  ConnectedMailThreadSummarySchema,
  type ConnectedMailConversation,
  type ConnectedMailSource,
  type ConnectedMailThreadFilter,
  type ConnectedMailThreadSummary,
} from '@nessie/schemas'

import { markCommsConnectionNeedsReauthorization } from './comms-credential-coordinator.js'
import {
  commonFailure,
  ConnectedMailError,
  externalReadFor,
  gmailCredential,
  gmailFetch,
  mailboxForActor,
  microsoftClient,
  microsoftCredential,
  microsoftFailure,
  parseMailSearchDay,
  type Actor,
  type ConnectedMailDeps,
} from './connected-mail-core.js'
import {
  MailboxCredentialMissingError,
  mailboxDialOptions,
  mailboxEndpointsFor,
} from './mailbox-connection-endpoints.js'
import { markMailboxNeedsReauthorization } from './mailbox-connection-access.js'
import { mailboxConnectionTestFailure } from './mailbox-connections.js'
import { isPrivateMailboxOwnershipCurrent } from './private-mailbox-transfer.js'

export {
  ConnectedMailError,
  gmailCredential,
  gmailFetch,
  mailboxForActor,
  microsoftClient,
  microsoftCredential,
  parseMailSearchDay,
  type Actor,
  type ConnectedMailDeps,
  type ConnectedMailErrorCode,
} from './connected-mail-core.js'
export { listConnectedMailAccounts } from './connected-mail-accounts.js'

const validatedPage = (page: {
  estimate?: number
  items: ConnectedMailThreadSummary[]
  nextCursor?: string
}): { estimate?: number; items: ConnectedMailThreadSummary[]; nextCursor?: string } =>
  ConnectedMailPageSchema(ConnectedMailThreadSummarySchema).parse(page)

const mapConversation = (conversation: {
  id: string
  messages: ConnectedMailConversation['messages']
}, earlierMessagesMayExist: boolean): ConnectedMailConversation => ({
  id: conversation.id,
  messages: conversation.messages,
  earlierMessagesMayExist,
})

export type ListConnectedMailThreadsInput = {
  source: ConnectedMailSource
  accountId: string
  folder?: string
  uidRange?: import('@nessie/agent-mail').MailboxUidRange
  cursor?: string
  pageSize: number
  query?: string
  unreadOnly?: boolean
  flaggedOnly?: boolean
  hasAttachments?: boolean
  filter?: ConnectedMailThreadFilter
  /** A sender filter: IMAP FROM substring, Gmail `from:` token match. */
  from?: string
  to?: string
  /** A subject filter: IMAP SUBJECT substring, Gmail `subject:` phrase match. */
  subject?: string
  /** `YYYY-MM-DD`: IMAP SINCE on the server's calendar day, Gmail `after:` that day's UTC midnight. */
  since?: string
  /** `YYYY-MM-DD`, exclusive. */
  before?: string
}

const listMicrosoftMail = async (
  prisma: PrismaClient,
  actor: Actor,
  input: ListConnectedMailThreadsInput,
  deps: ConnectedMailDeps,
  external: ConnectedMailDeps['externalMailRead'],
) => {
  if (deps.sharedGmailHistory) throw new ConnectedMailError('NOT_FOUND')
  const credential = await microsoftCredential(prisma, actor, input.accountId, deps)
  try {
    const page = await listMicrosoftThreads(microsoftClient(deps), credential.credential.accessToken, {
      folder: input.folder, pageSize: input.pageSize, pageToken: input.cursor, unreadOnly: input.unreadOnly,
      flaggedOnly: input.flaggedOnly, hasAttachments: input.hasAttachments,
      filter: input.filter, query: input.query, from: input.from, to: input.to, subject: input.subject,
      since: input.since, before: input.before,
      ...(external ? { externalReader: { signal: external.signal } } : {}),
    })
    await microsoftCredential(prisma, actor, input.accountId, deps)
    return validatedPage(page)
  } catch (error) {
    if (input.cursor && error instanceof Error && error.message === '[comms-microsoft] Invalid mail page cursor') {
      throw new ConnectedMailError('STALE_CURSOR')
    }
    throw await microsoftFailure(prisma, credential.id, error, deps)
  }
}

export const listConnectedMailThreads = async (
  prisma: PrismaClient,
  actor: Actor,
  input: ListConnectedMailThreadsInput,
  deps: ConnectedMailDeps,
) => {
  const external = externalReadFor(deps)
  const since = parseMailSearchDay(input.since)
  const before = parseMailSearchDay(input.before)
  if (input.source === 'microsoft') return listMicrosoftMail(prisma, actor, input, deps, external)
  if (input.source === 'gmail') {
    // Gmail has labels, not folders; an unflagged external read never guesses a mapping.
    if (external && !external.allowFolders && input.folder) throw new ConnectedMailError('UNSUPPORTED_FILTER')
    const credential = await gmailCredential(prisma, actor, input.accountId, deps)
    try {
      const page = await listGmailMailThreads(gmailFetch(deps), credential.credential.accessToken, { ...input,
        since,
        before,
        sharedHistory: deps.sharedGmailHistory === true,
        ...(external ? { externalReader: { signal: external.signal } } : {}) })
      await gmailCredential(prisma, actor, input.accountId, deps)
      return validatedPage(page)
    } catch (error) {
      const common = commonFailure(error, deps)
      if (common) throw common
      if (error instanceof GmailApiError && error.status === 401) {
        await markCommsConnectionNeedsReauthorization(prisma, credential.id)
        throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
      }
      if (error instanceof GmailApiError && error.scopeMissing) {
        throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
      }
      throw new ConnectedMailError('PROVIDER_FAILED')
    }
  }
  const connection = await mailboxForActor(
    prisma, actor, input.accountId, deps.authorizeSharedMailboxRead,
  )
  try {
    const page = await listMailboxMailThreads(
      await mailboxEndpointsFor(prisma, connection, deps.encryptionSecret),
      { ...input, since, before },
      mailboxReadOptions(deps, external),
    )
    if (!await isPrivateMailboxOwnershipCurrent(prisma, connection)) throw new ConnectedMailError('NOT_FOUND')
    return validatedPage(page)
  } catch (error) {
    const common = commonFailure(error, deps)
    if (common) throw common
    if (error instanceof MailboxCredentialMissingError || (error instanceof ImapError && error.kind === 'auth')) {
      await markMailboxNeedsReauthorization(prisma, connection.id, connection)
      throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
    }
    if (error instanceof ImapError && error.kind === 'not_found' && input.cursor) {
      throw new ConnectedMailError('STALE_CURSOR')
    }
    throw new ConnectedMailError('PROVIDER_FAILED')
  }
}

const readMicrosoftMail = async (
  prisma: PrismaClient,
  actor: Actor,
  input: { source: ConnectedMailSource; accountId: string; threadId: string; folder?: string },
  deps: ConnectedMailDeps,
  external: ConnectedMailDeps['externalMailRead'],
): Promise<ConnectedMailConversation> => {
  if (deps.sharedGmailHistory) throw new ConnectedMailError('NOT_FOUND')
  const credential = await microsoftCredential(prisma, actor, input.accountId, deps)
  try {
    const conversation = await readMicrosoftConversation(
      microsoftClient(deps), credential.credential.accessToken,
      { ...input, ...(external ? { externalReader: { signal: external.signal } } : {}) },
    )
    await microsoftCredential(prisma, actor, input.accountId, deps)
    if (conversation.messages.length === 0) throw new ConnectedMailError('NOT_FOUND')
    return withAttachmentPaths(input, mapConversation(conversation, conversation.earlierMessagesMayExist))
  } catch (error) {
    throw await microsoftFailure(prisma, credential.id, error, deps)
  }
}

export const readConnectedMailConversation = async (
  prisma: PrismaClient,
  actor: Actor,
  input: { source: ConnectedMailSource; accountId: string; threadId: string; folder?: string;
    uidRange?: import('@nessie/agent-mail').MailboxUidRange },
  deps: ConnectedMailDeps,
): Promise<ConnectedMailConversation> => {
  const external = externalReadFor(deps)
  if (input.source === 'microsoft') return readMicrosoftMail(prisma, actor, input, deps, external)
  if (input.source === 'gmail') {
    if (external && !external.allowFolders && input.folder) throw new ConnectedMailError('UNSUPPORTED_FILTER')
    const credential = await gmailCredential(prisma, actor, input.accountId, deps)
    try {
      const conversation = await readGmailMailThread(
        gmailFetch(deps), credential.credential.accessToken, input.threadId, deps.sharedGmailHistory === true,
        external ? { signal: external.signal } : undefined,
      )
      await gmailCredential(prisma, actor, input.accountId, deps)
      return withAttachmentPaths(input, mapConversation(conversation, conversation.earlierMessagesMayExist))
    } catch (error) {
      const common = commonFailure(error, deps)
      if (common) throw common
      if (error instanceof GmailApiError && error.status === 401) {
        await markCommsConnectionNeedsReauthorization(prisma, credential.id)
        throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
      }
      if (error instanceof GmailApiError && error.status === 404) {
        throw new ConnectedMailError('NOT_FOUND')
      }
      if (error instanceof GmailApiError && error.scopeMissing) {
        throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
      }
      throw new ConnectedMailError('PROVIDER_FAILED')
    }
  }
  const connection = await mailboxForActor(
    prisma, actor, input.accountId, deps.authorizeSharedMailboxRead,
  )
  try {
    const conversation = await readMailboxMailConversation(
      await mailboxEndpointsFor(prisma, connection, deps.encryptionSecret), input,
      mailboxReadOptions(deps, external))
    if (!conversation || !await isPrivateMailboxOwnershipCurrent(prisma, connection)) {
      throw new ConnectedMailError('NOT_FOUND')
    }
    return withAttachmentPaths(input, mapConversation(conversation, conversation.earlierMessagesMayExist))
  } catch (error) {
    const common = commonFailure(error, deps)
    if (common) throw common
    if (error instanceof MailboxCredentialMissingError || mailboxConnectionTestFailure(error) === 'credential_rejected') {
      await markMailboxNeedsReauthorization(prisma, connection.id, connection)
      throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
    }
    throw new ConnectedMailError('PROVIDER_FAILED')
  }
}

const mailboxReadOptions = (
  deps: ConnectedMailDeps,
  external: ConnectedMailDeps['externalMailRead'],
) => ({
  ...mailboxDialOptions(deps.threadTokenSecret),
  ...(external ? { externalReader: true, signal: external.signal } : {}),
})

const withAttachmentPaths = (
  input: { source: ConnectedMailSource; accountId: string; threadId: string; folder?: string },
  conversation: ConnectedMailConversation,
): ConnectedMailConversation => {
  const base = `/api/v1/comms/mail/accounts/${input.source}/${encodeURIComponent(input.accountId)}`
    + `/threads/${encodeURIComponent(input.threadId)}/messages/`
  const query = input.folder ? `?folder=${encodeURIComponent(input.folder)}` : ''
  return ConnectedMailConversationSchema.parse({
    ...conversation,
    messages: conversation.messages.map(({ downloadZipPath: _providerPath, ...message }) => ({
      ...message,
      attachments: message.attachments.map((attachment, index) => ({
        ...attachment,
        downloadPath: `${base}${encodeURIComponent(message.id)}/attachments/${index}${query}`,
      })),
      ...(message.attachments.length > 1
        ? { downloadZipPath: `${base}${encodeURIComponent(message.id)}/attachments.zip${query}` } : {}),
    })),
  })
}
