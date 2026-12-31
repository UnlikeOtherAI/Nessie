import { createHash } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import {
  canonicalMicrosoftDraftFingerprint,
  MicrosoftApiError,
  type MicrosoftGraphClient,
  type MicrosoftMailComposeInput,
} from '@nessie/comms-microsoft'
import { NO_SELECTED_TEAM_ID } from '@nessie/db'
import type { MicrosoftCapabilityId } from '@nessie/schemas'

import { CommsCredentialCoordinatorError } from './comms-credential-coordinator.js'
import { loadUserMicrosoftCommsCredential } from './comms-account-selection.js'
import { microsoftClient, type ConnectedMailDeps } from './connected-mail-core.js'
import type { RecipientDomainDeps } from './recipient-domains.js'

/** Outlook draft records, refusals, credential and the live draft read every send is judged by. */

export type MicrosoftDraftErrorCode =
  | 'MICROSOFT_NOT_CONNECTED'
  | 'SCOPE_MISSING'
  | 'CAPABILITY_BLOCKED'
  | 'NEEDS_REAUTHORIZATION'
  | 'AMBIGUOUS_ACCOUNT'
  | 'DRAFT_NOT_FOUND'
  | 'DRAFT_CHANGED'
  | 'INVALID_MESSAGE'
  | 'DRAFT_NOT_SENDABLE'
  | 'DELIVERY_UNKNOWN'
  | 'PROVIDER_FAILED'

export class MicrosoftDraftError extends Error {
  constructor(readonly code: MicrosoftDraftErrorCode, detail?: string) {
    super(`[microsoft-draft] ${code.toLowerCase().replaceAll('_', ' ')}${detail ? `: ${detail}` : ''}`)
    this.name = 'MicrosoftDraftError'
  }
}

export type MicrosoftDraftDeps = RecipientDomainDeps & {
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
  fetchImpl?: ConnectedMailDeps['fetchImpl']
  now?: () => Date
  signaturePersonName?: ConnectedMailDeps['signaturePersonName']
  /** Trusted server permission boundary; never supplied by a draft body. */
  authorizeDispatch?: <T>(operation: () => Promise<T>) => Promise<T>
}

export type MicrosoftDraftActionRecord = {
  id: string
  providerDraftId: string | null
  providerThreadId: string | null
  revision: number
  state: 'creating' | 'draft' | 'updating' | 'update_unknown' | 'sending' | 'dispatching' | 'delivery_unknown' | 'sent' | 'discarded'
  contentFingerprint: string
  connectionId: string
  ownerUserId: string
  sendAfter: Date | null
}

export const toMicrosoftRecord = (row: Omit<MicrosoftDraftActionRecord, 'state'> & { state: string }) => ({
  id: row.id,
  providerDraftId: row.providerDraftId,
  providerThreadId: row.providerThreadId,
  revision: row.revision,
  state: row.state as MicrosoftDraftActionRecord['state'],
  contentFingerprint: row.contentFingerprint,
  connectionId: row.connectionId,
  ownerUserId: row.ownerUserId,
  sendAfter: row.sendAfter,
})

export const loadMicrosoftDraftCredential = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    /** Absent only for follow-up work on a draft already bound to its account. */
    teamId?: string
    userId: string
    connectionId?: string
    capabilityId: MicrosoftCapabilityId
  },
  deps: MicrosoftDraftDeps,
) => {
  const teamId = input.teamId ?? (input.connectionId
    ? (await prisma.commsConnection.findUnique({ where: { id: input.connectionId }, select: { teamId: true } }))?.teamId
    : undefined)
  try {
    return await loadUserMicrosoftCommsCredential(prisma, {
      organizationId: input.organizationId,
      teamId: teamId ?? NO_SELECTED_TEAM_ID,
      userId: input.userId,
      capabilityId: input.capabilityId,
      ...(input.connectionId ? { connectionId: input.connectionId } : {}),
      encryptionSecret: deps.encryptionSecret,
    })
  } catch (error) {
    if (!(error instanceof CommsCredentialCoordinatorError)) throw error
    if (error.code === 'SCOPE_MISSING' || error.code === 'CAPABILITY_BLOCKED'
      || error.code === 'NEEDS_REAUTHORIZATION' || error.code === 'AMBIGUOUS_ACCOUNT') {
      throw new MicrosoftDraftError(error.code)
    }
    throw new MicrosoftDraftError('MICROSOFT_NOT_CONNECTED')
  }
}

