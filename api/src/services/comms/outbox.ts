import { emailPictureAuthorityForPerson } from '@nessie/dashboard'
import type { EmailDocumentLinks } from '@nessie/team-admin/email-document-links'
import { EmailMediaError, hasEmailBodyMedia } from '@nessie/team-admin/email-media'
import { createApiEmailDocumentLinks, prepareActorEmailMedia, type EmailMediaPerson } from '../email-media.js'
import type { AuthorizedActionContext, OutboxItem, OutboxItemSchedule, OutboxItemUpdate,
  OutboxListQuery, OutboxSendAllInput, OutboxSendAllResult } from '@nessie/schemas'
import {
  admitOutboxMediaPublication,
  admitOutboxScheduleMediaPublication,
  claimOutboxItemForSend,
  loadOutboxItem,
  outboxAnswerableItems,
  OutboxError,
  outboxItemPeople,
  outboxSeenItemIds,
  resolveOutboxFollowupAnchor,
  outboxItemView,
  outboxMessageFor,
  requireOutboxRevision,
  requireOutboxStatus,
  outboxSendableEndpoints,
  admitOutboxEmailSender,
  outboxSenderIdFor,
  readOutboxPage,
  scheduleOutboxItem,
  scheduleOutboxSendAll,
  sendOutboxClaim,
  settleOutboxSend,
  signaturePersonName,
  type CommsSmsRuntime,
  type ConnectedMailDeps,
  type OutboxItemRow,
  type OutboxPersonNames,
  type OutboxScope,
} from '@nessie/team-admin'

import type { RouteDeps } from '../../routes/types.js'
import { maySendFromCommsEndpoint } from './channel-sender.js'
import { loadCommsConversationAccess } from './access.js'
import { humanSmsPrepaid } from './sms-send.js'

/**
 * Clients â€º Outbox for a signed-in person (docs/standards/clients-outbox.md).
 * The rules are the `@nessie/team-admin` functions; this adds what only a live
 * request has: the people directory that names who answered, and the
 * person's own session to send as â€” the same standing the Inbox's new
 * message checks.
 */

export type OutboxDeps = Pick<RouteDeps, 'authSecret' | 'encryptionKeyRing' | 'fileService' | 'personDisplays'
  | 'prisma' | 'uoaAssuranceResolver' | 'uoaIdentityDirectory'> & {
  sms: CommsSmsRuntime | null
  publicAssetUrl?: string | null
  sendMailbox?: ConnectedMailDeps['sendMailbox']
  emailDocumentLinks?: Pick<EmailDocumentLinks, 'findActive' | 'describe'>
    & Partial<Pick<EmailDocumentLinks, 'ensureForPerson'>>
}

type OutboxViewDeps = Pick<OutboxDeps, 'personDisplays' | 'prisma'>

export const readOutboxItems = async (
  deps: OutboxViewDeps, actor: AuthorizedActionContext, scope: OutboxScope, query: OutboxListQuery,
) => {
  if (query.lifecycle && !await deps.prisma.team.count({
    where: { id: scope.teamId, project: { organizationId: scope.organizationId },
      salesLifecycleReadyAt: { not: null } },
  })) return { code: 'LIFECYCLE_UNAVAILABLE', error: 'Lifecycle grouping is unavailable', status: 503 } as const
  const page = await readOutboxPage(deps.prisma, scope, query)
  if (!page) return { code: 'VALIDATION_ERROR', error: 'Invalid Outbox cursor', status: 400 } as const
  const { rows, truncated, nextCursor } = page
  return { items: await outboxItemViews(deps, actor, scope, rows), truncated, nextCursor }
}

/** Names are display data from the people directory; one it cannot give is shown as nobody in particular. */
const personNames = async (
  deps: Pick<OutboxDeps, 'personDisplays' | 'prisma'>, actor: AuthorizedActionContext, scope: OutboxScope,
  userIds: readonly string[],
): Promise<OutboxPersonNames> => {
  if (userIds.length === 0) return new Map()
  try {
    const people = await deps.personDisplays.resolve(deps.prisma, { identity: actor.actionContext.uoaIdentity,
      organizationId: scope.organizationId, teamId: scope.teamId, userIds })
    return new Map(people.map((person) => [person.userId, person.displayName]))
  } catch {
    return new Map()
  }
}

