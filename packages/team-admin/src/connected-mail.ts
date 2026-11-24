import { isPrivateMailboxOwnershipCurrent } from './private-mailbox-transfer.js'
import type { PrismaClient } from '@prisma/client'
import {
  listGmailMailThreads,
  readGmailMailThread,
  GmailApiError,
  GmailSearchFilterError,
  GoogleResponseTooLargeError,
} from '@nessie/comms-google'
import {
  ImapError,
  listMailboxMailThreads,
  MailReadAbortedError,
  readMailboxMailConversation,
} from '@nessie/agent-mail'
import type { sendFromMailbox } from '@nessie/agent-mail'
import { isLiveCommsTeamMember, safeFetch } from '@nessie/runtime'
import {
  ConnectedMailConversationSchema,
  ConnectedMailPageSchema,
  ConnectedMailThreadSummarySchema,
  type ConnectedMailAccountRecord,
  type ConnectedMailConversation,
  type ConnectedMailSource,
  type ConnectedMailThreadSummary,
} from '@nessie/schemas'
import { capabilityIsGranted, getGoogleCapability } from '@nessie/schemas/google-capabilities'

import {
  CommsCredentialCoordinatorError,
  markCommsConnectionNeedsReauthorization,
} from './comms-credential-coordinator.js'
import { loadUserGoogleCommsCredential } from './comms-account-selection.js'
import {
  MailboxCredentialMissingError,
  mailboxDialOptions,
  mailboxEndpointsFor,
} from './mailbox-connection-endpoints.js'
import { markMailboxNeedsReauthorization } from './mailbox-connection-access.js'
import { mailboxConnectionTestFailure } from './mailbox-connections.js'

export type ConnectedMailErrorCode =
  | 'NOT_FOUND'
  | 'CAPABILITY_UNSUPPORTED'
  | 'NEEDS_REAUTHORIZATION'
  | 'INVALID_RECIPIENT'
  | 'DELIVERY_REJECTED'
  | 'DELIVERY_UNKNOWN'
  | 'STALE_CURSOR'
  | 'PROVIDER_FAILED'
  /** An external read's signal fired: its deadline passed or its caller stopped. */
  | 'ABORTED'
  /** A search filter the provider cannot express without changing its meaning. */
  | 'UNSUPPORTED_FILTER'
  /** An external read's provider response exceeded its byte bound before parsing. */
  | 'RESPONSE_TOO_LARGE'

/** Foreign, stale and absent resources intentionally collapse to NOT_FOUND. */
export class ConnectedMailError extends Error {
  constructor(
    readonly code: ConnectedMailErrorCode,
    readonly actionId?: string,
    /** Audit a delivery-unknown transition once, never once per replay. */
    readonly deliveryUnknownTransitioned = false,
  ) {
    super(`[connected-mail] ${code.toLowerCase().replaceAll('_', ' ')}`)
    this.name = 'ConnectedMailError'
  }
}

export type ConnectedMailDeps = {
  /** Server-selected policy for an explicitly shared Gmail channel; never parsed from a reader's request. */
  sharedGmailHistory?: boolean
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
  /** Signing-only token root for IMAP thread delivery; never used at rest. */
  threadTokenSecret?: string
  fetchImpl?: typeof safeFetch
  /** Injectable only at the transport boundary; action claiming stays durable. */
  sendMailbox?: typeof sendFromMailbox
  emailDocumentLinks?: Pick<import('./email-document-links.js').EmailDocumentLinks, 'findActive'>
  emailMediaAuthority?: import('./email-media.js').EmailMediaAuthority
  /** Reads the email's inline pictures; a signed send with one refuses without it. */
  files?: Pick<import('@nessie/runtime').FileService, 'openStream'>
  /** Testable live-provider read boundary; never supplied by a tool argument. */
  readMailboxMessage?: typeof import('@nessie/agent-mail').readMailboxMessage
  /** Server-verified shared Comms read; never supplied by personal mail routes. */
  authorizeSharedMailboxRead?: () => Promise<boolean>
  /** Trusted server permission boundary; never supplied by a model or HTTP send body. */
  authorizeDispatch?: <T>(operation: () => Promise<T>) => Promise<T>
  /**
   * Server-only: this list or read answers a program outside Nessie. The signal
   * cancels provider I/O (Gmail requests and bodies, IMAP dials and sockets).
   * IMAP folders open read-only, Gmail responses are byte-bounded before
   * parsing, and drafts, spam, trash and IMAP `\Deleted` mail are filtered
   * before any summary, snippet or body is formed. It never combines with the
   * shared-channel policies above.
   */
  externalMailRead?: { signal: AbortSignal }
}