export const draftClient = (deps: MicrosoftDraftDeps): MicrosoftGraphClient => microsoftClient(deps)

type Recipient = { emailAddress?: { address?: string } }

export type MicrosoftDraftContent = {
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  body: string
  bodyFormat: 'text' | 'html'
  threadId: string
  attachments: { id: string; filename: string; contentType: string; sizeBytes: number; inline: boolean }[]
}

const addresses = (values: Recipient[] | undefined): string[] =>
  (values ?? []).map((value) => value.emailAddress?.address?.toLowerCase() ?? '').filter(Boolean).sort()

/** The draft as Outlook holds it now, which may differ from what was written to it. */
export const readLiveMicrosoftDraft = async (
  client: MicrosoftGraphClient,
  accessToken: string,
  draftId: string,
): Promise<MicrosoftDraftContent> => {
  const base = `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(draftId)}`
  const headers = { Prefer: 'IdType="ImmutableId"' }
  const message = await client.mailRequest<{
    isDraft?: boolean; conversationId?: string; subject?: string
    body?: { contentType?: string; content?: string }
    toRecipients?: Recipient[]; ccRecipients?: Recipient[]; bccRecipients?: Recipient[]
  }>(accessToken, 'drafts.read',
    `${base}?$select=isDraft,conversationId,subject,body,toRecipients,ccRecipients,bccRecipients`, { headers })
  if (!message.isDraft) throw new MicrosoftDraftError('DRAFT_NOT_SENDABLE', 'this message is no longer a draft')
  const files = await client.mailRequest<{
    value?: { id?: string; name?: string; contentType?: string; size?: number; isInline?: boolean }[]
    '@odata.nextLink'?: string
  }>(accessToken, 'drafts.attachments', `${base}/attachments?$select=id,name,contentType,size,isInline&$top=100`,
    { headers })
  if (files['@odata.nextLink']) throw new MicrosoftDraftError('DRAFT_NOT_SENDABLE', 'too many attachments')
  return {
    to: addresses(message.toRecipients),
    cc: addresses(message.ccRecipients),
    bcc: addresses(message.bccRecipients),
    subject: message.subject ?? '',
    body: message.body?.content ?? '',
    bodyFormat: message.body?.contentType?.toLowerCase() === 'html' ? 'html' : 'text',
    threadId: message.conversationId ?? '',
    attachments: (files.value ?? []).map((file) => ({
      id: file.id ?? '', filename: file.name ?? '', contentType: file.contentType ?? '',
      sizeBytes: file.size ?? 0, inline: file.isInline === true,
    })).sort((left, right) => left.id.localeCompare(right.id)),
  }
}

/**
 * Two hashes: what was asked for, which an idempotent replay must repeat, and
 * what Outlook holds, which a send must still find. Exchange rewrites HTML, so
 * neither can stand in for the other.
 */
export const requestFingerprint = (message: MicrosoftMailComposeInput): string =>
  canonicalMicrosoftDraftFingerprint(message)

export const draftFingerprint = (request: string, live: MicrosoftDraftContent): string =>
  `${request}.${createHash('sha256').update(JSON.stringify(live)).digest('hex')}`

export const requestPartOf = (fingerprint: string): string => fingerprint.split('.')[0]!

export const isLiveDraftUnchanged = (fingerprint: string, live: MicrosoftDraftContent): boolean =>
  draftFingerprint(requestPartOf(fingerprint), live) === fingerprint

export const isMissingDraft = (error: unknown): boolean =>
  error instanceof MicrosoftApiError && error.status === 404
