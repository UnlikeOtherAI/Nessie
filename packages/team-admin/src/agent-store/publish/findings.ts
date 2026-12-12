import type { Prisma, PrismaClient } from '@prisma/client'
import { parseAgentListingFindingDecisions } from '@nessie/db'
import type {
  AgentStoreAudience,
  AgentStoreFinding,
  AgentStoreFindingDetail,
  AgentStoreItemKind,
} from '@nessie/schemas'

import {
  currentFindingDecisions,
  parseStoredFindings,
  toWireFinding,
  toWireFindingDetail,
  type AgentStoreFindingDecisionRow,
} from '../checks/stored-findings.js'

/**
 * Reading an item's findings, the one way every read does it
 * (docs/plans/2026-10-05-agent-store/03-architecture.md → "Checks"): the
 * stored column through `parseStoredFindings` (which throws, so an unreadable
 * column stops the gate rather than passing for "nothing found"), decisions
 * through `currentFindingDecisions` (a decision about other text is void),
 * and the wire form for the version's current audience. An item that is not
 * `checked` reports no findings and counts as unchecked.
 */

/** The item columns a finding read needs. */
export const FINDING_ITEM_SELECT = {
  findings: true,
  id: true,
  included: true,
  kind: true,
  preparedDigest: true,
  state: true,
  title: true,
} satisfies Prisma.AgentListingItemSelect

export type FindingItemRow = {
  findings: Prisma.JsonValue
  id: string
  included: boolean
  kind: AgentStoreItemKind
  preparedDigest: string
  state: string
  title: string
}

export type ItemDecisionRow = AgentStoreFindingDecisionRow & { itemId: string }

export const loadVersionFindingDecisions = async (
  db: PrismaClient | Prisma.TransactionClient,
  versionId: string,
  itemId?: string,
): Promise<ItemDecisionRow[]> => {
  const row = await db.agentListingVersion.findUnique({
    where: { id: versionId },
    select: { findingDecisions: true },
  })
  const all = parseAgentListingFindingDecisions(row?.findingDecisions)
  return itemId ? all.filter((decision) => decision.itemId === itemId) : all
}

const decisionsFor = (item: FindingItemRow, decisions: readonly ItemDecisionRow[]) =>
  currentFindingDecisions(item, decisions.filter((decision) => decision.itemId === item.id))

const storedFindingsOf = (item: FindingItemRow) => (item.state === 'checked' ? parseStoredFindings(item.findings) : [])

export const wireFindingsOf = (
  item: FindingItemRow,
  decisions: readonly ItemDecisionRow[],
  input: { audience: AgentStoreAudience; viewerUserId: string | null },
): AgentStoreFinding[] => {
  const current = decisionsFor(item, decisions)
  return storedFindingsOf(item).map((stored) => toWireFinding(stored, {
    audience: input.audience,
    decision: current.get(stored.id) ?? null,
    viewerUserId: input.viewerUserId,
  }))
}

/** With the judge's reason: only for a listing's managers and a reviewer, never an installer. */
export const wireFindingDetailsOf = (
  item: FindingItemRow,
  decisions: readonly ItemDecisionRow[],
  input: { audience: AgentStoreAudience; viewerUserId: string | null },
): AgentStoreFindingDetail[] => {
  const current = decisionsFor(item, decisions)
  return storedFindingsOf(item).map((stored) => toWireFindingDetail(stored, {
    audience: input.audience,
    decision: current.get(stored.id) ?? null,
    viewerUserId: input.viewerUserId,
  }))
}

/** The gate's view of every item, for `evaluateAgentStoreGate`. */
export const gateItemsOf = (
  items: readonly FindingItemRow[],
  decisions: readonly ItemDecisionRow[],
  audience: AgentStoreAudience,
) => items.map((item) => ({
  checked: item.state === 'checked',
  findings: wireFindingsOf(item, decisions, { audience, viewerUserId: null }),
  included: item.included,
}))

/** Findings the publisher kept on included items: a decision that still counts, on a finding that asks for one. */
export const keptFindingsOf = (
  items: readonly FindingItemRow[],
  decisions: readonly ItemDecisionRow[],
  audience: AgentStoreAudience,
): Array<{ finding: AgentStoreFinding; item: FindingItemRow }> =>
  items.flatMap((item) => (item.included
    ? wireFindingsOf(item, decisions, { audience, viewerUserId: null })
      .filter((finding) => finding.decision !== null)
      .map((finding) => ({ finding, item }))
    : []))
