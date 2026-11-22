import { isPrivateMailboxOwnershipCurrent } from './private-mailbox-transfer.js'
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

/** Every account this person can read now; stale team membership drops out live. */
export const listConnectedMailAccounts = async (
  prisma: PrismaClient,
  actor: Actor,
  changed?: { id: string; source: ConnectedMailSource },
): Promise<ConnectedMailAccountRecord[]> => {
  const canReadTeam = changed?.source !== 'gmail' && await isLiveCommsTeamMember(prisma, actor)
  const [gmail, mailboxes] = await Promise.all([
    changed?.source === 'mailbox' ? Promise.resolve([]) : prisma.commsConnection.findMany({
      where: {
        ...(changed ? { id: changed.id } : {}),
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
    changed?.source === 'gmail' ? Promise.resolve([]) : prisma.mailboxConnection.findMany({
      where: {
        ...(changed ? { id: changed.id } : {}),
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
    const credential = await gmailCredential(prisma, actor, input.accountId, deps)
    try {
      const page = await listGmailMailThreads(gmailFetch(deps), credential.credential.accessToken, { ...input,
        sharedHistory: deps.sharedGmailHistory === true })
      await gmailCredential(prisma, actor, input.accountId, deps)
      return validatedPage({ ...page, items: mapThreads(page.items) })
    } catch (error) {
      if (error instanceof ConnectedMailError) throw error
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
    const credential = await gmailCredential(prisma, actor, input.accountId, deps)
    try {
      const conversation = await readGmailMailThread(
        gmailFetch(deps), credential.credential.accessToken, input.threadId, deps.sharedGmailHistory === true,
      )
      await gmailCredential(prisma, actor, input.accountId, deps)
      return withAttachmentPaths(input, mapConversation(conversation, conversation.earlierMessagesMayExist))
    } catch (error) {
      if (error instanceof ConnectedMailError) throw error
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
