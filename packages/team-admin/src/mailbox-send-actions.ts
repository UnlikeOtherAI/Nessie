import { hasEmailBodyMedia } from './email-body-media.js'
import { captureNodeFault } from '@nessie/error-reporting/node'
import { createHash, randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import {
  buildOutboundMime,
  normalizeOutboundAddress,
  type OutboundAttachment,
  type OutboundInlineImage,
} from '@nessie/agent-mail'
import { canonicalDraftFingerprintInput } from '@nessie/comms-google'
import type { ConnectedMailboxSendInput, SignatureInlineImage } from '@nessie/schemas'

import {
  ConnectedMailError,
  mailboxForActor,
  type Actor,
  type ConnectedMailDeps,
  type ConnectedMailSendDeps,
} from './connected-mail.js'
import {
  MailboxCredentialMissingError,
  mailboxEndpointsFor,
  type MailboxConnectionRow,
} from './mailbox-connection-endpoints.js'
import { markMailboxNeedsReauthorization } from './mailbox-connection-access.js'
import { isPrivateMailboxOwnershipCurrent } from './private-mailbox-transfer.js'
import { signOutgoingMail } from './email-signature.js'
import { loadSignatureInlineImages } from './email-signature-inline-images.js'
import { ringMailDelivery } from './mail-delivery-alerts.js'
import { holdMailboxSend } from './mailbox-held-sends.js'
import { requireCommsDispatchClaim, type MailboxSendActionInput } from './mailbox-send-claim.js'
import { NO_FAILURE } from './mailbox-send-settlement.js'
import { attemptMailboxSend } from './mailbox-send-transport.js'
import { requireDeliverableRecipients } from './recipient-domains.js'
import { signRichMail } from './rich-mail-body.js'

export type { MailboxSendActionInput } from './mailbox-send-claim.js'

/**
 * The words, and — only when there are any — each attached file's name, type and bytes. The reply's chain
 * follows from `inReplyTo`, so it is left out: the same email read again keeps its fingerprint.
 */
export const mailboxSendFingerprint = (
  { to, cc, bcc, subject, body, inReplyTo }: Omit<ConnectedMailboxSendInput, 'idempotencyKey'>,
  attachments: readonly OutboundAttachment[] = [],
  html?: string,
  inlineImages: readonly SignatureInlineImage[] = [],
  listUnsubscribe?: { url: string },
): string => {
  const hash = createHash('sha256').update(canonicalDraftFingerprintInput({ to, cc, bcc, subject, body, inReplyTo }))
  // Only a signed send has an HTML part, so an unsigned send keeps its old fingerprint.
  if (html !== undefined) hash.update(`\0html\0${html}`)
  // Likewise only a marketing email has a one-click unsubscribe header.
  if (listUnsubscribe) hash.update(`\0unsubscribe\0${listUnsubscribe.url}`)
  // The HTML names each picture by cid; the attachment behind it is immutable, so its bytes need no hash.
  if (inlineImages.length) hash.update(`\0inline\0${JSON.stringify(inlineImages)}`)
  for (const attachment of attachments) {
    hash.update(`\0${attachment.filename}\0${attachment.contentType}\0`)
      .update(createHash('sha256').update(attachment.content).digest('hex'))
  }
  return hash.digest('hex')
}

const normalizeMailboxRecipients = (values: string[] | undefined): string[] | undefined => {
  if (!values) return undefined
  const normalized = values.map((value) => normalizeOutboundAddress(value))
  if (normalized.some((value) => !value)) throw new ConnectedMailError('INVALID_RECIPIENT')
  return normalized as string[]
}

const prepareMailboxSend = (input: ConnectedMailboxSendInput): ConnectedMailboxSendInput => {
  const prepared = {
    ...input,
    bcc: normalizeMailboxRecipients(input.bcc),
    cc: normalizeMailboxRecipients(input.cc),
    to: normalizeMailboxRecipients(input.to) ?? [],
  }
  if (prepared.to.length === 0) throw new ConnectedMailError('INVALID_RECIPIENT')
  return prepared
}

const preflightMailboxMime = (
  connection: MailboxConnectionRow,
  mail: ConnectedMailboxSendInput,
  messageId: string,
  html?: string,
  inlineImages: OutboundInlineImage[] = [],
  listUnsubscribe?: { url: string },
): void => {
  try {
    buildOutboundMime({
      bcc: mail.bcc, cc: mail.cc, fromAddress: connection.address,
      inReplyTo: mail.inReplyTo, messageId,
      references: mail.references,
      subject: mail.subject, text: mail.body, to: mail.to, ...(html !== undefined ? { html } : {}),
      ...(inlineImages.length ? { inlineImages } : {}),
      ...(listUnsubscribe ? { listUnsubscribe } : {}),
    })
  } catch {
    throw new ConnectedMailError('INVALID_RECIPIENT')
  }
}

/** Abandoned SMTP claims are ambiguous, and must never become sendable again. */
export const MAILBOX_SEND_STALE_CLAIM_WINDOW_MS = 2 * 60 * 1000

const reportSmtpSettlementFailure = (error: unknown): never => {
  captureNodeFault(error, { component: 'team-admin', phase: 'smtp', faultCode: 'smtp_settlement_failed' })
  throw error
}

export const resolveStaleMailboxSendDispatches = async (
  prisma: PrismaClient,
  deps: { now?: () => Date } = {},
): Promise<Array<{ id: string; organizationId: string }>> => {
  const now = deps.now?.() ?? new Date()
  const staleAt = new Date(now.getTime() - MAILBOX_SEND_STALE_CLAIM_WINDOW_MS)
  const candidates = await prisma.mailboxSendAction.findMany({
    where: { state: 'dispatching', claimedAt: { lt: staleAt } },
    orderBy: { claimedAt: 'asc' },
    select: {
      claimedAt: true, clientRequestId: true, connectionId: true, id: true, organizationId: true, ownerUserId: true,
    },
    take: 50,
  })
  const settled: typeof candidates = []
  for (const candidate of candidates) {
    // Together: a settled action is never looked at again, so its sender has to be told with it.
    const moved = await prisma.$transaction(async (tx) => {
      const { count } = await tx.mailboxSendAction.updateMany({
        where: { id: candidate.id, state: 'dispatching', claimedAt: { lt: staleAt } },
        data: { state: 'delivery_unknown', claimedAt: null, heldCiphertext: null },
      })
      if (count === 1) {
        await ringMailDelivery(tx, candidate, [{ outcome: 'unknown', recipient: null, reason: null }],
          { source: 'mailbox', attemptAt: candidate.claimedAt ?? staleAt })
      }
      return count === 1
    }).catch(reportSmtpSettlementFailure)
    if (moved) settled.push(candidate)
  }
  if (settled.length > 0) {
    captureNodeFault(new Error('Stale SMTP send claims transitioned to unknown'), {
      component: 'team-admin', phase: 'smtp', faultCode: 'aged_delivery_unknown',
    })
  }
  return settled
}

export type MailboxSendActionResult = {
  actionId: string
  messageId: string
  /** `held` and `cancelled` occur only for a send that asked for an Undo window. */
  status: 'dispatching' | 'sent' | 'held' | 'cancelled'
  sendAfter?: Date
  replayed?: boolean
}

export const dispatchMailboxSendAction = async (
  prisma: PrismaClient,
  input: MailboxSendActionInput,
  deps: ConnectedMailDeps,
): Promise<MailboxSendActionResult> => {
  if (!await isPrivateMailboxOwnershipCurrent(prisma, input.connection)) throw new ConnectedMailError('NOT_FOUND')
  await requireCommsDispatchClaim(prisma, input)
  const mail = prepareMailboxSend(input.mail)
  const fingerprint = mailboxSendFingerprint(mail, input.attachments, input.html, input.inlineImages,
    input.listUnsubscribe)
  const replay = { clientRequestId: input.clientRequestId, connectionId: input.connection.id }
  if (deps.recipientDomainDns && await prisma.mailboxSendAction.count({ where: replay }) === 0) {
    await requireDeliverableRecipients(deps, mail, input.connection.address)
  }
  const id = randomUUID()
  const domain = input.connection.address.split('@')[1]?.toLowerCase() ?? 'localhost'
  const messageId = `nessie-${id}@${domain}`
  // Read before anything is claimed: a picture that cannot be read refuses the send while it is still `ready`.
  const inlineImages = await loadSignatureInlineImages(deps.files, { organizationId: input.organizationId,
    html: input.html, images: input.inlineImages, db: prisma })
  preflightMailboxMime(input.connection, mail, messageId, input.html, inlineImages, input.listUnsubscribe)
  const action = await prisma.mailboxSendAction.upsert({
    where: {
      connectionId_clientRequestId: {
        connectionId: input.connection.id, clientRequestId: input.clientRequestId,
      },
    },
    create: {
      id, organizationId: input.organizationId, ownerUserId: input.ownerUserId,
      connectionId: input.connection.id, clientRequestId: input.clientRequestId,
      sourceRevision: input.connection.ownerUserId ? input.connection.ownershipRevision : null,
      contentFingerprint: fingerprint, messageId,
    },
    update: {},
    // Never the sealed messages: either may be as large as the email with its files.
    select: { id: true, clientRequestId: true, connectionId: true, contentFingerprint: true, messageId: true,
      organizationId: true, ownerUserId: true, sendAfter: true, sourceRevision: true, state: true },
  })
  if (action.ownerUserId !== input.ownerUserId) throw new ConnectedMailError('NOT_FOUND')
  if (action.state === 'delivery_unknown') {
    throw new ConnectedMailError('DELIVERY_UNKNOWN', action.id)
  }
  if (action.contentFingerprint !== fingerprint) {
    if (action.state === 'sent' || action.state === 'cancelled' || action.state === 'held') {
      throw new ConnectedMailError('STALE_CURSOR', action.id)
    }
    throw new ConnectedMailError('DELIVERY_UNKNOWN', action.id)
  }
  if (action.state === 'dispatching') {
    // An overlapping request sees the live claim, not a stale process. It
    // must neither dial SMTP again nor convert a potentially successful send
    // to unknown; the two-minute sweep owns that terminal transition.
    return { status: 'dispatching', actionId: action.id, messageId: action.messageId, replayed: true }
  }
  if (action.state === 'sent') {
    return { status: 'sent', actionId: action.id, messageId: action.messageId, replayed: true }
  }
  // A replay of a held or undone send never becomes a second one.
  if (action.state === 'cancelled') {
    return { status: 'cancelled', actionId: action.id, messageId: action.messageId, replayed: true }
  }
  if (action.state === 'held') {
    return { status: 'held', actionId: action.id, messageId: action.messageId, replayed: true,
      ...(action.sendAfter ? { sendAfter: action.sendAfter } : {}) }
  }
  if (action.sourceRevision !== null && action.sourceRevision !== input.connection.ownershipRevision) {
    throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
  }
  if (input.holdMs && input.holdMs > 0 && !input.commsDispatch && !input.retainAcceptance && !deps.authorizeDispatch) {
    const sendAfter = await holdMailboxSend(prisma, { ...input, mail, inlineImages, actionId: action.id,
      holdMs: input.holdMs }, deps)
    return { status: 'held', actionId: action.id, messageId: action.messageId, sendAfter }
  }
  const claimedAt = new Date()
  const claimed = await prisma.mailboxSendAction.updateMany({
    where: { id: action.id, state: 'ready' }, data: { state: 'dispatching', claimedAt, ...NO_FAILURE },
  })
  if (claimed.count !== 1) throw new ConnectedMailError('DELIVERY_UNKNOWN', action.id)
  let endpoints
  try {
    endpoints = await mailboxEndpointsFor(prisma, input.connection, deps.encryptionSecret)
  } catch (error) {
    if (error instanceof MailboxCredentialMissingError) {
      await prisma.mailboxSendAction.updateMany({
        where: { id: action.id, state: 'dispatching', claimedAt }, data: { state: 'ready', claimedAt: null },
      }).catch(reportSmtpSettlementFailure)
      await markMailboxNeedsReauthorization(prisma, input.connection.id, input.connection)
      throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
    }
    throw error
  }
  // The durable stream claim is the send boundary. A takeover or a newly
  // arrived message may advance the fence while credentials are resolving.
  try {
    await requireCommsDispatchClaim(prisma, input, action.messageId)
    if (input.connection.ownerUserId) await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id = ${input.connection.id}::uuid FOR UPDATE`
      const current = await tx.mailboxConnection.findFirst({ where: {
        id: input.connection.id, organizationId: input.organizationId, teamId: null, status: 'active',
        ownerUserId: input.ownerUserId, ownershipRevision: input.connection.ownershipRevision,
      }, select: { id: true } })
      if (!current) throw new ConnectedMailError('NOT_FOUND')
    })
  } catch (error) {
    await prisma.mailboxSendAction.updateMany({
      where: { id: action.id, state: 'dispatching', claimedAt },
      data: { state: 'ready', claimedAt: null },
    }).catch(reportSmtpSettlementFailure)
    throw error
  }
  const attempt = await attemptMailboxSend(prisma, {
    action, claimedAt, connection: input.connection, endpoints, mail, html: input.html, inlineImages,
    attachments: input.attachments, listUnsubscribe: input.listUnsubscribe,
    autoSubmitted: input.automaticReply === true || input.commsDispatch?.author?.kind === 'agent',
    retainAcceptance: input.retainAcceptance,
  }, deps)
  if (attempt.state !== 'sent') throw attempt.error
  return { status: 'sent', actionId: action.id, messageId: action.messageId }
}

export const sendConnectedMailboxMail = async (
  prisma: PrismaClient,
  actor: Actor,
  accountId: string,
  input: ConnectedMailboxSendInput,
  deps: ConnectedMailSendDeps,
  commsDispatch?: MailboxSendActionInput['commsDispatch'],
  attachments?: readonly OutboundAttachment[],
  prepareBodyMedia?: () => Promise<void>,
): Promise<MailboxSendActionResult> => {
  const connection = await mailboxForActor(prisma, actor, accountId)
  const rich = input.format === 'rich'
  if (!rich && prepareBodyMedia && hasEmailBodyMedia(input.body) && !await prisma.mailboxSendAction.findUnique({
    where: { connectionId_clientRequestId: { connectionId: connection.id, clientRequestId: input.idempotencyKey } },
    select: { id: true },
  })) await prepareBodyMedia()
  // A person's send: the mailbox's signature switch, or this email's own choice.
  const signature = { organizationId: actor.organizationId, kind: 'mailbox' as const,
    mailboxId: connection.id, address: connection.address, teamId: actor.teamId,
    personName: deps.signaturePersonName,
    author: { kind: 'person' as const, userId: actor.userId, include: input.includeSignature }, body: input.body }
  const signed = rich
    ? await signRichMail(prisma, { ...signature, inlinePictures: true })
    : await signOutgoingMail(prisma, { ...signature, documentLinks: deps.emailDocumentLinks,
      mediaAuthority: deps.emailMediaAuthority ?? 'refuse' })
  return dispatchMailboxSendAction(prisma, {
    clientRequestId: input.idempotencyKey, connection, mail: { ...input, body: signed.text }, html: signed.html,
    inlineImages: signed.inlineImages, organizationId: actor.organizationId, ownerUserId: actor.userId,
    commsDispatch, attachments, holdMs: input.holdMs, holdActor: actor,
  }, deps)
}
