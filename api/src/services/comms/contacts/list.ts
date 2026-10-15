import { Prisma, type CommsContact } from '@prisma/client'
import {
  DEFAULT_PAGE_LIMIT,
  type AuthorizedActionContext,
  type CommsContactListQuery,
  type CommsContactListResponse,
  type CommsContactListRow,
  type CommsContactSummary,
} from '@nessie/schemas'
import { z } from 'zod'

import type { CommsConversationScope } from '../conversation-query.js'
import { listVisibleCustomerAuthorities } from '../customer-authority-access.js'
import type { ContactServiceDeps } from './deps.js'
import { ContactActionError } from './errors.js'
import { listContactListRows } from './list-members.js'
import { contactCrmProvider, contactViewer } from './record-reader.js'
import { loadContactSummaries } from './read.js'
import { loadVisibleSuggestions } from './suggestion-rows.js'

/**
 * The Contacts list (contact-identities/surfaces.md §2; api.md §2). Its rows,
 * search and sort are local: search matches the strings the channels supplied
 * — sender names, keys and Instagram usernames — because a CRM name is not
 * stored. The Lifecycle view is the one exception: its rows are the CRM's
 * records in a stage, each joined to a contact through its record link.
 */

const OffsetCursorSchema = z.object({ offset: z.number().int().nonnegative() }).strict()

const encodeCursor = (offset: number): string =>
  Buffer.from(JSON.stringify({ offset })).toString('base64url')

const decodeCursor = (cursor: string | undefined): number | null => {
  if (!cursor) return 0
  try {
    return OffsetCursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))).offset
  } catch {
    return null
  }
}

const likePattern = (text: string): string => `%${text.replace(/[\\%_]/g, (match) => `\\${match}`)}%`

