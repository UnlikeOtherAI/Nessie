import type { AuthorizedActionContext } from '@nessie/schemas'
import { OutboxVersionDetailSchema, OutboxVersionPageSchema } from '@nessie/schemas'
import { outboxReadableWhere, type OutboxScope } from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import type { RouteDeps } from '../types.js'

const root = '/api/comms/outbox/items/:id/versions'
const version = z.coerce.number().int().positive().max(2147483647)
const itemParams = z.object({ id: z.string().uuid() }).strict()
const header = { version: true, authorKind: true, authorId: true, savedAt: true } as const
const author = { select: { agent: { select: { id: true, name: true } } } } as const
const pinnedStatuses = ['scheduled', 'sending', 'sent']
type Version = { authorKind: string | null; authorId: string | null; savedAt: Date | null; version: number }

async function nameVersions<T extends Version>(deps: RouteDeps, actor: AuthorizedActionContext, scope: OutboxScope,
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

export function registerOutboxHistory(app: FastifyInstance, deps: RouteDeps,
  actorFor: (request: FastifyRequest, reply: FastifyReply) => AuthorizedActionContext | null,
  scopeFor: (actor: AuthorizedActionContext, reply: FastifyReply) => Promise<OutboxScope | null>) {
  app.get(root, async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = actor && parseInput(itemParams, request.params, reply, 'params')
    const query = params && parseInput(z.object({ before: version.optional() }).strict(), request.query ?? {}, reply, 'query')
    const scope = actor && query && await scopeFor(actor, reply)
    if (!actor || !scope || !params || !query) return reply
    const item = await deps.prisma.outboxItem.findFirst({
      where: { AND: [{ id: params.id }, outboxReadableWhere(scope)] },
      select: { request: author, status: true, contentVersion: true, contentAuthorKind: true, contentAuthorId: true,
        contentSavedAt: true, previousVersions: { select: header, where: { version: { lt: query.before } },
          orderBy: { version: 'desc' }, take: 22 } },
    })
    if (!item) return sendApiError(reply, 404, 'OUTBOX_ITEM_NOT_FOUND', 'Message not found')
    const rows = item.previousVersions.filter(row => row.version < item.contentVersion
      || pinnedStatuses.includes(item.status))
    // Items sent before checkpoint storage retain the reviewed working copy, with unknown provenance.
    if (pinnedStatuses.includes(item.status) && (!query.before || item.contentVersion < query.before)
        && rows[0]?.version !== item.contentVersion) {
      rows.unshift({ version: item.contentVersion, authorKind: item.contentAuthorKind, authorId: item.contentAuthorId,
        savedAt: item.contentSavedAt })
    }
    return createApiResponse(OutboxVersionPageSchema.parse({
      versions: await nameVersions(deps, actor, scope, rows.slice(0, 20), item.request?.agent),
      nextBefore: rows.length > 20 ? rows[19]!.version : null,
    }))
  })

  app.get(root + '/:version', async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = actor && parseInput(itemParams.extend({ version }), request.params, reply, 'params')
    const scope = actor && params && await scopeFor(actor, reply)
    if (!actor || !scope || !params) return reply
    const where = { AND: [{ id: params.id }, outboxReadableWhere(scope)] }
    const checkpoint = await deps.prisma.outboxItemVersion.findFirst({
      where: { itemId: params.id, version: params.version, item: where },
      select: { ...header, subject: true, body: true, to: true, cc: true, item: { select: { request: author } } },
    })
    if (checkpoint) {
      const { item, ...words } = checkpoint
      const [detail] = await nameVersions(deps, actor, scope, [words], item.request?.agent)
      return createApiResponse(OutboxVersionDetailSchema.parse(detail))
    }
    const legacy = await deps.prisma.outboxItem.findFirst({
      where: { ...where, status: { in: pinnedStatuses }, contentVersion: params.version, pinnedContentVersion: null },
      select: { subject: true, body: true, emailTo: true, recipientAddress: true, emailCc: true },
    })
    if (!legacy) return sendApiError(reply, 404, 'OUTBOX_ITEM_NOT_FOUND', 'Draft version not found')
    return createApiResponse(OutboxVersionDetailSchema.parse({ version: params.version, savedAt: null,
      authorId: null, authorKind: null, authorName: null, subject: legacy.subject, body: legacy.body,
      to: legacy.emailTo ?? legacy.recipientAddress, cc: legacy.emailCc }))
  })
}
