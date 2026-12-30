import type { PrismaClient } from '@prisma/client'
import { GmailApiError, GmailSearchFilterError, GoogleResponseTooLargeError } from '@nessie/comms-google'
import { MailReadAbortedError, type sendFromMailbox } from '@nessie/agent-mail'
import {
  MicrosoftApiError,
  MicrosoftGraphClient,
  MicrosoftReauthorizationRequiredError,
  type FetchLike as MicrosoftFetch,
} from '@nessie/comms-microsoft'
import { isLiveCommsTeamMember, safeFetch } from '@nessie/runtime'
import type { GoogleCapabilityId, MicrosoftCapabilityId } from '@nessie/schemas'
import { getGoogleCapability } from '@nessie/schemas/google-capabilities'

import {
  CommsCredentialCoordinatorError,
  markCommsConnectionNeedsReauthorization,
} from './comms-credential-coordinator.js'
import { loadUserGoogleCommsCredential, loadUserMicrosoftCommsCredential } from './comms-account-selection.js'
import { graphFetch } from './microsoft-graph-transport.js'

/** The boundary every connected-mail read and write shares: who is asking, and what a provider failure means. */

export type ConnectedMailErrorCode =
  | 'NOT_FOUND'
  | 'CAPABILITY_UNSUPPORTED'
  | 'NEEDS_REAUTHORIZATION'
  | 'INVALID_RECIPIENT'
  /** An address at a domain that receives no mail; `UndeliverableRecipientError` names it. */
  | 'RECIPIENT_DOMAIN_UNREACHABLE'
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
  /** See `requireDeliverableRecipients`. */
  recipientDomainDns?: import('@nessie/agent-mail').RecipientDomainDns
  /** Injectable only at the transport boundary; action claiming stays durable. */
  sendMailbox?: typeof sendFromMailbox
  emailDocumentLinks?: Pick<import('./email-document-links.js').EmailDocumentLinks, 'findActive'>
  emailMediaAuthority?: import('./email-media.js').EmailMediaAuthority
  /** The live names a signature shows; built from the acting person's own session. */
  signaturePersonName?: import('./signature-person-name.js').SignaturePersonName
  /** Reads the email's inline pictures; a signed send with one refuses without it. */
  files?: Pick<import('@nessie/runtime').FileService, 'openStream'>
  /** Testable live-provider read boundary; never supplied by a tool argument. */
  readMailboxMessage?: typeof import('@nessie/agent-mail').readMailboxMessage
  /** Server-verified shared Comms read; never supplied by personal mail routes. */
  authorizeSharedMailboxRead?: () => Promise<boolean>
  /** Trusted server permission boundary; never supplied by a model or HTTP send body. */
  authorizeDispatch?: <T>(operation: () => Promise<T>) => Promise<T>
  /** All Inboxes' per-account soft budget; defaults to six seconds. */
  unifiedAccountTimeoutMs?: number
  /**
   * Server-only: this list or read answers a program outside Nessie. The signal
   * cancels provider I/O (Gmail requests and bodies, Graph requests, IMAP dials
   * and sockets). IMAP folders open read-only, Gmail responses are byte-bounded
   * before parsing, and drafts, spam/junk and trash/deleted mail are filtered
   * before any summary, snippet or body is formed. It never combines with the
   * shared-channel policies above.
   */
  externalMailRead?: { signal: AbortSignal; allowFolders?: boolean }
}