/** Contact ids in the scope, filtered and sorted, with the total. */
const pageContactIds = async (
  deps: ContactServiceDeps,
  input: {
    organizationId: string
    teamIds: string[]
    endpointId?: string | undefined
    q?: string | undefined
    sort: 'lastSeen' | 'name'
    offset: number
    limit: number
  },
): Promise<{ ids: string[]; total: number }> => {
  if (input.teamIds.length === 0) return { ids: [], total: 0 }
  const filters: Prisma.Sql[] = []
  if (input.q) {
    const pattern = likePattern(input.q)
    filters.push(Prisma.sql`bool_or(
      i.sender_label ILIKE ${pattern} OR i.sender_key ILIKE ${pattern} OR i.handle ILIKE ${pattern}
    )`)
  }
  if (input.endpointId) {
    filters.push(Prisma.sql`bool_or(EXISTS (
      SELECT 1 FROM comms_streams s WHERE s.identity_id = i.id AND s.endpoint_id = ${input.endpointId}::uuid
    ))`)
  }
  const having = filters.length ? Prisma.sql`HAVING ${Prisma.join(filters, ' AND ')}` : Prisma.empty
  const order = input.sort === 'name'
    ? Prisma.sql`ORDER BY lower(label) ASC, id ASC`
    : Prisma.sql`ORDER BY last_seen DESC, id ASC`
  const scoped = Prisma.sql`
    SELECT c.id,
      max(i.last_seen_at) AS last_seen,
      (array_agg(coalesce(i.sender_label, i.sender_key) ORDER BY i.last_seen_at DESC, i.id ASC))[1] AS label
    FROM comms_contacts c
    JOIN comms_contact_identities i ON i.contact_id = c.id
    WHERE c.organization_id = ${input.organizationId}::uuid
      AND c.team_id = ANY(${input.teamIds}::uuid[])
      AND c.merged_into_id IS NULL
    GROUP BY c.id
    ${having}
  `
  const [rows, counted] = await Promise.all([
    deps.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM (${scoped}) AS contacts ${order} LIMIT ${input.limit} OFFSET ${input.offset}
    `),
    deps.prisma.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`
      SELECT count(*) AS total FROM (${scoped}) AS contacts
    `),
  ])
  return { ids: rows.map((row) => row.id), total: Number(counted[0]?.total ?? 0) }
}

const inOrder = (ids: string[], summaries: Map<string, CommsContactSummary>): CommsContactSummary[] =>
  ids.flatMap((id) => {
    const summary = summaries.get(id)
    return summary ? [summary] : []
  })

const byIds = async (deps: ContactServiceDeps, ids: string[]): Promise<CommsContact[]> =>
  ids.length === 0 ? [] : deps.prisma.commsContact.findMany({ where: { id: { in: ids } } })

export const listContacts = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  scope: CommsConversationScope,
  query: CommsContactListQuery,
): Promise<CommsContactListResponse> => {
  const limit = query.limit ?? DEFAULT_PAGE_LIMIT
  if (query.stage) return listLifecycleContacts(deps, actor, scope, { ...query, teamId: query.teamId!, limit })
  const offset = decodeCursor(query.cursor)
  if (offset === null) throw new ContactActionError(400, 'VALIDATION_ERROR', 'Invalid contact cursor')
  if (query.listId) {
    return listContactListRows(deps, actor, scope, { listId: query.listId, offset, limit, cursorAt: encodeCursor })
  }
  const { ids, total } = await pageContactIds(deps, {
    organizationId: actor.tenant.organizationId,
    teamIds: query.teamId ? [query.teamId] : scope.teamIds,
    endpointId: query.endpointId,
    q: query.q?.trim() || undefined,
    sort: query.sort,
    offset,
    limit,
  })
  const summaries = await loadContactSummaries(deps, actor, await byIds(deps, ids), scope)
  const rows: CommsContactListRow[] = inOrder(ids, summaries).map((summary) => ({ ...summary, kind: 'contact' }))
  return {
    rows,
    meta: {
      hasMore: offset + ids.length < total,
      nextCursor: offset + ids.length < total ? encodeCursor(offset + ids.length) : null,
      prevCursor: offset > 0 ? encodeCursor(Math.max(0, offset - limit)) : null,
      total,
    },
  }
}

/** The CRM's records in one stage, each shown as its contact when one is linked. */
const listLifecycleContacts = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  scope: CommsConversationScope,
  query: CommsContactListQuery & { teamId: string; stage?: string; limit: number },
): Promise<CommsContactListResponse> => {
  const authority = (await listVisibleCustomerAuthorities(deps.prisma, actor))
    .find((row) => row.teamId === query.teamId)
  if (!authority) throw new ContactActionError(404, 'CRM_SCOPE_NOT_FOUND', 'This team has no CRM')
  const provider = await contactCrmProvider(deps, authority, contactViewer(actor))
  const page = await provider.listByLifecycle({
    stage: query.stage!, limit: query.limit, ...(query.cursor ? { cursor: query.cursor } : {}),
  })
  const links = await deps.prisma.commsContactRecordLink.findMany({
    where: {
      authorityId: authority.id, revokedAt: null,
      providerRecordId: { in: page.records.map((record) => record.key.recordId) },
      contact: { mergedIntoId: null },
    },
    select: { contactId: true, providerRecordId: true },
  })
  const contactByRecord = new Map(links.map((link) => [link.providerRecordId, link.contactId]))
  const summaries = await loadContactSummaries(deps, actor, await byIds(deps, [...contactByRecord.values()]), scope)
  const rows: CommsContactListRow[] = page.records.map((record) => {
    const contactId = contactByRecord.get(record.key.recordId)
    const summary = contactId ? summaries.get(contactId) : undefined
    return summary ? { ...summary, kind: 'contact' as const } : {
      kind: 'record' as const,
      record,
      seed: `${record.key.provider}:${record.key.teamId}:${record.key.recordId}`,
    }
  })
  return {
    rows,
    meta: {
      hasMore: page.nextCursor !== null,
      nextCursor: page.nextCursor,
      prevCursor: null,
      ...(page.total !== null ? { total: page.total } : {}),
    },
  }
}

/** Contacts and open suggestions in the caller's scope, as the Contacts submenu counts them. */
export const countContacts = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  teamIds: string[],
): Promise<{ all: number; suggestions: number }> => {
  const [all, suggestions] = await Promise.all([
    teamIds.length === 0 ? 0 : deps.prisma.commsContact.count({
      where: {
        organizationId: actor.tenant.organizationId, teamId: { in: teamIds }, mergedIntoId: null,
        identities: { some: {} },
      },
    }),
    loadVisibleSuggestions(deps, actor, { teamIds, status: 'open' }),
  ])
  return { all, suggestions: suggestions.length }
}

/** Up to ten contacts of one team for the Merge into… picker, by the same local strings. */
export const searchContacts = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  scope: CommsConversationScope,
  input: { teamId: string; q: string },
): Promise<CommsContactSummary[]> => {
  const { ids } = await pageContactIds(deps, {
    organizationId: actor.tenant.organizationId,
    teamIds: [input.teamId],
    q: input.q,
    sort: 'name',
    offset: 0,
    limit: 10,
  })
  return inOrder(ids, await loadContactSummaries(deps, actor, await byIds(deps, ids), scope))
}