export const outboxItemViews = async (
  deps: OutboxViewDeps, actor: AuthorizedActionContext, scope: OutboxScope,
  rows: readonly OutboxItemRow[],
): Promise<OutboxItem[]> => {
  const senderIds = [...new Set(rows.map((row) => row.emailSenderEndpointId ?? row.endpointId))]
  const [sendable, answerable, names, senders, seen] = await Promise.all([
    outboxSendableEndpoints(deps.prisma, scope, rows.map((row) => outboxSenderIdFor(row))),
    outboxAnswerableItems(deps.prisma, scope, rows.map((row) => row.id)),
    personNames(deps, actor, scope, outboxItemPeople(rows)),
    deps.prisma.commsEndpoint.findMany({ where: { id: { in: senderIds }, organizationId: scope.organizationId },
      select: { id: true, audience: true, personalOwnerUserId: true } }),
    outboxSeenItemIds(deps.prisma, scope.userId, rows),
  ])
  const audiences = new Map(senders.flatMap(sender => sender.audience && (sender.audience !== 'personal'
    || sender.personalOwnerUserId === scope.userId) ? [[sender.id, sender.audience] as const] : []))
  return rows.map((row) => outboxItemView(row, { answerable, audiences, names, seen, sendable }))
}

export const readOutboxItem = async (
  deps: OutboxViewDeps, actor: AuthorizedActionContext, scope: OutboxScope,
  id: string,
): Promise<OutboxItem> => {
  const row = await loadOutboxItem(deps.prisma, scope, id)
  const view = (await outboxItemViews(deps, actor, scope, [row]))[0]!
  const { followupConversationId, followupStreamId, channel } = row
  if (!followupConversationId || !followupStreamId || (channel !== 'email' && channel !== 'sms' && channel !== 'apple_business')
    || (row.status !== 'to_review' && row.status !== 'scheduled')) return view
  const access = await loadCommsConversationAccess(deps.prisma, actor, followupConversationId)
  if (!access) return view
  const anchor = await resolveOutboxFollowupAnchor(deps.prisma, {
    conversationId: followupConversationId, streamId: followupStreamId, channel,
  })
  const stale = anchor?.id !== row.followupAnchorMessageId
    || access.conversation.revision !== row.followupConversationRevision
    || access.conversation.sendFenceRevision !== row.followupSendFenceRevision
  return stale ? { ...view, staleFollowupConversationId: followupConversationId } : view
}

/** The person may send from the item's channel now: the Inbox's own check for a first message. */
const requireSender = async (deps: OutboxDeps, actor: AuthorizedActionContext, scope: OutboxScope,
  row: OutboxItemRow, message: OutboxItemUpdate['message']) => {
  const id = outboxSenderIdFor(row, message)
  if (row.channel === 'email') await deps.prisma.$transaction(tx => admitOutboxEmailSender(tx, scope, id))
  if (!(await outboxSendableEndpoints(deps.prisma, scope, [id])).has(id)
    || !await maySendFromCommsEndpoint(deps.prisma, actor, { id, teamId: scope.teamId }, deps.uoaIdentityDirectory)) {
    throw new OutboxError('OUTBOX_SENDER_UNAVAILABLE', 'You cannot send from this channel')
  }
}

/**
 * Send now, as the person pressing it, through the channel's own sender. A
 * message that did not leave comes back to To review with the reason, and the
 * answer is a refusal naming it.
 */
const admitOutboxSend = async (deps: OutboxDeps, actor: AuthorizedActionContext, scope: OutboxScope,
  id: string, input: OutboxItemUpdate, person?: EmailMediaPerson,
  schedule?: { now: Date; sendAt: Date }): Promise<void> => {
  const row = await loadOutboxItem(deps.prisma, scope, id)
  requireOutboxStatus(row, ['to_review', 'scheduled'])
  requireOutboxRevision(row, input.expectedRevision)
  if (row.channel === 'email' && !(await outboxAnswerableItems(deps.prisma, scope, [id])).has(id)) {
    throw new OutboxError('OUTBOX_NOT_AUTHORIZED', 'You cannot change this message')
  }
  await requireSender(deps, actor, scope, row, input.message)
  if (row.channel !== 'email') return
  const body = outboxMessageFor('email', input.message).body
  const beforePublish = hasEmailBodyMedia(body)
    ? () => deps.prisma.$transaction(tx => schedule
      ? admitOutboxScheduleMediaPublication(tx, scope, id, { ...input, actor, ...schedule })
      : admitOutboxMediaPublication(tx, scope, id, input))
    : undefined
  await prepareActorEmailMedia(deps, actor, body, person, beforePublish)
    .catch((error: unknown) => {
      if (!(error instanceof EmailMediaError)) throw error
      throw new OutboxError('OUTBOX_SEND_FAILED', error.message, { failure: 'media', refusals: error.refusals })
    })
}