/**
 * The person reading and the team they stand in: a shared mailbox is read only
 * from its own team (docs/standards/team-model.md).
 */
export type Actor = {
  organizationId: string
  teamId: string
  userId: string
  gmailAgentId?: string
  /** Current selected-team roles supplied by server request admission. */
  uoaTeamRoles?: Record<string, string> | undefined
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []

const gmailUsable = (
  row: { grantedScopes: unknown; disabledCapabilities: unknown },
  capability: 'gmail.read' | 'gmail.compose',
): boolean =>
  capabilityIsGranted(capability, strings(row.grantedScopes))
  && !strings(row.disabledCapabilities).includes(capability)

const mapCredentialError = (error: unknown): never => {
  if (!(error instanceof CommsCredentialCoordinatorError)) throw error
  if (error.code === 'NEEDS_REAUTHORIZATION') throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
  if (error.code === 'SCOPE_MISSING' || error.code === 'CAPABILITY_BLOCKED') {
    throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
  }
  throw new ConnectedMailError('NOT_FOUND')
}

export const gmailFetch = (deps: ConnectedMailDeps) => async (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => (deps.fetchImpl ?? safeFetch)(url, init ?? {})

export const mailboxForActor = async (
  prisma: PrismaClient,
  actor: Actor,
  id: string,
  authorizeSharedMailboxRead?: () => Promise<boolean>,
) => {
  const row = await prisma.mailboxConnection.findFirst({
    where: {
      id,
      organizationId: actor.organizationId,
      OR: [
        { ownerUserId: actor.userId, teamId: null },
        { ownerUserId: null, teamId: actor.teamId, ...(authorizeSharedMailboxRead ? {} : { clientsOnly: false }) },
      ],
    },
  })
  if (!row) throw new ConnectedMailError('NOT_FOUND')
  if (row.teamId) {
    const canRead = authorizeSharedMailboxRead
      ? await authorizeSharedMailboxRead()
      : await isLiveCommsTeamMember(prisma, actor)
    if (!canRead) throw new ConnectedMailError('NOT_FOUND')
  }
  if (row.status === 'needs_reauthorization') {
    throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
  }
  if (row.status !== 'active') throw new ConnectedMailError('NOT_FOUND')
  return row
}

export const gmailCredential = async (
  prisma: PrismaClient,
  actor: Actor,
  connectionId: string,
  deps: ConnectedMailDeps,
) => {
  try {
    return await loadUserGoogleCommsCredential(prisma, {
      capabilityId: 'gmail.read',
      ...(actor.gmailAgentId ? { gmailAgentId: actor.gmailAgentId } : {}),
      connectionId,
      encryptionSecret: deps.encryptionSecret,
      organizationId: actor.organizationId,
      requiredScopes: getGoogleCapability('gmail.read').scopes,
      teamId: actor.teamId,
      userId: actor.userId,
    })
  } catch (error) {
    return mapCredentialError(error)
  }
}

const accountIdFilter = (ids: string[] | undefined) => {
  if (!ids) return {}
  return { id: ids.length === 1 ? ids[0]! : { in: ids } }
}

/** Every account this person can read now; stale team membership drops out live. */
export const listConnectedMailAccounts = async (
  prisma: PrismaClient,
  actor: Actor,
  selection?: { id: string; source: ConnectedMailSource } | { id: string; source: ConnectedMailSource }[],
): Promise<ConnectedMailAccountRecord[]> => {
  const selected = Array.isArray(selection) ? selection : selection && [selection]
  const gmailIds = selected?.filter(account => account.source === 'gmail').map(account => account.id)
  const mailboxIds = selected?.filter(account => account.source === 'mailbox').map(account => account.id)
  const canReadTeam = mailboxIds?.length !== 0 && await isLiveCommsTeamMember(prisma, actor)
  const [gmail, mailboxes] = await Promise.all([
    gmailIds?.length === 0 ? [] : prisma.commsConnection.findMany({
      where: {
        ...accountIdFilter(gmailIds),
        organizationId: actor.organizationId,
        ownerUserId: actor.userId,
        teamId: actor.teamId,
        provider: 'google',
        ...(actor.gmailAgentId ? {
          mailboxAgentAccess: { some: { agentId: actor.gmailAgentId, ownerUserId: actor.userId } },
        } : {}),
        status: { not: 'disconnected' },
      },
      select: {
        disabledCapabilities: true,
        externalUserId: true,
        grantedScopes: true,
        id: true,
        status: true,
      },
    }),
    mailboxIds?.length === 0 ? [] : prisma.mailboxConnection.findMany({
      where: {
        ...accountIdFilter(mailboxIds),
        organizationId: actor.organizationId,
        OR: [
          { ownerUserId: actor.userId, teamId: null },
          ...(canReadTeam ? [{ ownerUserId: null, teamId: actor.teamId, clientsOnly: false }] : []),
        ],
      },
    }),
  ])
  return [
    ...gmail.map((connection) => ({
      address: connection.externalUserId,
      canCompose: connection.status === 'active' && gmailUsable(connection, 'gmail.compose'),
      canRead: connection.status === 'active' && gmailUsable(connection, 'gmail.read'),
      canSend: connection.status === 'active' && gmailUsable(connection, 'gmail.compose'),
      id: connection.id,
      label: connection.externalUserId,
      scope: 'personal' as const,
      source: 'gmail' as const,
      status: connection.status === 'active'
        ? 'active' as const
        : 'needs_reauthorization' as const,
    })),
    ...mailboxes.map((connection) => ({
      address: connection.address,
      canCompose: connection.status === 'active',
      canRead: connection.status === 'active',
      canSend: connection.status === 'active',
      id: connection.id,
      label: connection.label,
      scope: connection.ownerUserId ? 'personal' as const : 'shared' as const,
      source: 'mailbox' as const,
      status: connection.status === 'active'
        ? 'active' as const
        : connection.status === 'needs_reauthorization'
          ? 'needs_reauthorization' as const
          : 'disabled' as const,
    })),
  ]
}

/** The external read in force, refusing any combination with a server-selected shared policy. */
const externalReadFor = (deps: ConnectedMailDeps): ConnectedMailDeps['externalMailRead'] => {
  const external = deps.externalMailRead
  if (!external) return undefined
  if (deps.sharedGmailHistory || deps.authorizeSharedMailboxRead) throw new ConnectedMailError('NOT_FOUND')
  if (external.signal.aborted) throw new ConnectedMailError('ABORTED')
  return external
}

/** Failures that mean the same thing for every provider. A cancelled read is never a credential failure. */
const commonFailure = (error: unknown, deps: ConnectedMailDeps): ConnectedMailError | null => {
  if (error instanceof ConnectedMailError) return error
  if (deps.externalMailRead?.signal.aborted || error instanceof MailReadAbortedError) {
    return new ConnectedMailError('ABORTED')
  }
  if (error instanceof GmailSearchFilterError) return new ConnectedMailError('UNSUPPORTED_FILTER')
  if (error instanceof GoogleResponseTooLargeError) return new ConnectedMailError('RESPONSE_TOO_LARGE')
  return null
}

/** `YYYY-MM-DD`, a real calendar day, as that day's UTC midnight. */
export const parseMailSearchDay = (value: string | undefined): Date | undefined => {
  if (value === undefined) return undefined
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  const day = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null
  if (!day || day.toISOString().slice(0, 10) !== value) throw new ConnectedMailError('UNSUPPORTED_FILTER')
  return day
}

const mapThreads = (items: Array<{
  id: string; from: string | null; subject: string; snippet: string; receivedAt: string | null
  unread: boolean; hasAttachments: boolean; messageCount: number
}>): ConnectedMailThreadSummary[] => items

const validatedPage = (page: {
  estimate?: number
  items: ConnectedMailThreadSummary[]
  nextCursor?: string
}): { estimate?: number; items: ConnectedMailThreadSummary[]; nextCursor?: string } =>
  ConnectedMailPageSchema(ConnectedMailThreadSummarySchema).parse(page)

const mapConversation = (conversation: {
  id: string
  messages: Array<{
    id: string; threadId: string; from: string | null; to: string[]; cc: string[]; subject: string
    receivedAt: string | null; body: string; bodyFormat: 'text' | 'html'; blockedRemoteContent: boolean
    attachments: { filename: string; contentType: string; sizeBytes: number }[]
    messageId: string | null; inReplyTo: string | null
  }>
}, earlierMessagesMayExist: boolean): ConnectedMailConversation => ({
  id: conversation.id,
  messages: conversation.messages,
  earlierMessagesMayExist,
})

export const listConnectedMailThreads = async (
  prisma: PrismaClient,
  actor: Actor,
  input: {
    source: ConnectedMailSource
    accountId: string
    folder?: string
    uidRange?: import('@nessie/agent-mail').MailboxUidRange
    cursor?: string
    pageSize: number
    query?: string
    unreadOnly?: boolean
    /** A sender filter: IMAP FROM substring, Gmail `from:` token match. */
    from?: string
    /** A subject filter: IMAP SUBJECT substring, Gmail `subject:` phrase match. */
    subject?: string
    /** `YYYY-MM-DD`: IMAP SINCE on the server's calendar day, Gmail `after:` that day's UTC midnight. */
    since?: string
  },
  deps: ConnectedMailDeps,
) => {
  const external = externalReadFor(deps)
  const since = parseMailSearchDay(input.since)
  if (input.source === 'gmail') {
    // Gmail has labels, not folders; an external read never guesses a mapping.
    if (external && input.folder) throw new ConnectedMailError('UNSUPPORTED_FILTER')
    const credential = await gmailCredential(prisma, actor, input.accountId, deps)
    try {
      const page = await listGmailMailThreads(gmailFetch(deps), credential.credential.accessToken, { ...input,
        since,
        sharedHistory: deps.sharedGmailHistory === true,
        ...(external ? { externalReader: { signal: external.signal } } : {}) })
      await gmailCredential(prisma, actor, input.accountId, deps)
      return validatedPage({ ...page, items: mapThreads(page.items) })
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
      { ...input, since },
      mailboxReadOptions(deps, external),
    )
    if (!await isPrivateMailboxOwnershipCurrent(prisma, connection)) throw new ConnectedMailError('NOT_FOUND')
    return validatedPage({ ...page, items: mapThreads(page.items) })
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

export const readConnectedMailConversation = async (
  prisma: PrismaClient,
  actor: Actor,
  input: { source: ConnectedMailSource; accountId: string; threadId: string; folder?: string;
    uidRange?: import('@nessie/agent-mail').MailboxUidRange },
  deps: ConnectedMailDeps,
): Promise<ConnectedMailConversation> => {
  const external = externalReadFor(deps)
  if (input.source === 'gmail') {
    if (external && input.folder) throw new ConnectedMailError('UNSUPPORTED_FILTER')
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
  const base = `/api/mail/accounts/${input.source}/${encodeURIComponent(input.accountId)}`
    + `/threads/${encodeURIComponent(input.threadId)}/messages/`
  const query = input.folder ? `?folder=${encodeURIComponent(input.folder)}` : ''
  return ConnectedMailConversationSchema.parse({
    ...conversation,
    messages: conversation.messages.map((message) => ({
      ...message,
      attachments: message.attachments.map((attachment, index) => ({
        ...attachment,
        downloadPath: `${base}${encodeURIComponent(message.id)}/attachments/${index}${query}`,
      })),
    })),
  })
}