/** What a send that may carry the company signature needs: a send path cannot leave the name lookup out. */
export type ConnectedMailSendDeps = ConnectedMailDeps & {
  signaturePersonName: import('./signature-person-name.js').SignaturePersonName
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

export const mapCredentialError = (error: unknown): never => {
  if (!(error instanceof CommsCredentialCoordinatorError)) throw error
  if (error.code === 'NEEDS_REAUTHORIZATION') throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
  if (error.code === 'SCOPE_MISSING' || error.code === 'CAPABILITY_BLOCKED') {
    throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
  }
  throw new ConnectedMailError('NOT_FOUND')
}

export const gmailFetch = (deps: ConnectedMailDeps) => async (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => {
  const signal = init?.signal ?? deps.externalMailRead?.signal
  return (deps.fetchImpl ?? safeFetch)(url, { ...(init ?? {}), ...(signal ? { signal } : {}) })
}

/** A mailbox this person can reach, also while it does not work. */
export const mailboxInReach = async (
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
  return row
}

/** The same mailbox, ready to be read or sent from. */
export const mailboxForActor = async (...input: Parameters<typeof mailboxInReach>) => {
  const row = await mailboxInReach(...input)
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
  capabilityId: GoogleCapabilityId = 'gmail.read',
) => {
  try {
    return await loadUserGoogleCommsCredential(prisma, {
      capabilityId,
      ...(actor.gmailAgentId ? { gmailAgentId: actor.gmailAgentId } : {}),
      connectionId,
      encryptionSecret: deps.encryptionSecret,
      organizationId: actor.organizationId,
      requiredScopes: getGoogleCapability(capabilityId).scopes,
      teamId: actor.teamId,
      userId: actor.userId,
    })
  } catch (error) {
    return mapCredentialError(error)
  }
}

/** The pinned, deadline-bound Graph transport unless a test supplies its own. */
export const microsoftClient = (
  deps: Pick<ConnectedMailDeps, 'fetchImpl' | 'externalMailRead'>,
): MicrosoftGraphClient => {
  const baseFetch = (deps.fetchImpl as MicrosoftFetch | undefined) ?? graphFetch
  const externalSignal = deps.externalMailRead?.signal
  const fetch: MicrosoftFetch = externalSignal
    ? (url, init) => {
        if (externalSignal.aborted) {
          return Promise.reject(externalSignal.reason ?? new Error('aborted'))
        }
        const signal = init?.signal ?? externalSignal
        return baseFetch(url, { ...init, signal })
      }
    : baseFetch
  return new MicrosoftGraphClient({ fetch, clientId: 'nessie-mail' })
}

export const microsoftCredential = async (
  prisma: PrismaClient,
  actor: Actor,
  connectionId: string,
  deps: ConnectedMailDeps,
  capabilityId: MicrosoftCapabilityId = 'mail.read',
) => {
  // An agent holds an account only through its own grant, whichever provider it is.
  if (actor.gmailAgentId && !await prisma.commsConnection.findFirst({
    where: {
      id: connectionId, organizationId: actor.organizationId, ownerUserId: actor.userId, teamId: actor.teamId,
      provider: 'microsoft',
      mailboxAgentAccess: { some: { agentId: actor.gmailAgentId, ownerUserId: actor.userId } },
    },
    select: { id: true },
  })) throw new ConnectedMailError('NOT_FOUND')
  try {
    return await loadUserMicrosoftCommsCredential(prisma, {
      capabilityId,
      connectionId,
      encryptionSecret: deps.encryptionSecret,
      organizationId: actor.organizationId,
      teamId: actor.teamId,
      userId: actor.userId,
    })
  } catch (error) {
    return mapCredentialError(error)
  }
}

export class GmailReadUnavailable extends ConnectedMailError {
  constructor(readonly quota: boolean) {
    super('PROVIDER_FAILED')
  }
}

/** Keep provider messages, URLs, addresses and mailbox identifiers out of logs and API errors. */
export const gmailReadFailure = async (
  prisma: PrismaClient,
  connectionId: string,
  error: unknown,
  deps: ConnectedMailDeps,
  operation: 'list' | 'thread' | 'mark' | 'reply-index' | 'backfill',
): Promise<ConnectedMailError> => {
  const common = commonFailure(error, deps)
  if (common) return common
  if (error instanceof GmailApiError) {
    if (error.status === 401) {
      if (operation !== 'mark') await markCommsConnectionNeedsReauthorization(prisma, connectionId)
      return new ConnectedMailError('NEEDS_REAUTHORIZATION')
    }
    if (operation === 'thread' && error.status === 404) return new ConnectedMailError('NOT_FOUND')
    if (error.scopeMissing) return new ConnectedMailError('CAPABILITY_UNSUPPORTED')
    const quota = error.status === 429 || (error.status === 403 && error.retryable && error.code !== 'backendError')
    console.warn('[connected-mail] Gmail read failed', {
      operation, status: error.status, quota, retryable: error.retryable,
    })
    return new GmailReadUnavailable(quota)
  }
  console.warn('[connected-mail] Gmail read failed without a provider status', { operation })
  return new GmailReadUnavailable(false)
}

/** What a Graph failure means to the person; a rejected token also stops the connection. */
export const microsoftFailure = async (
  prisma: PrismaClient,
  connectionId: string | undefined,
  error: unknown,
  deps: ConnectedMailDeps,
): Promise<ConnectedMailError> => {
  const common = commonFailure(error, deps)
  if (common) return common
  const rejected = error instanceof MicrosoftReauthorizationRequiredError
    || (error instanceof MicrosoftApiError && error.status === 401)
  if (rejected) {
    if (connectionId) await markCommsConnectionNeedsReauthorization(prisma, connectionId)
    return new ConnectedMailError('NEEDS_REAUTHORIZATION')
  }
  if (error instanceof MicrosoftApiError && (error.status === 403 || error.authorizationBlocked)) {
    return new ConnectedMailError('CAPABILITY_UNSUPPORTED')
  }
  if (error instanceof MicrosoftApiError && error.status === 404) return new ConnectedMailError('NOT_FOUND')
  return new ConnectedMailError('PROVIDER_FAILED')
}

/** The external read in force, refusing any combination with a server-selected shared policy. */
export const externalReadFor = (deps: ConnectedMailDeps): ConnectedMailDeps['externalMailRead'] => {
  const external = deps.externalMailRead
  if (!external) return undefined
  if (deps.sharedGmailHistory || deps.authorizeSharedMailboxRead) throw new ConnectedMailError('NOT_FOUND')
  if (external.signal.aborted) throw new ConnectedMailError('ABORTED')
  return external
}

/** Failures that mean the same thing for every provider. A cancelled read is never a credential failure. */
export const commonFailure = (error: unknown, deps: ConnectedMailDeps): ConnectedMailError | null => {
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
