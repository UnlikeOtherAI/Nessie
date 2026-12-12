import { Prisma, type PrismaClient } from '@prisma/client'
import {
  AGENT_STORE_LIMITS,
  type AgentListingVersionStatus,
  type AgentStoreItemState,
  type AgentStorePrepareFailure,
  type AgentStoreRemoved,
} from '@nessie/schemas'

import type { JudgedFinding } from './judge.js'
import {
  agentStoreFindingId,
  lineOfOffset,
  parseStoredFindings,
  preparedTextDigest,
  type StoredAgentStoreFinding,
} from './stored-findings.js'
import type { StructuralFinding } from './structural.js'
import { preparedItemTitle } from './item-text.js'

/**
 * Step 6 of preparing a version, settling (docs/plans/2026-10-05-agent-store/
 * 03-architecture.md → "The prepare job", "Checks"): what the checks found
 * becomes the item's stored findings, each item's state moves, and a version
 * that has finished preparing becomes a draft — or failed, with the reason.
 *
 * Every item write is one statement: a compare-and-set on what the job read,
 * under a shared lock on the version's row, so it lands only while the
 * version still accepts one (`preparing`, `draft`, `changes_requested`) and
 * the item still holds what was checked. A write that finds anything changed
 * lands nothing: the publisher's edit that changed it enqueued the job that
 * checks it. Two runs of the job over one version therefore end in the rows
 * one run would leave. One statement rather than a transaction, so a write
 * never waits on the pool for a transaction slot while four calls settle.
 *
 * Never written here: an item's source text or reference, `included`,
 * `edited`, the listing's words, or any decision but the deletion of those
 * about text the item no longer holds.
 */

/** The version statuses the prepare job may write under; every other one is not its to touch. */
export const AGENT_STORE_PREPARABLE_STATUSES = ['preparing', 'draft', 'changes_requested'] as const

/** The version's row, while it is preparable, locked against a status change until the statement ends. */
const preparableVersion = (versionId: string): Prisma.Sql => Prisma.sql`
  SELECT id FROM agent_listing_versions
  WHERE id = ${versionId}::uuid AND status IN ('preparing', 'draft', 'changes_requested')
  FOR SHARE`

const writtenCount = (rows: Array<{ written: number }>): number => rows[0]?.written ?? 0

/**
 * What an item's row holds: the structural findings, then the judge's — the
 * judge only adds; an answer of "nothing" from it removes nothing — each with
 * its id over the text's digest and its line. Validated against the stored
 * shape before it is written, so the publish side can always read it back.
 */