export const sendOutboxItemNow = async (
  deps: OutboxDeps, actor: AuthorizedActionContext, scope: OutboxScope, id: string,
  input: OutboxItemUpdate, person?: EmailMediaPerson,
): Promise<OutboxItem> => {
  await admitOutboxSend(deps, actor, scope, id, input, person)
  const claim = await deps.prisma.$transaction((tx) => claimOutboxItemForSend(tx, scope, id, input))
  const authorize = () => maySendFromCommsEndpoint(deps.prisma, actor, { id: claim.endpointId, teamId: claim.teamId },
    deps.uoaIdentityDirectory)
  const answer = await sendOutboxClaim(deps.prisma, claim, {
    authorize,
    email: deps.authSecret ? { encryptionSecret: deps.encryptionKeyRing, files: deps.fileService,
      threadTokenSecret: deps.authSecret,
      sendMailbox: deps.sendMailbox,
      emailDocumentLinks: deps.emailDocumentLinks ?? createApiEmailDocumentLinks(),
      emailMediaAuthority: emailPictureAuthorityForPerson(deps.prisma, actor, scope.teamId),
      signaturePersonName: signaturePersonName(deps.prisma, actor, deps.personDisplays) } : null,
    sms: deps.sms ? { runtime: deps.sms, prepaid: () => humanSmsPrepaid(deps.prisma, deps.sms!, actor, claim.teamId,
      deps.uoaAssuranceResolver).catch(() => null) } : null,
  })
  const settled = await settleOutboxSend(deps.prisma, claim, answer)
  if (settled.status === 'to_review' || settled.status === 'scheduled') {
    throw new OutboxError('OUTBOX_SEND_FAILED', 'The message was not sent', { failure: settled.failure,
      ...(answer.kind === 'refused' && answer.refusals ? { refusals: answer.refusals } : {}) })
  }
  return readOutboxItem(deps, actor, scope, id)
}

/** Send later: the person's authority is captured now and re-admitted when the time comes. */
export const scheduleOutboxItemSend = async (
  deps: OutboxDeps, actor: AuthorizedActionContext, scope: OutboxScope, id: string, input: OutboxItemSchedule,
  now: Date = new Date(), person?: EmailMediaPerson,
): Promise<OutboxItem> => {
  const schedule = { now, sendAt: new Date(input.sendAt) }
  await admitOutboxSend(deps, actor, scope, id, input, person, schedule)
  await deps.prisma.$transaction((tx) => scheduleOutboxItem(tx, scope, id, { ...input, actor, ...schedule }))
  return readOutboxItem(deps, actor, scope, id)
}

/** Queue all eligible waiting/scheduled items for paced delivery without risking mailbox blacklisting. */
export const sendAllOutboxItems = async (
  deps: OutboxDeps,
  actor: AuthorizedActionContext,
  scope: OutboxScope,
  input: OutboxSendAllInput,
  person?: EmailMediaPerson,
): Promise<OutboxSendAllResult> => {
  const endpointAllowed = new Map<string, boolean>()
  const result = await scheduleOutboxSendAll(deps.prisma, scope, {
    ...input,
    actor,
    admitItem: async (row) => {
      let allowed = endpointAllowed.get(row.endpointId)
      if (allowed === undefined) {
        allowed = await maySendFromCommsEndpoint(
          deps.prisma, actor, { id: row.endpointId, teamId: scope.teamId }, deps.uoaIdentityDirectory,
        )
        endpointAllowed.set(row.endpointId, allowed)
      }
      if (!allowed) return false
      if (row.channel === 'email') {
        try {
          await prepareActorEmailMedia(deps, actor, row.body, person)
        } catch {
          return false
        }
      }
      return true
    },
  })
  return {
    queued: result.queued,
    skipped: result.skipped,
    pacing: result.pacing,
    estimatedSeconds: result.estimatedSeconds,
  }
}
