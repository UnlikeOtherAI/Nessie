import { DEFAULT_SALES_STAGES, SalesStageListSchema, type SalesStage } from '@nessie/schemas'
import { visibleSalesRelationship } from '@nessie/team-admin'
import type { Prisma, PrismaClient } from '@prisma/client'
import type {
  AuthorizedActionContext,
  CommsConversationStageCounts,
  CommsLifecycleStage,
} from '@nessie/schemas'

import { commsConversationWhere, type CommsConversationScope } from './conversation-query.js'
import { loadContactRecords, type ContactReadDeps } from './contacts/read.js'
import type { CommsStagesReader } from './overview-lifecycle.js'

/**
 * Lifecycle stages in the Inbox (docs/plans/2026-09-28-comms/inbox.md §2, §6):
 * a row's stage, the list narrowed to one stage, and the menu's open count per
 * stage. A stage lives in the team's CRM, never in Nessie, so each is a live
 * read of the contacts' linked records under the viewer — one CRM request per
 * record, cached for a minute (`contacts/record-reader.ts`) — and the names
 * come from the stage list the Dashboard and the Contacts menu read.
 */

/**
 * How many linked contacts one stage read may ask the CRM about. Beyond it a
 * filter or a count would cost more CRM requests than a list may make, so it
 * answers `unavailable` rather than an estimate.
 */
export const COMMS_STAGE_CONTACT_LIMIT = 200

type StageReads = { state: 'ready'; stages: Map<string, string> } | { state: 'unavailable' }

/**
 * Each linked contact's stage key. A record the viewer may not read has no
 * stage for them; a CRM that did not answer makes the whole read unavailable,
 * because a stage it could not read is not a stage the contact is outside.
 */
const readContactStages = async (
  deps: ContactReadDeps,
  actor: AuthorizedActionContext,
  contactIds: string[],
): Promise<StageReads> => {
  if (contactIds.length > COMMS_STAGE_CONTACT_LIMIT) return { state: 'unavailable' }
  const stages = new Map<string, string>()
  for (const [contactId, { read }] of await loadContactRecords(deps, actor, contactIds)) {
    if (read.status === 'unavailable') return { state: 'unavailable' }
    if (read.status === 'ready' && read.record.lifecycle) stages.set(contactId, read.record.lifecycle)
  }
  return { state: 'ready', stages }
}

/**
 * The contacts in `stage` among those reached by the conversations `where`
 * matches, or `unavailable`. Only contacts with a live record link are read.
 */
export const commsContactsInStage = async (
  deps: ContactReadDeps,
  actor: AuthorizedActionContext,
  where: Prisma.CommsConversationWhereInput,
  stage: string,
): Promise<string[] | 'unavailable'> => {
  const links = await deps.prisma.commsContactRecordLink.findMany({
    where: {
      revokedAt: null,
      contact: { identities: { some: { streams: { some: { conversations: { some: { conversation: where } } } } } } },
    },
    select: { contactId: true },
    distinct: ['contactId'],
    take: COMMS_STAGE_CONTACT_LIMIT + 1,
  })
  const reads = await readContactStages(deps, actor, links.map((link) => link.contactId))
  if (reads.state === 'unavailable') return 'unavailable'
  return [...reads.stages].flatMap(([contactId, key]) => key === stage ? [contactId] : [])
}

/**
 * Open conversations per stage, counted exactly as the Inbox filters them: a
 * conversation is in every stage one of its streams' contacts is in, so a
 * stage row's count is the rows it opens.
 */