export const storedFindingsFor = (input: {
  itemId: string
  preparedText: string
  preparedDigest: string
  structural: readonly StructuralFinding[]
  judged: readonly JudgedFinding[]
}): StoredAgentStoreFinding[] => {
  const all = [
    ...input.structural.map((finding) => ({ ...finding, rationale: null })),
    ...input.judged.map((finding) => ({ ...finding, match: null })),
  ]
  const seen = new Set<string>()
  const unique = all.filter((finding) => {
    const key = `${finding.detector}\n${finding.start}\n${finding.end}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  unique.sort((left, right) => left.start - right.start || left.end - right.end
    || (left.detector < right.detector ? -1 : left.detector > right.detector ? 1 : 0))
  return parseStoredFindings(unique.map((finding) => ({
    detector: finding.detector,
    end: finding.end,
    id: agentStoreFindingId({
      detector: finding.detector,
      end: finding.end,
      itemId: input.itemId,
      preparedDigest: input.preparedDigest,
      start: finding.start,
    }),
    line: lineOfOffset(input.preparedText, finding.start),
    match: finding.match,
    rationale: finding.rationale,
    start: finding.start,
  })))
}

/**
 * Claims a version for one run: records the model and the scanner that produce
 * its report, and only while the version is the job's to prepare. False means
 * it is not — published, in review, discarded, failed — and the run does
 * nothing.
 */
export const claimAgentStoreVersion = async (
  prisma: PrismaClient,
  input: { versionId: string; reviewModel: string; scannerVersion: number },
): Promise<boolean> => {
  const { count } = await prisma.agentListingVersion.updateMany({
    where: { id: input.versionId, status: { in: [...AGENT_STORE_PREPARABLE_STATUSES] } },
    data: { reviewModel: input.reviewModel, scannerVersion: input.scannerVersion },
  })
  return count === 1
}

/**
 * A rewrite lands only on an item still `pending`, and moves it to `checking`
 * with its digest; decisions about any other text go with it.
 */
export const writeAgentStoreRewrite = async (
  prisma: PrismaClient,
  input: { versionId: string; itemId: string; text: string; removed: AgentStoreRemoved },
): Promise<boolean> => {
  const digest = preparedTextDigest(input.text)
  const title = preparedItemTitle('document', input.text)
  const rows = await prisma.$queryRaw<Array<{ written: number }>>(Prisma.sql`
    WITH version AS (${preparableVersion(input.versionId)}),
    item AS (
      UPDATE agent_listing_items
      SET prepared_text = ${input.text}, prepared_digest = ${digest}, removed = ${JSON.stringify(input.removed)}::jsonb,
          title = CASE WHEN kind IN ('identity', 'working_rules') THEN title ELSE ${title} END,
          findings = '[]'::jsonb, state = 'checking', updated_at = now()
      WHERE id = ${input.itemId}::uuid AND version_id IN (SELECT id FROM version) AND state = 'pending'
      RETURNING id
    ),
    stale AS (
      UPDATE agent_listing_versions v
      SET finding_decisions = COALESCE((
        SELECT jsonb_agg(elem)
        FROM jsonb_array_elements(v.finding_decisions) elem
        WHERE NOT (elem->>'itemId' = ${input.itemId} AND elem->>'itemDigest' <> ${digest})
      ), '[]'::jsonb)
      WHERE v.id = ${input.versionId}::uuid
        AND EXISTS (SELECT 1 FROM item)
        AND v.finding_decisions <> '[]'::jsonb
    )
    SELECT count(*)::int AS written FROM item
  `)
  return writtenCount(rows) === 1
}

/**
 * The checks' result lands only on an item still `checking` with the digest
 * of the text that was checked: `checked` when the judge ran, `unprepared`
 * when it did not — with the structural findings it has either way.
 */
export const writeAgentStoreFindings = async (
  prisma: PrismaClient,
  input: {
    versionId: string
    itemId: string
    preparedDigest: string
    findings: readonly StoredAgentStoreFinding[]
    state: Extract<AgentStoreItemState, 'checked' | 'unprepared'>
  },
): Promise<boolean> => {
  const findings = JSON.stringify(parseStoredFindings(input.findings))
  const rows = await prisma.$queryRaw<Array<{ written: number }>>(Prisma.sql`
    WITH version AS (${preparableVersion(input.versionId)}),
    item AS (
      UPDATE agent_listing_items
      SET findings = ${findings}::jsonb, state = ${input.state}::"AgentListingItemState", updated_at = now()
      WHERE id = ${input.itemId}::uuid AND version_id IN (SELECT id FROM version)
        AND state = 'checking' AND prepared_digest = ${input.preparedDigest}
      RETURNING id
    ),
    stale AS (
      UPDATE agent_listing_versions v
      SET finding_decisions = COALESCE((
        SELECT jsonb_agg(elem)
        FROM jsonb_array_elements(v.finding_decisions) elem
        WHERE NOT (elem->>'itemId' = ${input.itemId} AND elem->>'itemDigest' <> ${input.preparedDigest})
      ), '[]'::jsonb)
      WHERE v.id = ${input.versionId}::uuid
        AND EXISTS (SELECT 1 FROM item)
        AND v.finding_decisions <> '[]'::jsonb
    )
    SELECT count(*)::int AS written FROM item
  `)
  return writtenCount(rows) === 1
}

/** An item the rewrite could not prepare, still `pending` as it was read. */
export const markAgentStoreItemUnprepared = async (
  prisma: PrismaClient,
  input: { versionId: string; itemId: string },
): Promise<boolean> => {
  const rows = await prisma.$queryRaw<Array<{ written: number }>>(Prisma.sql`
    WITH version AS (${preparableVersion(input.versionId)}),
    item AS (
      UPDATE agent_listing_items
      SET findings = '[]'::jsonb, state = 'unprepared', updated_at = now()
      WHERE id = ${input.itemId}::uuid AND version_id IN (SELECT id FROM version) AND state = 'pending'
      RETURNING id
    )
    SELECT count(*)::int AS written FROM item
  `)
  return writtenCount(rows) === 1
}

export type PreparingVersionNext = {
  status: Extract<AgentListingVersionStatus, 'preparing' | 'draft' | 'failed'>
  failure: AgentStorePrepareFailure | null
}

/** Where a version that is still preparing goes once nothing in it is pending or checking. */
export const nextPreparingStatus = (input: {
  states: readonly AgentStoreItemState[]
  preparedCharacters: number
}): PreparingVersionNext => {
  if (input.states.some((state) => state === 'pending' || state === 'checking')) {
    return { failure: null, status: 'preparing' }
  }
  if (input.states.length > 0 && input.states.every((state) => state === 'unprepared')) {
    return { failure: 'model_unavailable', status: 'failed' }
  }
  if (input.preparedCharacters > AGENT_STORE_LIMITS.versionChars) return { failure: 'over_limit', status: 'failed' }
  return { failure: null, status: 'draft' }
}

/** How far a version has got: items whose checks finished, either way, of all of them. */
export const agentStoreVersionProgress = (states: readonly AgentStoreItemState[]): { total: number; done: number } => ({
  done: states.filter((state) => state === 'checked' || state === 'unprepared').length,
  total: states.length,
})

/**
 * A `preparing` version whose items are all settled becomes a draft, or fails:
 * `model_unavailable` when no item could be prepared, `over_limit` when the
 * rewritten text no longer fits a version. Decided under the version's row
 * lock and written from `preparing` only, so a second run writes nothing; a
 * `draft` being re-checked keeps its status. Returns what the version is now,
 * or null when the job does not decide it.
 */
export const settleAgentStoreVersion = (
  prisma: PrismaClient,
  versionId: string,
): Promise<AgentListingVersionStatus | null> => prisma.$transaction(async (tx) => {
  const [version] = await tx.$queryRaw<Array<{ status: string }>>(Prisma.sql`
    SELECT status::text AS status FROM agent_listing_versions WHERE id = ${versionId}::uuid FOR UPDATE
  `)
  if (version?.status !== 'preparing') return null
  const items = await tx.$queryRaw<Array<{ state: AgentStoreItemState; characters: number }>>(Prisma.sql`
    SELECT state::text AS state, length(prepared_text)::int AS characters
    FROM agent_listing_items WHERE version_id = ${versionId}::uuid
  `)
  const next = nextPreparingStatus({
    preparedCharacters: items.reduce((sum, item) => sum + item.characters, 0),
    states: items.map((item) => item.state),
  })
  if (next.status === 'preparing') return 'preparing'
  await tx.agentListingVersion.update({
    where: { id: versionId },
    data: { failure: next.failure, status: next.status },
  })
  return next.status
}, { maxWait: 10_000, timeout: 15_000 })

/**
 * The last attempt of a job that kept failing: what it held is not prepared,
 * and a version still preparing fails with `internal` — a check that did not
 * run never reads as one that passed.
 */
export const abandonAgentStorePreparation = async (prisma: PrismaClient, versionId: string): Promise<void> => {
  await prisma.$executeRaw(Prisma.sql`
    WITH version AS (${preparableVersion(versionId)})
    UPDATE agent_listing_items SET state = 'unprepared', updated_at = now()
    WHERE version_id IN (SELECT id FROM version) AND state IN ('pending', 'checking')
  `)
  await prisma.agentListingVersion.updateMany({
    where: { id: versionId, status: 'preparing' },
    data: { failure: 'internal', status: 'failed' },
  })
}
