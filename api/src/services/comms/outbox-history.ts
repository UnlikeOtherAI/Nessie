import { OutboxVersionDetailSchema, OutboxVersionPageSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { OutboxError, outboxReadableWhere, type OutboxScope } from '@nessie/team-admin'
import { z } from 'zod'

import type { RouteDeps } from '../../routes/types.js'

export const OutboxVersionNumberSchema = z.number().int().positive().max(2147483647)
const header = { version: true, authorKind: true, authorId: true, savedAt: true } as const
const author = { select: { agent: { select: { id: true, name: true } } } } as const
const pinnedStatuses = ['scheduled', 'sending', 'sent']
type Version = { authorKind: string | null; authorId: string | null; savedAt: Date | null; version: number }
type HistoryDeps = Pick<RouteDeps, 'prisma' | 'personDisplays'>

async function nameVersions<T extends Version>(deps: HistoryDeps, actor: AuthorizedActionContext, scope: OutboxScope,
  rows: T[], agent: { id: string; name: string } | undefined) {
  const userIds = [...new Set(rows.flatMap(row => row.authorKind === 'person' && row.authorId ? [row.authorId] : []))]
  const people = userIds.length ? await deps.personDisplays.resolve(deps.prisma, {
    identity: actor.actionContext.uoaIdentity, organizationId: scope.organizationId, teamId: scope.teamId, userIds,
  }).catch(() => []) : []
  const names = new Map(people.map(person => [person.userId, person.displayName]))
  return rows.map(row => ({ ...row, savedAt: row.savedAt?.toISOString() ?? null,
    authorName: row.authorKind === 'agent' && row.authorId === agent?.id ? agent?.name ?? null
      : row.authorKind === 'person' && row.authorId ? names.get(row.authorId) ?? null : null }))
}

export const readOutboxVersions = async (
  deps: HistoryDeps, actor: AuthorizedActionContext, scope: OutboxScope, id: string, before?: number,
) => {
  const item = await deps.prisma.outboxItem.findFirst({
    where: { AND: [{ id }, outboxReadableWhere(scope)] },
    select: { request: author, status: true, contentVersion: true, contentAuthorKind: true, contentAuthorId: true,
      contentSavedAt: true, previousVersions: { select: header, where: { version: { lt: before } },
        orderBy: { version: 'desc' }, take: 22 } },
  })
  if (!item) throw new OutboxError('OUTBOX_ITEM_NOT_FOUND', 'Message not found')
  const rows = item.previousVersions.filter(row => row.version < item.contentVersion
    || pinnedStatuses.includes(item.status))
  // Items sent before checkpoint storage retain the reviewed working copy, with unknown provenance.
  if (pinnedStatuses.includes(item.status) && (!before || item.contentVersion < before)
      && rows[0]?.version !== item.contentVersion) {
    rows.unshift({ version: item.contentVersion, authorKind: item.contentAuthorKind, authorId: item.contentAuthorId,
      savedAt: item.contentSavedAt })
  }
  return OutboxVersionPageSchema.parse({
    versions: await nameVersions(deps, actor, scope, rows.slice(0, 20), item.request?.agent),
    nextBefore: rows.length > 20 ? rows[19]!.version : null,
  })
}

export const readOutboxVersion = async (
  deps: HistoryDeps, actor: AuthorizedActionContext, scope: OutboxScope, id: string, version: number,
) => {
  const where = { AND: [{ id }, outboxReadableWhere(scope)] }
  const checkpoint = await deps.prisma.outboxItemVersion.findFirst({
    where: { itemId: id, version, item: where },
    select: { ...header, subject: true, body: true, to: true, cc: true, item: { select: { request: author } } },
  })
  if (checkpoint) {
    const { item, ...words } = checkpoint
    const [detail] = await nameVersions(deps, actor, scope, [words], item.request?.agent)
    return OutboxVersionDetailSchema.parse(detail)
  }
  const legacy = await deps.prisma.outboxItem.findFirst({
    where: { ...where, status: { in: pinnedStatuses }, contentVersion: version, pinnedContentVersion: null },
    select: { subject: true, body: true, emailTo: true, recipientAddress: true, emailCc: true },
  })
  if (!legacy) throw new OutboxError('OUTBOX_ITEM_NOT_FOUND', 'Draft version not found')
  return OutboxVersionDetailSchema.parse({ version, savedAt: null,
    authorId: null, authorKind: null, authorName: null, subject: legacy.subject, body: legacy.body,
    to: legacy.emailTo ?? legacy.recipientAddress, cc: legacy.emailCc })
}
