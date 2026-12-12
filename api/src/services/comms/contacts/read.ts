import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import { selectedTeamIdOf } from '@nessie/db'
import { organizationPersonNames } from '../../organization-person-names.js'
import type {
  CommsContact, CommsContactIdentity as IdentityRow, CommsContactRecordLink as LinkRow,
  CommsCrmAuthority, PrismaClient,
} from '@prisma/client'
import type {
  AuthorizedActionContext,
  CommsContactIdentity,
  CommsContactProvider,
  CommsContactRecordLink,
  CommsContactSummary,
} from '@nessie/schemas'

import { commsConversationWhere, type CommsConversationScope } from '../conversation-query.js'
import { commsCustomerPictureUrl } from '../overview.js'
import { contactRecordKey, type ContactRecordRead, type ContactRecordReader } from './record-reader.js'
import { identityAssignmentViews } from './assignment.js'
import type { ContactServiceDeps } from './deps.js'

/**
 * What a screen shows for a contact (contact-identities/identity-model.md §3,
 * §7). Local columns — identities, sender names, seen times — come from
 * Nessie's tables; a linked contact's name, lifecycle, email and phone come
 * live from the CRM under the viewer. A CRM outage leaves the local columns
 * intact and never widens what the viewer may see.
 */

export type ContactReadDeps = { prisma: PrismaClient; records: ContactRecordReader;
  personDisplays?:LivePersonDisplayResolver }

type LinkedRecord = { link: LinkRow; authority: CommsCrmAuthority; read: ContactRecordRead }

const newestFirst = (a: IdentityRow, b: IdentityRow): number =>
  b.lastSeenAt.getTime() - a.lastSeenAt.getTime() || a.id.localeCompare(b.id)

/** The name the channels gave: the newest identity's sender name, else its key. */
const contactLocalLabel = (newest?: Pick<IdentityRow, 'senderLabel' | 'senderKey'>): string =>
  newest?.senderLabel ?? newest?.senderKey ?? ''

/**
 * Each contact's active record link with its live read. A DeepCRM record that
 * was merged in the CRM answers with its survivor; the link follows it
 * (merge.md §6) and says so in the contact's history.
 */
export const loadContactRecords = async (
  deps: ContactReadDeps,
  actor: AuthorizedActionContext,
  contactIds: string[],
): Promise<Map<string, LinkedRecord>> => {
  if (contactIds.length === 0) return new Map()
  const links = await deps.prisma.commsContactRecordLink.findMany({
    where: { contactId: { in: contactIds }, revokedAt: null },
    include: { authority: true },
  })
  const byAuthority = new Map<string, { authority: CommsCrmAuthority; links: LinkRow[] }>()
  for (const { authority, ...link } of links) {
    const group = byAuthority.get(authority.id) ?? { authority, links: [] }
    group.links.push(link)
    byAuthority.set(authority.id, group)
  }
  const result = new Map<string, LinkedRecord>()
  for (const { authority, links: group } of byAuthority.values()) {
    const reads = await deps.records.read(actor, authority, group.map((link) => link.providerRecordId))
    for (const link of group) {
      const read = reads.get(link.providerRecordId) ?? { status: 'restricted' as const }
      if (read.status === 'ready' && read.record.key.recordId !== link.providerRecordId) {
        const followed = await deps.prisma.commsContactRecordLink.updateMany({
          where: { id: link.id, providerRecordId: link.providerRecordId, revokedAt: null },
          data: { providerRecordId: read.record.key.recordId },
        })
        if (followed.count === 1) {
          const contact = await deps.prisma.commsContact.findUnique({
            where: { id: link.contactId }, select: { organizationId: true },
          })
          await deps.prisma.commsActivity.create({ data: {
            organizationId: contact?.organizationId ?? authority.organizationId,
            contactId: link.contactId,
            actorUserId: null,
            kind: 'contact_record_linked',
            detail: {
              via: 'crm_redirect', linkId: link.id,
              fromProviderRecordId: link.providerRecordId,
              providerRecordId: read.record.key.recordId,
            },
          } })
        }
        link.providerRecordId = read.record.key.recordId
      }
      result.set(link.contactId, { link, authority, read })
    }
  }
  return result
}

/** A record link as the wire shows it. */
export const contactRecordLinkView = (
  linked: LinkedRecord,
  users: ReadonlyMap<string, string | null>,
): CommsContactRecordLink => {
  const key = contactRecordKey(linked.authority, linked.link.providerRecordId)
  if (linked.read.status === 'restricted') return { status: 'restricted', id: linked.link.id, key }
  if (linked.read.status === 'unavailable') {
    return { status: 'unavailable', id: linked.link.id, key, reason: linked.read.reason }
  }
  return {
    status: 'ready',
    id: linked.link.id,
    key,
    record: linked.read.record,
    source: linked.link.source,
    linkedAt: linked.link.linkedAt.toISOString(),
    linkedBy: linked.link.linkedByUserId ? {
      userId: linked.link.linkedByUserId,
      label: users.get(linked.link.linkedByUserId) ?? null,
    } : null,
  }
}

