import type { AuthorizedActionContext, OutboxItem, OutboxItemSchedule, OutboxItemUpdate } from '@nessie/schemas'
import {
  claimOutboxItemForSend,
  loadOutboxItem,
  outboxAnswerableItems,
  OutboxError,
  outboxItemPeople,
  resolveOutboxFollowupAnchor,
  outboxItemView,
  outboxSendableEndpoints,
  outboxSenderIdFor,
  scheduleOutboxItem,
  sendOutboxClaim,
  settleOutboxSend,
  type CommsSmsRuntime,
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
  | 'prisma' | 'uoaAssuranceResolver' | 'uoaIdentityDirectory'> & { sms: CommsSmsRuntime | null }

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
  deps: Pick<OutboxDeps, 'personDisplays' | 'prisma'>, actor: AuthorizedActionContext, scope: OutboxScope,
  rows: readonly OutboxItemRow[],
): Promise<OutboxItem[]> => {
  const [sendable, answerable, names] = await Promise.all([
    outboxSendableEndpoints(deps.prisma, scope, rows.map((row) => outboxSenderIdFor(row))),
    outboxAnswerableItems(deps.prisma, scope, rows.map((row) => row.id)),
    personNames(deps, actor, scope, outboxItemPeople(rows)),
  ])
  return rows.map((row) => outboxItemView(row, { answerable, names, sendable }))
}

export const readOutboxItem = async (
  deps: Pick<OutboxDeps, 'personDisplays' | 'prisma'>, actor: AuthorizedActionContext, scope: OutboxScope,
  id: string,
): Promise<OutboxItem> => {
  const row = await loadOutboxItem(deps.prisma, scope, id)
  const view = (await outboxItemViews(deps, actor, scope, [row]))[0]!
  const { followupConversationId, followupStreamId, channel } = row
  if (!followupConversationId || !followupStreamId || (channel !== 'email' && channel !== 'sms')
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
export const sendOutboxItemNow = async (
  deps: OutboxDeps, actor: AuthorizedActionContext, scope: OutboxScope, id: string, input: OutboxItemUpdate,
): Promise<OutboxItem> => {
  await requireSender(deps, actor, scope, await loadOutboxItem(deps.prisma, scope, id), input.message)
  const claim = await deps.prisma.$transaction((tx) => claimOutboxItemForSend(tx, scope, id, input))
  const authorize = () => maySendFromCommsEndpoint(deps.prisma, actor, { id: claim.endpointId, teamId: claim.teamId },
    deps.uoaIdentityDirectory)
  const answer = await sendOutboxClaim(deps.prisma, claim, {
    authorize,
    email: deps.authSecret ? { encryptionSecret: deps.encryptionKeyRing, files: deps.fileService,
      threadTokenSecret: deps.authSecret } : null,
    sms: deps.sms ? { runtime: deps.sms, prepaid: () => humanSmsPrepaid(deps.prisma, deps.sms!, actor, claim.teamId,
      deps.uoaAssuranceResolver).catch(() => null) } : null,
  })
  const settled = await settleOutboxSend(deps.prisma, claim, answer)
  if (settled.status === 'to_review' || settled.status === 'scheduled') {
    throw new OutboxError('OUTBOX_SEND_FAILED', 'The message was not sent', { failure: settled.failure })
  }
  return readOutboxItem(deps, actor, scope, id)
}

/** Send later: the person's authority is captured now and re-admitted when the time comes. */
export const scheduleOutboxItemSend = async (
  deps: OutboxDeps, actor: AuthorizedActionContext, scope: OutboxScope, id: string, input: OutboxItemSchedule,
  now: Date = new Date(),
): Promise<OutboxItem> => {
  await requireSender(deps, actor, scope, await loadOutboxItem(deps.prisma, scope, id), input.message)
  await deps.prisma.$transaction((tx) => scheduleOutboxItem(tx, scope, id, { actor,
    expectedRevision: input.expectedRevision, message: input.message, now, sendAt: new Date(input.sendAt) }))
  return readOutboxItem(deps, actor, scope, id)
}
