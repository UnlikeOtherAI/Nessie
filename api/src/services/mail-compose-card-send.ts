import { emailPictureAuthorityForPerson } from '@nessie/dashboard'
import { createApiEmailDocumentLinks, emailMediaPersonForRequest, prepareActorEmailMedia } from './email-media.js'
import { isDeepStrictEqual } from 'node:util'
import { selectedTeamIdOf } from '@nessie/db'
import {
  ConnectedMailComposeInputSchema, MailComposeCardRecordSchema, parseThreadId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { ImapError, normalizeMessageId, readMailboxMessage } from '@nessie/agent-mail'
import {
  composeDraftForUser, ConnectedMailError, GmailDraftError, listConnectedMailAccounts,
  mailboxDialOptions, mailboxEndpointsFor, mailboxForActor, sendConnectedMailboxMail, sendDraftForUser,
  requireDeliverableRecipients, signaturePersonName, UndeliverableRecipientError,
  type ConnectedMailDeps,
} from '@nessie/team-admin'
import type { LoadedAgentCard } from './agent-cards.js'
import { toInputJson } from '../db/prisma-json.js'
import { emitAuditEvent } from './audit.js'
import type { RouteDeps } from '../routes/types.js'

export class MailComposeCardSendError extends Error {
  constructor(readonly code: 'CARD_NOT_OPEN' | 'CARD_INVALID_VALUES' | 'MAIL_SEND_PENDING' | 'MAIL_SEND_UNAVAILABLE') {
    super(code === 'CARD_INVALID_VALUES' ? 'Check the email recipients and message.'
      : code === 'MAIL_SEND_PENDING' ? 'This email is being sent. Try again to check its delivery.'
        : code === 'CARD_NOT_OPEN' ? 'This email form is no longer open.' : 'This email account is unavailable.')
  }
}

const recipients = (value: unknown): string[] => typeof value === 'string'
  ? value.split(',').map((part) => part.trim()).filter(Boolean) : []

/** Human authority is for the submitted form, with immutable server account/reply references. */
export const sendMailComposeCard = async (
  deps: Pick<RouteDeps, 'prisma' | 'encryptionKeyRing' | 'fileService' | 'realtimeHub' | 'buildChannelRealtimeScopes'>
    & Partial<Pick<RouteDeps, 'personDisplays' | 'recipientDomainDns'>>
    & { authSecret?: string; config?: RouteDeps['config'] },
  card: LoadedAgentCard,
  actorContext: AuthorizedActionContext,
  values: Record<string, unknown>,
  transport: Pick<ConnectedMailDeps, 'fetchImpl' | 'sendMailbox'> = {},
): Promise<void> => {
  const record = MailComposeCardRecordSchema.safeParse(card.mailCompose)
  if (!record.success || actorContext.actor.actorType !== 'user'
    || actorContext.actionContext.agentCredentialId || card.waitRunId) {
    throw new MailComposeCardSendError('MAIL_SEND_UNAVAILABLE')
  }
  const actor = { organizationId: actorContext.tenant.organizationId,
    teamId: selectedTeamIdOf(actorContext.tenant), userId: actorContext.actor.actorId,
    uoaTeamRoles: actorContext.actionContext.uoaTeamRoles }
  const accounts = await listConnectedMailAccounts(deps.prisma, actor)
  if (!accounts.some((account) => account.id === record.data.accountId
    && account.source === record.data.source && account.canSend)) throw new MailComposeCardSendError('MAIL_SEND_UNAVAILABLE')
  const parsed = ConnectedMailComposeInputSchema.safeParse({
    to: recipients(values.to), cc: recipients(values.cc), bcc: recipients(values.bcc),
    subject: values.subject, body: values.body,
    providerThreadId: record.data.source === 'gmail' ? record.data.threadId : undefined,
    inReplyTo: record.data.inReplyTo,
  })
  if (!parsed.success) throw new MailComposeCardSendError('CARD_INVALID_VALUES')
  const mail = parsed.data
  // Asked before the form is frozen, so its sender can still correct the address.
  if (!card.resolvedActionKey) {
    const from = accounts.find((account) => account.id === record.data.accountId)?.address ?? ''
    await requireDeliverableRecipients(deps, mail, from).catch((error: unknown) => {
      throw error instanceof UndeliverableRecipientError ? new MailComposeCardSendError('CARD_INVALID_VALUES') : error
    })
  }
  if (record.data.source === 'mailbox' && !card.resolvedActionKey) await prepareActorEmailMedia(
    { ...deps, publicAssetUrl: deps.config?.storage?.publicAssetUrl }, actorContext, mail.body,
    emailMediaPersonForRequest(actorContext))
  const frozenValues = JSON.parse(JSON.stringify(mail)) as Record<string, unknown>
  // Freeze the exact human submission before provider I/O. A lost response can
  // replay the same durable action; an edited retry cannot reuse its send key.
  await deps.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM agent_cards WHERE id = ${card.id}::uuid FOR UPDATE`
    const current = await tx.agentCard.findUnique({ where: { id: card.id } })
    if (!current || current.status === 'cancelled' || current.status === 'expired'
      || (current.expiresAt && current.expiresAt <= new Date())
      || (current.resolvedActionKey && current.resolvedActionKey !== 'send')) {
      throw new MailComposeCardSendError('CARD_NOT_OPEN')
    }
    if (current.resolvedActionKey === 'send') {
      if (current.resolvedByUserId !== actor.userId
        || !isDeepStrictEqual(current.resolutionValues, frozenValues)) {
        throw new MailComposeCardSendError('CARD_NOT_OPEN')
      }
      return
    }
    await tx.agentCard.update({ where: { id: card.id }, data: {
      resolutionValues: toInputJson(frozenValues), resolvedActionKey: 'send', resolvedByUserId: actor.userId,
    } })
    await emitAuditEvent(tx, { action: 'agent_card.email_send_requested', actorContext, outcome: 'success',
      resourceType: 'agent_card', resourceId: card.id, metadata: { source: record.data.source } })
  })
  const serviceDeps = { encryptionSecret: deps.encryptionKeyRing, files: deps.fileService,
    threadTokenSecret: deps.authSecret, emailDocumentLinks: createApiEmailDocumentLinks(),
    emailMediaAuthority: emailPictureAuthorityForPerson(deps.prisma, actorContext, actor.teamId),
    signaturePersonName: signaturePersonName(deps.prisma, actorContext, deps.personDisplays), ...transport }
  if (record.data.source === 'mailbox') {
    const connection = await mailboxForActor(deps.prisma, actor, record.data.accountId)
    if (record.data.inReplyToUid) {
      const original = await readMailboxMessage(
        await mailboxEndpointsFor(deps.prisma, connection, deps.encryptionKeyRing),
        { uid: record.data.inReplyToUid, folder: record.data.folder, uidValidity: record.data.uidValidity },
        mailboxDialOptions(deps.authSecret),
      )
      if (!original?.messageId || (mail.inReplyTo
        && normalizeMessageId(original.messageId) !== normalizeMessageId(mail.inReplyTo))) {
        throw new MailComposeCardSendError('MAIL_SEND_UNAVAILABLE')
      }
      mail.inReplyTo = original.messageId
      mail.references = original.replyReferences
    }
    const result = await sendConnectedMailboxMail(deps.prisma, actor, record.data.accountId,
      { ...mail, folder: record.data.folder, idempotencyKey: card.id }, serviceDeps)
    if (result.status !== 'sent') throw new MailComposeCardSendError('MAIL_SEND_PENDING')
  } else {
    const known = await deps.prisma.gmailDraftAction.findUnique({ where: {
      connectionId_clientRequestId: { connectionId: record.data.accountId, clientRequestId: card.id },
    } })
    if (known && (known.organizationId !== actor.organizationId || known.ownerUserId !== actor.userId)) {
      throw new MailComposeCardSendError('MAIL_SEND_UNAVAILABLE')
    }
    if (!known || (known.state !== 'sent' && !(known.state === 'sending' && known.sendAfter))) {
      const draft = known ?? await composeDraftForUser(deps.prisma, {
        ...actor, connectionId: record.data.accountId, idempotencyKey: card.id,
        providerThreadId: mail.providerThreadId, message: { ...mail,
          ...(mail.inReplyTo ? { references: [mail.inReplyTo] } : {}) },
      }, serviceDeps)
      await sendDraftForUser(deps.prisma, { ...actor, connectionId: record.data.accountId,
        draftActionId: draft.id, expectedFingerprint: draft.contentFingerprint,
        holdMs: Number(process.env.NESSIE_GMAIL_UNDO_WINDOW_MS ?? 15_000),
      }, serviceDeps)
    }
  }
  await deps.prisma.$transaction(async (tx) => {
    const settled = await tx.agentCard.updateMany({ where: { id: card.id, status: 'open', resolvedActionKey: 'send' },
      data: { status: 'resolved', resolvedAt: new Date() } })
    if (settled.count) await emitAuditEvent(tx, { action: 'agent_card.email_sent', actorContext, outcome: 'success',
      resourceType: 'agent_card', resourceId: card.id, metadata: { source: record.data.source } })
  })
  await Promise.resolve().then(() => deps.realtimeHub.publishWs(deps.buildChannelRealtimeScopes({
    channelId: card.channelId, organizationId: card.organizationId,
    systemChannelType: card.channel.systemChannelType, visibility: card.channel.visibility,
  }), { event: 'card.updated', data: { cardId: card.id, messageId: card.messageId,
    status: 'resolved', threadId: parseThreadId(card.threadId) } })).catch(() => undefined)
}

export const mailComposeSendFailure = (error: unknown): MailComposeCardSendError | null =>
  error instanceof MailComposeCardSendError ? error
    : error instanceof ConnectedMailError || error instanceof GmailDraftError || error instanceof ImapError ? new MailComposeCardSendError('MAIL_SEND_UNAVAILABLE') : null