type IdentityWithEndpoints = IdentityRow & {
  streams: Array<{ customerPictureAttachmentId: string | null; endpoint: { id: string; label: string } }>
}

const identityRows = async (prisma: PrismaClient, contactIds: string[]) => {
  const rows = contactIds.length === 0 ? [] : await prisma.commsContactIdentity.findMany({
    where: { contactId: { in: contactIds } },
    include: { streams: { select: {
      customerPictureAttachmentId: true, endpoint: { select: { id: true, label: true } },
    } } },
  })
  const byContact = new Map<string, IdentityWithEndpoints[]>()
  for (const row of rows) {
    const group = byContact.get(row.contactId)
    if (group) group.push(row)
    else byContact.set(row.contactId, [row])
  }
  return byContact
}

/** The distinct endpoints an identity's streams arrived through. */
const identityEndpoints = (
  row: { streams: Array<{ endpoint: { id: string; label: string } }> },
): Array<{ id: string; label: string }> =>
  [...new Map(row.streams.map(({ endpoint }) => [endpoint.id, endpoint])).values()]

/**
 * The picture a contact wears: the network picture of its newest identity
 * that has one (a Facebook or Instagram stream's stored profile picture).
 * Email and SMS identities have none, so their contacts keep the face.
 */
const contactPictureUrl = (newestFirstRows: IdentityWithEndpoints[]): string | null =>
  commsCustomerPictureUrl(newestFirstRows.flatMap((row) => row.streams)
    .find((stream) => stream.customerPictureAttachmentId)?.customerPictureAttachmentId ?? null)

/** What a list row says of a contact: its name, and its linked record's lifecycle stage key. */
export type ContactRowFacts = { label: string; stage: string | null; company: string | null }

/** Names and stages for the Inbox rows, from one read of each linked record. */
export const loadContactRowFacts = async (
  deps: ContactReadDeps,
  actor: AuthorizedActionContext,
  contactIds: string[],
): Promise<Map<string, ContactRowFacts>> => {
  const ids = [...new Set(contactIds)]
  if (ids.length === 0) return new Map()
  const [identities, records] = await Promise.all([
    deps.prisma.$queryRaw<Array<{ contactId: string; label: string }>>`
      SELECT DISTINCT ON (contact_id) contact_id AS "contactId", coalesce(sender_label, sender_key) AS label
      FROM comms_contact_identities
      WHERE contact_id = ANY(${ids}::uuid[])
      ORDER BY contact_id, last_seen_at DESC, id ASC
    `,
    loadContactRecords(deps, actor, ids),
  ])
  const labels = new Map(identities.map((row) => [row.contactId, row.label]))
  return new Map(ids.map((id) => {
    const read = records.get(id)?.read
    const record = read?.status === 'ready' ? read.record : null
    return [id, {
      label: record?.displayName ?? labels.get(id) ?? '',
      stage: record?.lifecycle ?? null,
      company: record?.companyLabel ?? null,
    }]
  }))
}

/** Display names only, for the Dashboard's rows. */
export const loadContactLabels = async (
  deps: ContactReadDeps,
  actor: AuthorizedActionContext,
  contactIds: string[],
): Promise<Map<string, string>> => new Map([...await loadContactRowFacts(deps, actor, contactIds)]
  .map(([id, facts]) => [id, facts.label]))

/** A contact's identities as the wire shows them, newest first. */
export const loadContactIdentities = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  contactId: string,
): Promise<CommsContactIdentity[]> => {
  const rows = await deps.prisma.commsContactIdentity.findMany({
    where: { contactId },
    include: { streams: { select: { endpoint: { select: { id: true, label: true } } } } },
  })
  const assignments = await identityAssignmentViews(deps, actor, rows.map((row) => row.id))
  return rows.sort(newestFirst).map((row) => ({
    id: row.id,
    provider: row.provider,
    providerScope: row.providerScope,
    senderKey: row.senderKey,
    senderLabel: row.senderLabel,
    handle: row.handle,
    assignment: assignments.get(row.id) ?? null,
    endpoints: identityEndpoints(row),
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
  }))
}

/**
 * Full summaries for a page of contacts. A contact without an identity has
 * nothing to show and is left out (a split or unmerge never leaves one).
 */