export const countOpenCommsConversationsByStage = async (
  deps: ContactReadDeps,
  actor: AuthorizedActionContext,
  scope: CommsConversationScope,
  teamId: string | undefined,
): Promise<CommsConversationStageCounts> => {
  const rows = await deps.prisma.commsConversation.findMany({
    where: commsConversationWhere(scope, { state: 'open', teamId }),
    select: { streams: { select: { stream: { select: { identity: { select: { contactId: true } } } } } } },
  })
  const contactsOf = rows.map((row) => new Set(row.streams.flatMap(({ stream }) =>
    stream.identity ? [stream.identity.contactId] : [])))
  const reached = [...new Set(contactsOf.flatMap((contacts) => [...contacts]))]
  const linked = reached.length === 0 ? [] : await deps.prisma.commsContactRecordLink.findMany({
    where: { contactId: { in: reached }, revokedAt: null },
    select: { contactId: true },
    distinct: ['contactId'],
  })
  const reads = await readContactStages(deps, actor, linked.map((link) => link.contactId))
  if (reads.state === 'unavailable') return reads
  const counts = new Map<string, number>()
  for (const contacts of contactsOf) {
    const stages = new Set([...contacts].flatMap((contactId) => reads.stages.get(contactId) ?? []))
    for (const stage of stages) counts.set(stage, (counts.get(stage) ?? 0) + 1)
  }
  return { state: 'ready', stages: [...counts].map(([key, count]) => ({ key, count })) }
}

/**
 * Each team's stage names by key, from its CRM's stage list. A team whose
 * list is not ready names no stage, so its rows carry none.
 */
export const loadCommsStageNames = async (
  stages: CommsStagesReader,
  actor: AuthorizedActionContext,
  requestId: string,
  teamIds: string[],
): Promise<Map<string, Map<string, CommsLifecycleStage>>> => new Map(await Promise.all([...new Set(teamIds)]
  .map(async (teamId) => {
    const summary = await stages(actor, requestId, teamId)
    const names = new Map(summary.state === 'ready'
      ? summary.stages.map((stage) => [stage.key, { key: stage.key, label: stage.label,
        ...(stage.icon ? { icon: stage.icon } : {}), ...(stage.color ? { color: stage.color } : {}) }] as const) : [])
    return [teamId, names] as const
  })))

/** A row's stage: its key with the name its team's CRM lists it under, or none. */
export const commsLifecycleStage = (
  names: Map<string, CommsLifecycleStage> | undefined,
  key: string | null,
): CommsLifecycleStage | null => {
  return key ? names?.get(key) ?? null : null
}

/** Null means this team still uses legacy queue reads, including its existing CRM badge. */
export const readInboxSalesStages = async (prisma: PrismaClient, scope: CommsConversationScope) => {
  const team = await prisma.team.findFirst({
    where: { id: { in: scope.teamIds }, project: { organizationId: scope.organizationId } },
    select: { salesLifecycleReadyAt: true, salesStages: true } })
  return team?.salesLifecycleReadyAt ? SalesStageListSchema.parse(team.salesStages ?? DEFAULT_SALES_STAGES) : null
}

/** Resolve only the visible relationships on this page. A multi-party conversation is counted once per
 * stage. Its badge prefers the requested stage, otherwise the first matching configured stage. */
export const inboxSalesBadges = async (prisma: PrismaClient, scope: CommsConversationScope,
  stages: SalesStage[], ids: string[], selected?: string): Promise<Map<string, CommsLifecycleStage>> => {
  const badges = new Map<string, CommsLifecycleStage>()
  if (!ids.length) return badges
  const visible = scope.endpoints.map(e => e.id)
  const permitted = visibleSalesRelationship(scope.teamIds, visible)
  const relationships = await prisma.commsConversationStream.findMany({
    where: { conversationId: { in: ids }, conversation: { organizationId: scope.organizationId },
      stream: { endpointId: { in: visible }, salesRelationship: permitted } },
    select: { conversationId: true,
      stream: { select: { salesRelationship: { where: permitted, select: { stage: true } } } } },
  })
  const keys = new Map<string, Set<string>>()
  for (const { conversationId, stream } of relationships) {
    if (!stream.salesRelationship) continue
    const seen = keys.get(conversationId) ?? new Set<string>()
    seen.add(stream.salesRelationship.stage)
    keys.set(conversationId, seen)
  }
  for (const [id, seen] of keys) {
    const stage = stages.find(s => seen.has(s.key) && (!selected || selected === s.key))
    if (stage) badges.set(id, { key: stage.key, label: stage.label, color: stage.color, mark: stage.mark })
  }
  return badges
}
