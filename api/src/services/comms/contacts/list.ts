import { Prisma, type CommsContact, type CommsCrmAuthority } from '@prisma/client'
import {
  DEFAULT_PAGE_LIMIT,
  type AuthorizedActionContext,
  type CommsContactCounts,
  type CommsContactListQuery,
  type CommsContactListResponse,
  type CommsContactListRow,
  type CommsContactSummary,
  type CommsCustomerProviderPage,
} from '@nessie/schemas'
import { z } from 'zod'

import type { CommsConversationScope } from '../conversation-query.js'
import { loadVisibleCustomerAuthority } from '../customer-authority-access.js'
import type { ContactServiceDeps } from './deps.js'
import { ContactActionError } from './errors.js'
import { listContactListRows } from './list-members.js'
import { contactCrmProvider, contactViewer } from './record-reader.js'
import { loadContactSummaries, loadRecordContacts } from './read.js'
import { loadVisibleSuggestions } from './suggestion-rows.js'

/**
 * The Contacts list (docs/plans/2026-10-16-clients-people-list.md §1, §5;
 * contact-identities/api.md §2). `people`, the one general list, is the
 * selected team's CRM people in the provider's order and paged by its cursor,
 * read under the viewer and searched in the CRM, each joined to the contact
 * whose active record link names it; a lifecycle stage narrows it the same
 * way. A team without a CRM, or a read narrowed to one account, lists its
 * contacts instead, because only contacts reached anyone. `unlinked` is the
 * contacts with no person record link yet. Contact reads are local: search
 * matches the strings the channels supplied — sender names, keys and
 * Instagram usernames — because a CRM name is not stored.
 */

/** The views this service answers; the route refuses `suggestions` and reads `all` as `people`. */
export type ContactListInput = Omit<CommsContactListQuery, 'view'> & { view: 'people' | 'unlinked' }

export const validateContactListFilters = (query: Pick<CommsContactListQuery,
  'view' | 'stage' | 'teamId' | 'listId' | 'endpointId' | 'q'>): ContactActionError | undefined => {
  const invalid = (message: string) => new ContactActionError(400, 'VALIDATION_ERROR', message)
  if (query.view === 'suggestions') return invalid('Merge suggestions are listed by /api/v1/comms/contact-suggestions')
  if (query.stage && !query.teamId) return invalid('A lifecycle stage needs a team')
  if (query.listId && (query.stage || query.endpointId || query.q?.trim())) {
    return invalid('A contact list is read without another filter')
  }
  if (query.view === 'unlinked' && (query.stage || query.listId)) {
    return invalid('Contacts not in the CRM have no stage or list')
  }
}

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
    /** Only contacts with no active person record link. */
    unlinked?: boolean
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
  const unlinked = input.unlinked ? Prisma.sql`AND NOT EXISTS (
      SELECT 1 FROM comms_contact_record_links l WHERE l.contact_id = c.id AND l.revoked_at IS NULL
    )` : Prisma.empty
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
      ${unlinked}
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

const EMPTY_PAGE: CommsContactListResponse = {
  rows: [], meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 0 },
}

