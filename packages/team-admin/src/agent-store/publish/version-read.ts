import type { PrismaClient } from '@prisma/client'
import {
  AgentStoreCategorySchema,
  AgentStorePrepareFailureSchema,
  AgentStoreRemovedSchema,
  isEditableAgentListingVersion,
  type AgentStoreRemoved,
  type AgentStoreVersionDetail,
  type AgentStoreVersionItemDetail,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { publishAudiencesFor, type AgentStoreAuthorityDeps } from '../authority.js'
import { ITEM_SUMMARY_SELECT, loadItemLengths, presentItemSummary } from '../catalogue/items.js'
import { AgentStoreError } from '../errors.js'
import { FINDING_DECISION_SELECT, FINDING_ITEM_SELECT, wireFindingDetailsOf, wireFindingsOf } from './findings.js'
import { evaluateGateOver } from './gate.js'
import { loadManagedVersion, type ManagedVersion } from './version-rows.js'

/**
 * A version as its publisher reads it (step 2 of publishing). Confined to the
 * listing's managers in its own team; the original text is returned by
 * `readVersionItem` alone, and only while the version is editable.
 */

const NO_REMOVALS: AgentStoreRemoved = { links: 0, numbers: 0, organisations: 0, other: 0, people: 0 }

/** What the rewrite says it took out; `{}` until it has run. */
const removedOf = (value: unknown): AgentStoreRemoved => {
  const parsed = AgentStoreRemovedSchema.safeParse(value)
  return parsed.success ? parsed.data : NO_REMOVALS
}

const sumRemoved = (all: readonly AgentStoreRemoved[]): AgentStoreRemoved =>
  all.reduce((total, removed) => ({
    links: total.links + removed.links,
    numbers: total.numbers + removed.numbers,
    organisations: total.organisations + removed.organisations,
    other: total.other + removed.other,
    people: total.people + removed.people,
  }), NO_REMOVALS)

/** Neither instruction document nor the listing's own words can be left out. */
export const ITEMS_ALWAYS_INCLUDED = new Set(['listing', 'identity', 'working_rules'])

export const presentVersionDetail = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  managed: ManagedVersion,
): Promise<AgentStoreVersionDetail> => {
  const { listing, version } = managed
  const [rows, decisions, sourceAgent] = await Promise.all([
    prisma.agentListingItem.findMany({
      orderBy: { position: 'asc' },
      select: { ...ITEM_SUMMARY_SELECT, ...FINDING_ITEM_SELECT, edited: true, removed: true },
      where: { versionId: version.id },
    }),
    prisma.agentListingFindingDecision.findMany({ select: FINDING_DECISION_SELECT, where: { versionId: version.id } }),
    managed.authority.sourceAgentAlive && listing.sourceAgentId
      ? prisma.agent.findUnique({ select: { name: true }, where: { id: listing.sourceAgentId } })
      : null,
  ])
  const lengths = await loadItemLengths(prisma, rows.map((row) => row.id))
  const audiences = publishAudiencesFor(actor)
  const viewer = { audience: version.audience, viewerUserId: actor.actor.actorId }
  const failure = version.failure === null ? null : AgentStorePrepareFailureSchema.safeParse(version.failure)
  return {
    agentId: sourceAgent && listing.sourceAgentId ? listing.sourceAgentId : null,
    agentName: sourceAgent?.name ?? listing.name,
    audience: version.audience,
    audiences,
    failure: failure === null ? null : failure.success ? failure.data : 'internal',
    gate: evaluateGateOver({
      audience: version.audience,
      audienceAllowed: audiences.includes(version.audience),
      status: version.status,
      words: version,
    }, rows, decisions),
    id: version.id,
    items: rows.map((row) => ({
      ...presentItemSummary(row, lengths.get(row.id) ?? 0),
      canExclude: !ITEMS_ALWAYS_INCLUDED.has(row.kind),
      edited: row.edited,
      findings: wireFindingsOf(row, decisions, viewer),
      included: row.included,
      removed: removedOf(row.removed),
      state: row.state,
    })),
    listing: {
      category: AgentStoreCategorySchema.parse(version.category),
      changeNote: version.changeNote,
      description: version.description,
      name: version.name,
      role: version.role,
      summary: version.summary,
    },
    number: version.number,
    progress: {
      done: rows.filter((row) => row.state === 'checked' || row.state === 'unprepared').length,
      total: rows.length,
    },
    removed: sumRemoved(rows.filter((row) => row.included).map((row) => removedOf(row.removed))),
    reviewNote: version.status === 'changes_requested' ? version.reviewNote : null,
    showPublisher: version.showPublisher,
    slug: listing.slug,
    status: version.status,
    submittedAt: version.submittedAt ? version.submittedAt.toISOString() : null,
    updatedAt: version.updatedAt.toISOString(),
  }
}

/** `GET /api/v1/agents/agent-store/versions/:versionId` — the listing's managers. */
export const getVersionDetail = async (
  prisma: PrismaClient,
  deps: AgentStoreAuthorityDeps,
  actor: AuthorizedActionContext,
  versionId: string,
): Promise<AgentStoreVersionDetail> =>
  presentVersionDetail(prisma, actor, await loadManagedVersion(prisma, deps, actor, versionId))

/**
 * `GET /api/v1/agents/agent-store/versions/:versionId/items/:itemId` — one item for its
 * publisher: the prepared text, the original while the version is editable,
 * and every finding with the judge's reason.
 */
export const readVersionItem = async (
  prisma: PrismaClient,
  deps: AgentStoreAuthorityDeps,
  actor: AuthorizedActionContext,
  versionId: string,
  itemId: string,
): Promise<AgentStoreVersionItemDetail> => {
  const { version } = await loadManagedVersion(prisma, deps, actor, versionId)
  const [item, decisions] = await Promise.all([
    prisma.agentListingItem.findFirst({
      select: { ...FINDING_ITEM_SELECT, preparedText: true, sourceText: true },
      where: { id: itemId, versionId: version.id },
    }),
    prisma.agentListingFindingDecision.findMany({
      select: FINDING_DECISION_SELECT, where: { itemId, versionId: version.id },
    }),
  ])
  if (!item) throw new AgentStoreError('AGENT_STORE_ITEM_NOT_FOUND', 'Item not found')
  return {
    findings: wireFindingDetailsOf(item, decisions, { audience: version.audience, viewerUserId: actor.actor.actorId }),
    id: item.id,
    preparedText: item.preparedText,
    sourceText: isEditableAgentListingVersion(version.status) ? item.sourceText : null,
  }
}
