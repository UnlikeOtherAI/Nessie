import type { Prisma, PrismaClient } from '@prisma/client'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import { personReadableTaskWhere } from '@nessie/team-admin'

import { taskReadableBy, taskViewerOf } from '../tasks.js'
import { currentTicketSources } from './ticket-report-sources.js'
import { visibleCommsTeamIds } from './access.js'
import { commsConversationWhere, resolveCommsConversationScope } from './conversation-query.js'
import { listVisibleCustomerAuthorities } from './customer-authority-access.js'

/**
 * A customer's tickets: the tickets made from the Clients conversations that
 * reached the contacts linked to a CRM record
 * (docs/plans/2026-12-09-nessie-ontology/step3-related-sweep.md). The Clients
 * owner of `comms_conversation_tickets` reads it, as two steps that are both
 * admitted inside the one query, before ordering and the page limit:
 *
 * 1. the conversation is one the person's Clients scope reaches
 *    (`commsConversationWhere`, the single definition behind the inbox, its
 *    counts and the agents' lists), through a contact linked to this record in
 *    the selected team;
 * 2. the ticket is one the person may open (`personReadableTaskWhere`, inside
 *    the selected team).
 *
 * A conversation or a ticket the person may not open is neither shown nor
 * counted, and the page's extra row exists only when another fully admitted
 * ticket does. Nothing is read from the CRM: the record is a name for the
 * contacts the local links point at, so a slow or failing CRM changes nothing.
 */

export type CustomerRecordRef = { provider: string; recordId: string }

export type CustomerTicketRow = { taskId: string; position: string }

const positionOf = (row: { createdAt: Date; id: string }) => `${row.createdAt.toISOString()}_${row.id}`

const POSITION = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)_([0-9a-f-]{36})$/i

/** The keyset condition for a position this read handed out; null for one it did not. */
const afterPosition = (after: string | null): Prisma.CommsConversationTicketWhereInput | null => {
  if (after === null) return {}
  const parts = POSITION.exec(after)
  if (!parts) return null
  const at = new Date(parts[1] as string)
  return { OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: parts[2] as string } }] }
}

/** The authority the selected team has for this provider, or null: the customer is then not the viewer's to name. */
const authorityFor = async (prisma: PrismaClient, actor: AuthorizedActionContext, provider: string) => {
  const teamId = actor.tenant.teamId
  if (!teamId) return null
  return (await listVisibleCustomerAuthorities(prisma, actor))
    .find((authority) => authority.provider === provider && authority.teamId === teamId) ?? null
}

/** Whether the viewer's Clients reach includes this provider's customers in the selected team. */
export const customerIsReachable = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, record: CustomerRecordRef,
): Promise<boolean> => (await visibleCommsTeamIds(prisma, actor)).length > 0
  && (await authorityFor(prisma, actor, record.provider)) !== null

export const readCustomerTicketRows = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  record: CustomerRecordRef,
  query: { take: number; after: string | null },
): Promise<CustomerTicketRow[]> => {
  const teamId = actor.tenant.teamId
  const authority = teamId ? await authorityFor(prisma, actor, record.provider) : null
  const cursor = afterPosition(query.after)
  if (!teamId || !authority || !cursor) return []
  const scope = await resolveCommsConversationScope(prisma, actor, teamId)
  if (!scope) return []
  const organizationId = actor.tenant.organizationId
  const contacts = await prisma.commsContactRecordLink.findMany({
    where: {
      authorityId: authority.id, providerRecordId: record.recordId, revokedAt: null,
      contact: { organizationId, teamId, mergedIntoId: null },
    },
    select: { contactId: true },
  })
  if (contacts.length === 0 || query.take <= 0) return []
  const readable = await personReadableTaskWhere(prisma, {
    organizationId, teamId, userId: actor.actor.actorId, isOrganizationAdmin: isAdminActor(actor),
  })
  const isTicketReadable = taskReadableBy(prisma, taskViewerOf(actor))
  const conversationFilter = commsConversationWhere(
    scope,
    { contactIds: contacts.map((link) => link.contactId) },
    'history',
  )
  const batchSize = Math.min(Math.max(query.take * 2, 20), 200)
  const result: CustomerTicketRow[] = []
  // Apply the cursor after choosing the latest authorised link per ticket.
  const seen = new Set<string>()
  let nextCursor: Prisma.CommsConversationTicketWhereInput = {}
  for (;;) {
    const batch = await prisma.commsConversationTicket.findMany({
      where: { AND: [
        { organizationId },
        { conversation: conversationFilter },
        { task: readable },
        nextCursor,
      ] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: batchSize,
      select: { id: true, createdAt: true, conversationId: true, reportMessageId: true, taskId: true,
        task: { select: { id: true, runId: true } } },
    })
    if (batch.length === 0) break
    const sources = await currentTicketSources(prisma, organizationId, teamId, batch)
    for (const row of batch) {
      if (!sources.current(row)) continue
      if (!row.task || !row.taskId || seen.has(row.taskId)) continue
      seen.add(row.taskId)
      if (query.after && positionOf(row) >= query.after) continue
      if (await isTicketReadable(row.task)) {
        result.push({ taskId: row.taskId, position: positionOf(row) })
        if (result.length >= query.take) return result
      }
    }
    if (batch.length < batchSize) break
    const last = afterPosition(positionOf(batch[batch.length - 1]!))
    if (!last) break
    nextCursor = last
  }
  return result
}