export const loadContactSummaries = async (
  deps: ContactReadDeps,
  actor: AuthorizedActionContext,
  contacts: Pick<CommsContact, 'id' | 'teamId'>[],
  scope: CommsConversationScope,
): Promise<Map<string, CommsContactSummary>> => {
  const ids = contacts.map((contact) => contact.id)
  if (ids.length === 0) return new Map()
  const [identities, records, suggestions] = await Promise.all([
    identityRows(deps.prisma, ids),
    loadContactRecords(deps, actor, ids),
    deps.prisma.commsContactSuggestion.findMany({
      where: { status: 'open', OR: [{ contactId: { in: ids } }, { otherContactId: { in: ids } }] },
      select: { contactId: true, otherContactId: true },
    }),
  ])
  const suggested = new Set(suggestions.flatMap((row) =>
    row.otherContactId ? [row.contactId, row.otherContactId] : [row.contactId]))
  const openCounts = new Map(await Promise.all(ids.map(async (id) => [id, await deps.prisma.commsConversation.count({
    where: commsConversationWhere(scope, { state: 'open', contact: id }),
  })] as const)))
  const linkerIds = [...records.values()].flatMap(({ link }) => link.linkedByUserId ? [link.linkedByUserId] : [])
  const users = await organizationPersonNames(deps.prisma,{organizationId:actor.tenant.organizationId,
    teamId:selectedTeamIdOf(actor.tenant),uoaIdentity:actor.actionContext.uoaIdentity},deps.personDisplays)(linkerIds)
  const summaries = new Map<string, CommsContactSummary>()
  for (const contact of contacts) {
    const rows = (identities.get(contact.id) ?? []).sort(newestFirst)
    if (rows.length === 0) continue
    const linked = records.get(contact.id)
    const record = linked?.read.status === 'ready' ? linked.read.record : null
    const providers: CommsContactProvider[] = [...new Set(rows.map((row) => row.provider))]
    summaries.set(contact.id, {
      id: contact.id,
      teamId: contact.teamId,
      label: record?.displayName ?? contactLocalLabel(rows[0]),
      seed: contact.id,
      pictureUrl: contactPictureUrl(rows),
      providers,
      channels: rows.map((row) => ({
        provider: row.provider, senderKey: row.senderKey, handle: row.handle, endpoints: identityEndpoints(row),
      })),
      identityCount: rows.length,
      recordLink: linked ? contactRecordLinkView(linked, users) : null,
      lifecycle: record?.lifecycle ?? null,
      email: record?.emails[0] ?? rows.find((row) => row.provider === 'email')?.senderKey ?? null,
      phone: record?.phones[0] ?? rows.find((row) => row.provider === 'whatsapp')?.senderKey ?? null,
      openConversations: openCounts.get(contact.id) ?? 0,
      hasOpenSuggestion: suggested.has(contact.id),
      lastSeenAt: rows[0]!.lastSeenAt.toISOString(),
    })
  }
  return summaries
}


/**
 * The contact each CRM record is linked to, as its summary: the join the
 * People list, a lifecycle stage and a contact list's members all make. Only
 * an active link in the team's CRM, from a contact of that team, counts; when
 * two contacts name one record, the one linked first shows it.
 */
export const loadRecordContacts = async (
  deps: ContactReadDeps,
  actor: AuthorizedActionContext,
  authority: CommsCrmAuthority,
  reads: ReadonlyMap<string, ContactRecordRead>,
  scope: CommsConversationScope,
): Promise<Map<string, CommsContactSummary>> => {
  if (reads.size === 0) return new Map()
  const links = await deps.prisma.commsContactRecordLink.findMany({
    where: {
      authorityId: authority.id, revokedAt: null, providerRecordId: { in: [...reads.keys()] },
      contact: { organizationId: authority.organizationId, teamId: authority.teamId, mergedIntoId: null },
    },
    select: { contact: { select: { id: true, teamId: true } }, providerRecordId: true },
    orderBy: [{ linkedAt: 'asc' }, { id: 'asc' }],
  })
  const contactByRecord = new Map<string, Pick<CommsContact, 'id' | 'teamId'>>()
  for (const link of links) {
    if (!contactByRecord.has(link.providerRecordId)) contactByRecord.set(link.providerRecordId, link.contact)
  }
  if (contactByRecord.size === 0) return new Map()
  // Reuse only this request's provider answers. A concurrent relink or authority
  // change must still resolve the new target as the viewer.
  const records: ContactRecordReader = {
    async read(viewer, current, ids) {
      if (current.id !== authority.id || current.updatedAt.getTime() !== authority.updatedAt.getTime()) {
        return deps.records.read(viewer, current, ids)
      }
      const missing = ids.filter((id) => !reads.has(id))
      if (!missing.length) return new Map(reads)
      return new Map([...reads, ...await deps.records.read(viewer, current, missing)])
    },
  }
  const contacts = [...contactByRecord.values()]
  const summaries = await loadContactSummaries({ ...deps, records }, actor, contacts, scope)
  return new Map([...contactByRecord].flatMap(([recordId, contact]) => {
    const summary = summaries.get(contact.id)
    return summary ? [[recordId, summary] as const] : []
  }))
}
