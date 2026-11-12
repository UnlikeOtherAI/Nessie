import { isPrivateMailboxOwnershipCurrent } from './private-mailbox-transfer.js'
import { resolveAccountReaderAuthority, type AccountReader } from './account-reader-authority.js'
export { resolveAccountReaderAuthority } from './account-reader-authority.js'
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
import type { sendFromMailbox } from '@nessie/agent-mail'
import { safeFetch } from '@nessie/runtime'
import {
  capabilityIsGranted,
  ConnectedMailConversationSchema,
  ConnectedMailPageSchema,
  ConnectedMailThreadSummarySchema,
  getGoogleCapability,
  type ConnectedMailAccountRecord,
  type ConnectedMailConversation,
  type ConnectedMailSource,
  type ConnectedMailThreadSummary,
} from '@nessie/schemas'

import {
  CommsCredentialCoordinatorError,
  loadUserGoogleCommsCredential,
  markCommsConnectionNeedsReauthorization,
} from './comms-credential-coordinator.js'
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
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
  /** Signing-only token root for IMAP thread delivery; never used at rest. */
  threadTokenSecret?: string
  fetchImpl?: typeof safeFetch
  /** Injectable only at the transport boundary; action claiming stays durable. */
  sendMailbox?: typeof sendFromMailbox
  /** Reads the company signature's inline pictures; a signed send with one refuses without it. */
  files?: Pick<import('@nessie/runtime').FileService, 'openStream'>
  /** Testable live-provider read boundary; never supplied by a tool argument. */
  readMailboxMessage?: typeof import('@nessie/agent-mail').readMailboxMessage
  /** Server-verified shared Comms read; never supplied by personal mail routes. */
  authorizeSharedMailboxRead?: () => Promise<boolean>
  /** Trusted server permission boundary; never supplied by a model or HTTP send body. */
  authorizeDispatch?: <T>(operation: () => Promise<T>) => Promise<T>
}

/**
 * The person reading and the team they stand in: a shared mailbox is read only
 * from its own team (docs/standards/team-model.md).
 */
