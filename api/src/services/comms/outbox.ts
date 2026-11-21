import { emailPictureAuthorityForPerson } from '@nessie/dashboard'
import { inspectEmailBodyMedia } from '@nessie/team-admin/email-body-media'
import type { EmailDocumentLinks } from '@nessie/team-admin/email-document-links'
import { EmailMediaError, readEmailDocumentSpaces } from '@nessie/team-admin/email-media'
import { createApiEmailDocumentLinks, prepareActorEmailMedia, type EmailMediaPerson } from '../email-media.js'
import type { AuthorizedActionContext, OutboxItem, OutboxItemSchedule, OutboxItemUpdate } from '@nessie/schemas'
import {
  claimOutboxItemForSend,
  loadOutboxItem,
  outboxAnswerableItems,
  OutboxError,
  outboxItemPeople,
  outboxItemView,
  outboxMessageFor,
  requireOutboxRevision,
  requireOutboxStatus,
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
import { humanSmsPrepaid } from './sms-send.js'

/**
 * Clients › Outbox for a signed-in person (docs/standards/clients-outbox.md).
 * The rules are the `@nessie/team-admin` functions; this adds what only a live
 * request has: the people directory that names who answered, and the
 * person's own session to send as — the same standing the Inbox's new
 * message checks.
 */

export type OutboxDeps = Pick<RouteDeps, 'authSecret' | 'encryptionKeyRing' | 'fileService' | 'personDisplays'
  | 'prisma' | 'uoaAssuranceResolver' | 'uoaIdentityDirectory'> & {
  sms: CommsSmsRuntime | null
  publicAssetUrl?: string | null
  emailDocumentLinks?: Pick<EmailDocumentLinks, 'findActive' | 'describe'>
    & Partial<Pick<EmailDocumentLinks, 'ensureForPerson'>>
}

type OutboxViewDeps = Pick<OutboxDeps, 'personDisplays' | 'prisma' | 'emailDocumentLinks'>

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
  const [sendable, answerable, names] = await Promise.all([
    outboxSendableEndpoints(deps.prisma, scope, rows.map((row) => outboxSenderIdFor(row))),
    outboxAnswerableItems(deps.prisma, scope, rows.map((row) => row.id)),
    personNames(deps, actor, scope, outboxItemPeople(rows)),
  ])
  const byItem = new Map(rows.filter((row) => row.channel === 'email' && row.body.includes('['))
    .map((row) => [row.id, [...inspectEmailBodyMedia(row.body).documents.values()]] as const))
  const pageIds = [...new Set([...byItem.values()].flat().map(({ address }) => address.pageId))]
  const links = deps.emailDocumentLinks ?? createApiEmailDocumentLinks(deps.prisma)
  const spaces = pageIds.length && links ? await readEmailDocumentSpaces(deps.prisma, scope, pageIds)
    : new Map<string, string>()
  const descriptions = spaces.size
    ? await links?.describe(deps.prisma, { ...scope, pageIds: [...spaces.keys()] }) : null
  return rows.map((row) => outboxItemView(row, { answerable, names, sendable,
    documentShares: (byItem.get(row.id) ?? []).map(({ address, label }) => ({
      pageId: address.pageId,
      ...(spaces.get(address.pageId) === address.spaceId ? descriptions?.get(address.pageId) : undefined)
        ?? { title: label, state: 'unavailable' },
    })),
  }))
}

export const readOutboxItem = async (
  deps: OutboxViewDeps, actor: AuthorizedActionContext, scope: OutboxScope,
  id: string,
): Promise<OutboxItem> =>
  (await outboxItemViews(deps, actor, scope, [await loadOutboxItem(deps.prisma, scope, id)]))[0]!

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
const admitOutboxSend = async (deps: OutboxDeps, actor: AuthorizedActionContext, scope: OutboxScope,
  id: string, input: OutboxItemUpdate, person?: EmailMediaPerson): Promise<void> => {
  const row = await loadOutboxItem(deps.prisma, scope, id)
  requireOutboxStatus(row, ['to_review', 'scheduled'])
  requireOutboxRevision(row, input.expectedRevision)
  await requireSender(deps, actor, scope, row, input.message)
  if (row.channel !== 'email') return
  if (!(await outboxAnswerableItems(deps.prisma, scope, [id])).has(id)) {
    throw new OutboxError('OUTBOX_NOT_AUTHORIZED', 'You cannot change this message')
  }
  await prepareActorEmailMedia(deps, actor, outboxMessageFor('email', input.message).body, person)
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
      emailDocumentLinks: deps.emailDocumentLinks ?? createApiEmailDocumentLinks(deps.prisma),
      emailMediaAuthority: emailPictureAuthorityForPerson(deps.prisma, actor, scope.teamId) } : null,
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
  await admitOutboxSend(deps, actor, scope, id, input, person)
  await deps.prisma.$transaction((tx) => scheduleOutboxItem(tx, scope, id, { actor,
    expectedRevision: input.expectedRevision, message: input.message, now, sendAt: new Date(input.sendAt) }))
  return readOutboxItem(deps, actor, scope, id)
}
