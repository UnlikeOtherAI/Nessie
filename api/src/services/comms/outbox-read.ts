import { Prisma } from '@prisma/client'
import type { z } from 'zod'
import { OutboxItemSchema, OutboxMessageSchema, OutboxRecipientSchema, OutboxEvidenceSchema,
  OutboxFindingSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { ClientsOutboxError, OUTBOX_INCLUDE, recoverClientsOutboxSend, type OutboxRow } from '@nessie/team-admin'
import type { RouteDeps } from '../../routes/types.js'
import { visibleCommsTeamIds } from './access.js'
import { outboxRewriteCanRetry } from './outbox-rewrite-state.js'

export type OutboxDeps = Pick<RouteDeps, 'prisma' | 'personDisplays' | 'uoaIdentityDirectory'> & {
  readOutboxEvidence?: (actor: AuthorizedActionContext,
    references: z.infer<typeof OutboxEvidenceSchema>[]) => Promise<z.infer<typeof OutboxEvidenceSchema>[]>
}
export const outboxAccessWhere = async (deps: OutboxDeps, actor: AuthorizedActionContext):
Promise<Prisma.ClientsOutboxItemWhereInput> => {
  const [teamId] = await visibleCommsTeamIds(deps.prisma, actor)
  if (!teamId) throw new ClientsOutboxError(404, 'NOT_FOUND', 'Outbox not found.')
  return { request: { organizationId: actor.tenant.organizationId, teamId },
    endpoint: { organizationId: actor.tenant.organizationId, teamId }, OR: [
      { request: { requesterUserId: actor.actor.actorId } },
      { endpoint: { grants: { some: { userId: actor.actor.actorId, role: { in: ['responder', 'manager'] } } } } },
    ] }
}
export const loadOutboxItem = async (deps: OutboxDeps, actor: AuthorizedActionContext, id: string) => {
  const where = await outboxAccessWhere(deps, actor)
  const item = await deps.prisma.clientsOutboxItem.findFirst({ where: { AND: [where, { id }] },
    include: OUTBOX_INCLUDE })
  if (!item) throw new ClientsOutboxError(404, 'NOT_FOUND', 'Message not found.')
  return item
}

/** Names are display-only, hydrated live; no UOA profile is copied into an Outbox row. */
export const outboxItemViews = async (deps: OutboxDeps, actor: AuthorizedActionContext, rows: OutboxRow[]) => {
  const people = await deps.personDisplays.resolve(deps.prisma, { organizationId: actor.tenant.organizationId,
    teamId: actor.tenant.teamId!, identity: actor.actionContext.uoaIdentity,
    userIds: rows.flatMap(row => [row.sentBackByUserId, row.skippedByUserId, row.sendByUserId]
      .filter((id): id is string => Boolean(id))) })
  const names = new Map(people.map(person => [person.userId, person.displayName ?? '']))
  const endpointIds = [...new Set(rows.map(row => row.endpointId))]
  const grants = await deps.prisma.commsEndpointGrant.findMany({ where: { endpointId: { in: endpointIds },
    userId: actor.actor.actorId, role: { in: ['responder', 'manager'] } }, select: { endpointId: true } })
  const sending = new Set(grants.map(grant => grant.endpointId))
  const waiting = await deps.prisma.clientsOutboxItem.groupBy({ by: ['requestId'], _count: true,
    where: { AND: [await outboxAccessWhere(deps, actor), { status: 'to_review',
      requestId: { in: [...new Set(rows.map(row => row.requestId))] } }] } })
  const requestWaiting = new Map(waiting.map(row => [row.requestId, row._count]))
  const rewriteRequests = new Map(rows.filter(row => row.status === 'with_agent').map(row => [row.requestId, row.request]))
  const rewriteStates = new Map(await Promise.all([...rewriteRequests.values()].map(async request =>
    [request.id, await outboxRewriteCanRetry(deps.prisma, request)] as const)))
  return rows.map(row => OutboxItemSchema.parse({
    id: row.id, requestId: row.requestId, revision: row.revision, channel: row.channel, status: row.status,
    requestWaiting: requestWaiting.get(row.requestId) ?? 0,
    recipient: { ...OutboxRecipientSchema.parse(row.recipient), seed: row.id }, agent: row.request.agent,
    from: row.endpoint.label === row.endpoint.address ? row.endpoint.address
      : `${row.endpoint.label} · ${row.endpoint.address}`,
    preparedAt: row.preparedAt.toISOString(), reason: row.reason,
    findings: OutboxFindingSchema.array().parse(row.findings),
      evidence: OutboxEvidenceSchema.array().parse(row.evidence),
    message: OutboxMessageSchema.parse({ body: row.body, ...(row.subject !== null ? { subject: row.subject } : {}) }),
    agentMessage: { body: row.agentBody, ...(row.agentSubject !== null ? { subject: row.agentSubject } : {}) },
    ...(row.sentBackAt ? { sentBack: { at: row.sentBackAt.toISOString(),
      by: names.get(row.sentBackByUserId ?? '') ?? '', note: row.sentBackNote ?? '' } } : {}),
    ...(row.skippedAt ? { skipped: { at: row.skippedAt.toISOString(),
      by: names.get(row.skippedByUserId ?? '') ?? '' } } : {}),
    ...(row.sentAt ? { sent: { at: row.sentAt.toISOString(),
      by: names.get(row.sendByUserId ?? '') ?? '',
      ...(row.sentMessage ? { conversationHref: `/comms/conversations/${row.sentMessage.conversationId}` } : {}) } } : {}),
    ...(row.deliveryState ? { delivery: { state: row.deliveryState, code: row.deliveryCode,
      ...(row.sentMessage ? { conversationHref: `/comms/conversations/${row.sentMessage.conversationId}` } : {}) } } : {}),
    permissions: { canReview: true, canSend: sending.has(row.endpointId) },
      rewriteFailed: rewriteStates.get(row.requestId) ?? false,
  }))
}

export const readOutboxItem = async (deps: OutboxDeps, actor: AuthorizedActionContext, id: string) => {
  await loadOutboxItem(deps, actor, id)
  await recoverClientsOutboxSend(deps.prisma, id)
  const item = (await outboxItemViews(deps, actor, [await loadOutboxItem(deps, actor, id)]))[0]!
  return deps.readOutboxEvidence ? { ...item, evidence: await deps.readOutboxEvidence(actor, item.evidence) } : item
}

export const outboxSummary = async (deps: OutboxDeps, actor: AuthorizedActionContext) => {
  const where = await outboxAccessWhere(deps, actor)
  const [groups, waiting] = await Promise.all([
    deps.prisma.clientsOutboxItem.groupBy({ by: ['status'], where, _count: true }),
    deps.prisma.clientsOutboxItem.groupBy({ by: ['requestId'], where: { AND: [where,
      { status: 'to_review' }] }, _count: true }),
  ])
  const requests = await deps.prisma.clientsOutboxRequest.findMany({
    where: { id: { in: waiting.map(row => row.requestId) } },
    select: { id: true, title: true, agent: { select: { name: true } } }, orderBy: { createdAt: 'desc' } })
  const counts = { to_review: 0, with_agent: 0, sent: 0, skipped: 0 }
  for (const group of groups) if (group.status in counts) counts[group.status as keyof typeof counts] = group._count
  const byRequest = new Map(waiting.map(row => [row.requestId, row._count]))
  return { counts, requests: requests.map(request => ({ id: request.id, title: request.title,
    agentName: request.agent.name, waiting: byRequest.get(request.id) ?? 0 })) }
}