export type Actor = AccountReader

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
  // Enrolled Clients sync has its own saved-source/monitor receipt and lease
  // boundary. It may open only the exact team's shared mailbox, never a private one.
  const authority = authorizeSharedMailboxRead ? null : await resolveAccountReaderAuthority(prisma, actor)
  if (authority && !authority.organizationAllowed) throw new ConnectedMailError('NOT_FOUND')
  const row = await prisma.mailboxConnection.findFirst({
    where: {
      id,
      organizationId: actor.organizationId,
      OR: [
        ...(authority ? [{ ownerUserId: actor.userId }, { teamId: { in: authority.teamIds } }] : []),
        ...(authorizeSharedMailboxRead ? [{ teamId: actor.teamId }] : []),
      ],
    },
  })
  if (!row) throw new ConnectedMailError('NOT_FOUND')
  if (authorizeSharedMailboxRead && row.teamId && !await authorizeSharedMailboxRead()) {
    throw new ConnectedMailError('NOT_FOUND')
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
  const authority = await resolveAccountReaderAuthority(prisma, actor)
  if (!authority.teamIds.includes(actor.teamId)) throw new ConnectedMailError('NOT_FOUND')
  try {
    return await loadUserGoogleCommsCredential(prisma, {
      capabilityId: 'gmail.read',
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

/** A rejected old read may retry once with the credential that won a reconnect/refresh. */
export const readConnectedGmail = async <T>(
  prisma: PrismaClient, actor: Actor, accountId: string, deps: ConnectedMailDeps,
  read: (accessToken: string) => Promise<T>,
): Promise<T> => {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const credential = await gmailCredential(prisma, actor, accountId, deps)
    try { return await read(credential.credential.accessToken) } catch (error) {
      if (error instanceof GmailApiError && error.status === 401) {
        if (await markCommsConnectionNeedsReauthorization(prisma, credential.id, credential.credentialGeneration)) {
          throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
        }
        continue
      }
      if (error instanceof ConnectedMailError) throw error
      if (error instanceof GmailApiError && error.status === 404) throw new ConnectedMailError('NOT_FOUND')
      if (error instanceof GmailApiError && error.scopeMissing) throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
      throw new ConnectedMailError('PROVIDER_FAILED')
    }
  }
  throw new ConnectedMailError('PROVIDER_FAILED')
}

/** Every account this person can read now; stale team membership drops out live. */
export const listConnectedMailAccounts = async (
  prisma: PrismaClient,
  actor: Actor,
  changed?: { id: string; source: ConnectedMailSource },
): Promise<ConnectedMailAccountRecord[]> => {
  const authority = await resolveAccountReaderAuthority(prisma, actor)
  if (!authority.organizationAllowed) return []
  const [gmail, mailboxes] = await Promise.all([
    changed?.source === 'mailbox' || !authority.teamIds.includes(actor.teamId)
      ? Promise.resolve([]) : prisma.commsConnection.findMany({
      where: {
        ...(changed ? { id: changed.id } : {}),
        organizationId: actor.organizationId,
        ownerUserId: actor.userId,
        teamId: actor.teamId,
        provider: 'google',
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
    changed?.source === 'gmail' ? Promise.resolve([]) : prisma.mailboxConnection.findMany({
      where: {
        ...(changed ? { id: changed.id } : {}),
        organizationId: actor.organizationId,
        OR: [
          { ownerUserId: actor.userId },
          { teamId: { in: authority.teamIds } },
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
  },
  deps: ConnectedMailDeps,
) => {
  if (input.source === 'gmail') {
    return readConnectedGmail(prisma, actor, input.accountId, deps, async accessToken => {
      const page = await listGmailMailThreads(gmailFetch(deps), accessToken, input)
      return validatedPage({ ...page, items: mapThreads(page.items) })
    })
  }
  const connection = await mailboxForActor(
    prisma, actor, input.accountId, deps.authorizeSharedMailboxRead,
  )
  try {
    const page = await listMailboxMailThreads(
      await mailboxEndpointsFor(prisma, connection, deps.encryptionSecret),
      input,
      mailboxDialOptions(deps.threadTokenSecret),
    )
    if (!await isPrivateMailboxOwnershipCurrent(prisma, connection)) throw new ConnectedMailError('NOT_FOUND')
    return validatedPage({ ...page, items: mapThreads(page.items) })
  } catch (error) {
    if (error instanceof ConnectedMailError) throw error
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
  if (input.source === 'gmail') {
    return readConnectedGmail(prisma, actor, input.accountId, deps, async accessToken => {
      const conversation = await readGmailMailThread(
        gmailFetch(deps), accessToken, input.threadId,
      )
      return withAttachmentPaths(input, mapConversation(conversation, conversation.earlierMessagesMayExist))
    })
  }
  const connection = await mailboxForActor(
    prisma, actor, input.accountId, deps.authorizeSharedMailboxRead,
  )
  try {
    const conversation = await readMailboxMailConversation(
      await mailboxEndpointsFor(prisma, connection, deps.encryptionSecret), input,
      mailboxDialOptions(deps.threadTokenSecret))
    if (!conversation || !await isPrivateMailboxOwnershipCurrent(prisma, connection)) {
      throw new ConnectedMailError('NOT_FOUND')
    }
    return withAttachmentPaths(input, mapConversation(conversation, conversation.earlierMessagesMayExist))
  } catch (error) {
    if (error instanceof ConnectedMailError) throw error
    if (error instanceof MailboxCredentialMissingError || mailboxConnectionTestFailure(error) === 'credential_rejected') {
      await markMailboxNeedsReauthorization(prisma, connection.id, connection)
      throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
    }
    throw new ConnectedMailError('PROVIDER_FAILED')
  }
}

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