export const listContacts = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  scope: CommsConversationScope,
  query: ContactListInput,
): Promise<CommsContactListResponse> => {
  const limit = query.limit ?? DEFAULT_PAGE_LIMIT
  if (query.stage) return listLifecycleContacts(deps, actor, scope, { ...query, teamId: query.teamId!, limit })
  if (query.listId) {
    const offset = decodeCursor(query.cursor)
    if (offset === null) throw new ContactActionError(400, 'VALIDATION_ERROR', 'Invalid contact cursor')
    return listContactListRows(deps, actor, scope, { listId: query.listId, offset, limit, cursorAt: encodeCursor })
  }
  // The People list is one team's CRM; the scope is the selected team.
  const teamId = query.teamId ?? (scope.teamIds.length === 1 ? scope.teamIds[0] : undefined)
  const authority = teamId ? await loadVisibleCustomerAuthority(deps.prisma, actor, teamId) : null
  if (query.view === 'people' && authority && !query.endpointId) {
    return listPeople(deps, actor, scope, authority, { q: query.q?.trim() || undefined, cursor: query.cursor, limit })
  }
  // Without a CRM no contact has a person record to lack, as the count says.
  if (query.view === 'unlinked' && !authority) return EMPTY_PAGE
  const offset = decodeCursor(query.cursor)
  if (offset === null) throw new ContactActionError(400, 'VALIDATION_ERROR', 'Invalid contact cursor')
  const { ids, total } = await pageContactIds(deps, {
    organizationId: actor.tenant.organizationId,
    teamIds: query.teamId ? [query.teamId] : scope.teamIds,
    endpointId: query.endpointId,
    q: query.q?.trim() || undefined,
    unlinked: query.view === 'unlinked',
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

/** A page of the CRM's records, each shown as its linked contact, else as the record. */
const recordPage = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  scope: CommsConversationScope,
  authority: CommsCrmAuthority,
  page: CommsCustomerProviderPage & { total?: number | null },
): Promise<CommsContactListResponse> => {
  const reads = new Map(page.records.map((record) => [record.key.recordId, { status: 'ready', record }] as const))
  const contacts = await loadRecordContacts(deps, actor, authority, reads, scope)
  const rows: CommsContactListRow[] = page.records.map((record) => {
    const summary = contacts.get(record.key.recordId)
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
      // A provider cursor pages forwards only.
      prevCursor: null,
      ...(typeof page.total === 'number' ? { total: page.total } : {}),
    },
  }
}

/** The team's CRM people, as `GET /api/v1/comms/customers` reads them for one team. */
const listPeople = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  scope: CommsConversationScope,
  authority: CommsCrmAuthority,
  input: { q: string | undefined; cursor: string | undefined; limit: number },
): Promise<CommsContactListResponse> => {
  const provider = await contactCrmProvider(deps, authority, contactViewer(actor))
  const page = await provider.list({
    ...(input.q ? { query: input.q } : {}), ...(input.cursor ? { cursor: input.cursor } : {}), limit: input.limit,
  })
  return recordPage(deps, actor, scope, authority, page)
}

/** The CRM's records in one stage, each shown as its contact when one is linked. */
const listLifecycleContacts = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  scope: CommsConversationScope,
  query: ContactListInput & { teamId: string; stage?: string; limit: number },
): Promise<CommsContactListResponse> => {
  const authority = await loadVisibleCustomerAuthority(deps.prisma, actor, query.teamId)
  if (!authority) throw new ContactActionError(404, 'CRM_SCOPE_NOT_FOUND', 'This team has no CRM')
  const provider = await contactCrmProvider(deps, authority, contactViewer(actor))
  const page = await provider.listByLifecycle({
    stage: query.stage!, limit: query.limit, ...(query.cursor ? { cursor: query.cursor } : {}),
  })
  return recordPage(deps, actor, scope, authority, page)
}

/**
 * The Contacts submenu's counts in the caller's scope: contacts, contacts not
 * in the CRM yet (none in a team without a CRM), and open suggestions.
 */
export const countContacts = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  teamIds: string[],
): Promise<CommsContactCounts> => {
  const organizationId = actor.tenant.organizationId
  const contacts = { organizationId, mergedIntoId: null, identities: { some: {} } }
  const crmTeamIds = teamIds.length === 0 ? [] : (await deps.prisma.commsCrmAuthority.findMany({
    where: { organizationId, teamId: { in: teamIds } }, select: { teamId: true },
  })).map((row) => row.teamId)
  const [all, unlinked, suggestions] = await Promise.all([
    teamIds.length === 0 ? 0 : deps.prisma.commsContact.count({ where: { ...contacts, teamId: { in: teamIds } } }),
    crmTeamIds.length === 0 ? 0 : deps.prisma.commsContact.count({
      where: { ...contacts, teamId: { in: crmTeamIds }, recordLinks: { none: { revokedAt: null } } },
    }),
    loadVisibleSuggestions(deps, actor, { teamIds, status: 'open' }),
  ])
  return { all, unlinked, suggestions: suggestions.length }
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
