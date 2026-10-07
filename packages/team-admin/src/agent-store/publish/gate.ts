import { createHash } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import {
  evaluateAgentStoreGate,
  isEditableAgentListingVersion,
  type AgentListingVersionStatus,
  type AgentStoreAudience,
  type AgentStoreGate,
} from '@nessie/schemas'

import { AgentStoreError } from '../errors.js'
import {
  FINDING_DECISION_SELECT,
  FINDING_ITEM_SELECT,
  gateItemsOf,
  keptFindingsOf,
  type FindingItemRow,
  type ItemDecisionRow,
} from './findings.js'
import { versionNotEditable, versionNotFound } from './version-rows.js'

/**
 * The gate, in the service (docs/plans/2026-10-05-agent-store/
 * 02-preparation-and-checks.md → "The gate"): loaded from the items' current
 * text and the decisions that still count, then the contract's one pure
 * function — the one the publish screen asks through the version read, so the
 * button and the refusal cannot disagree. At publish and submit it runs under
 * the version's row lock (invariant 5).
 */

type Db = PrismaClient | Prisma.TransactionClient

export type GateFacts = {
  audience: AgentStoreAudience
  audienceAllowed: boolean
  status: AgentListingVersionStatus
  words: { description: string; name: string; summary: string }
}

/** The listing's own words are present: the parts of a listing a reader cannot do without. */
export const listingWordsComplete = (words: GateFacts['words']): boolean =>
  [words.name, words.summary, words.description].every((part) => part.trim().length > 0)

export const evaluateGateOver = (
  facts: GateFacts,
  items: readonly FindingItemRow[],
  decisions: readonly ItemDecisionRow[],
): AgentStoreGate => evaluateAgentStoreGate({
  audience: facts.audience,
  audienceAllowed: facts.audienceAllowed,
  items: gateItemsOf(items, decisions, facts.audience),
  listingComplete: listingWordsComplete(facts.words),
  preparing: facts.status === 'preparing',
})

/**
 * What the published text is bound to: the ordered included items' digests
 * and the decisions that still count. Written on the version at publish and
 * submit, so a published version's items can be shown to be the ones that
 * passed.
 */
export const gateDigestOf = (
  items: readonly FindingItemRow[],
  decisions: readonly ItemDecisionRow[],
  audience: AgentStoreAudience,
): string => {
  const kept = keptFindingsOf(items, decisions, audience)
  const bound = items.filter((item) => item.included).map((item) => ({
    digest: item.preparedDigest,
    id: item.id,
    kept: kept.filter((entry) => entry.item.id === item.id).map((entry) => entry.finding.id).sort(),
  }))
  return createHash('sha256').update(JSON.stringify(bound), 'utf8').digest('hex')
}

export const loadGateRows = async (db: Db, versionId: string) => {
  const [items, decisions] = await Promise.all([
    db.agentListingItem.findMany({ orderBy: { position: 'asc' }, select: FINDING_ITEM_SELECT, where: { versionId } }),
    db.agentListingFindingDecision.findMany({ select: FINDING_DECISION_SELECT, where: { versionId } }),
  ])
  return { decisions, items }
}

/**
 * Takes the version's row lock for the rest of the transaction and answers
 * its status: an edit, a decision, a publish and a reviewer's decision on one
 * version happen one after another, never interleaved.
 */
export const lockVersion = async (
  tx: Prisma.TransactionClient,
  versionId: string,
): Promise<AgentListingVersionStatus> => {
  const rows = await tx.$queryRaw<Array<{ status: AgentListingVersionStatus }>>(Prisma.sql`
    SELECT v."status"::text AS status FROM "agent_listing_versions" v WHERE v."id" = ${versionId}::uuid FOR UPDATE
  `)
  const row = rows[0]
  if (!row) throw versionNotFound()
  return row.status
}

/** The lock, and a refusal unless the version still accepts edits. */
export const lockEditableVersion = async (
  tx: Prisma.TransactionClient,
  versionId: string,
): Promise<AgentListingVersionStatus> => {
  const status = await lockVersion(tx, versionId)
  if (!isEditableAgentListingVersion(status)) throw versionNotEditable({ status })
  return status
}

/** `evaluatePublishGate`: the gate over a version's current rows, and its digest; refuses unless it passes. */
export const evaluatePublishGate = async (
  tx: Prisma.TransactionClient,
  versionId: string,
  facts: GateFacts,
): Promise<{ digest: string; items: FindingItemRow[] }> => {
  const { decisions, items } = await loadGateRows(tx, versionId)
  const gate = evaluateGateOver(facts, items, decisions)
  if (!gate.ready) {
    throw new AgentStoreError('AGENT_STORE_GATE_NOT_PASSED', 'This version cannot be published yet.', { gate })
  }
  return { digest: gateDigestOf(items, decisions, facts.audience), items }
}
