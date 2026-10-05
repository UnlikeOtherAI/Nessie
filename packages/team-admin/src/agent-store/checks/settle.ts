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

/**
 * Step 6 of preparing a version, settling (docs/plans/2026-10-05-agent-store/
 * 03-architecture.md → "The prepare job", "Checks"): what the checks found
 * becomes the item's stored findings, each item's state moves, and a version
 * that has finished preparing becomes a draft — or failed, with the reason.
 *
 * Every write is a compare-and-set on what the job read, taken under a shared
 * lock on the version's row, so it lands only while the version still accepts
 * one (`preparing`, `draft`, `changes_requested`) and the item still holds
 * what was checked. A write that finds anything changed lands nothing: the
 * publisher's edit that changed it enqueued the job that checks it. Two runs
 * of the job over one version therefore end in the rows one run would leave.
 *
 * Never written here: an item's source text or reference, `included`,
 * `edited`, the listing's words, or any decision but the deletion of those
 * about text the item no longer holds.
 */

/** The version statuses the prepare job may write under; every other one is not its to touch. */
export const AGENT_STORE_PREPARABLE_STATUSES = ['preparing', 'draft', 'changes_requested'] as const

const isPreparable = (status: string): boolean =>
  (AGENT_STORE_PREPARABLE_STATUSES as readonly string[]).includes(status)

type Transaction = Prisma.TransactionClient

/** The version's row, locked against a status change (publish, submit, discard) until this transaction ends. */
const versionAcceptsWrites = async (tx: Transaction, versionId: string): Promise<boolean> => {
  const rows = await tx.$queryRaw<Array<{ status: string }>>(Prisma.sql`
    SELECT status::text AS status FROM agent_listing_versions WHERE id = ${versionId}::uuid FOR SHARE
  `)
  return rows[0] !== undefined && isPreparable(rows[0].status)
}

/** Decisions about text the item no longer holds are void already (`currentFindingDecisions`); these go. */
const deleteStaleDecisions = (tx: Transaction, itemId: string, preparedDigest: string) =>
  tx.agentListingFindingDecision.deleteMany({ where: { itemDigest: { not: preparedDigest }, itemId } })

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

/** A rewrite lands only on an item still `pending`, and moves it to `checking` with its digest. */
export const writeAgentStoreRewrite = (
  prisma: PrismaClient,
  input: { versionId: string; itemId: string; text: string; removed: AgentStoreRemoved },
): Promise<boolean> => prisma.$transaction(async (tx) => {
  if (!await versionAcceptsWrites(tx, input.versionId)) return false
  const preparedDigest = preparedTextDigest(input.text)
  const { count } = await tx.agentListingItem.updateMany({
    where: { id: input.itemId, state: 'pending', versionId: input.versionId },
    data: { findings: [], preparedDigest, preparedText: input.text, removed: input.removed, state: 'checking' },
  })
  if (count === 0) return false
  await deleteStaleDecisions(tx, input.itemId, preparedDigest)
  return true
})

/**
 * The checks' result lands only on an item still `checking` with the digest
 * of the text that was checked: `checked` when the judge ran, `unprepared`
 * when it did not — with the structural findings it has either way.
 */
export const writeAgentStoreFindings = (
  prisma: PrismaClient,
  input: {
    versionId: string
    itemId: string
    preparedDigest: string
    findings: readonly StoredAgentStoreFinding[]
    state: Extract<AgentStoreItemState, 'checked' | 'unprepared'>
  },
): Promise<boolean> => prisma.$transaction(async (tx) => {
  if (!await versionAcceptsWrites(tx, input.versionId)) return false
  const { count } = await tx.agentListingItem.updateMany({
    where: { id: input.itemId, preparedDigest: input.preparedDigest, state: 'checking', versionId: input.versionId },
    data: { findings: parseStoredFindings(input.findings), state: input.state },
  })
  if (count === 0) return false
  await deleteStaleDecisions(tx, input.itemId, input.preparedDigest)
  return true
})

/** An item the rewrite could not prepare, still `pending` as it was read. */
export const markAgentStoreItemUnprepared = (
  prisma: PrismaClient,
  input: { versionId: string; itemId: string },
): Promise<boolean> => prisma.$transaction(async (tx) => {
  if (!await versionAcceptsWrites(tx, input.versionId)) return false
  const { count } = await tx.agentListingItem.updateMany({
    where: { id: input.itemId, state: 'pending', versionId: input.versionId },
    data: { findings: [], state: 'unprepared' },
  })
  return count === 1
})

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
 * rewritten text no longer fits a version. One conditional update from
 * `preparing`, so a second run writes nothing; a `draft` being re-checked
 * keeps its status. Returns what the version is now, or null when the job does
 * not decide it.
 */
export const settleAgentStoreVersion = async (
  prisma: PrismaClient,
  versionId: string,
): Promise<AgentListingVersionStatus | null> => prisma.$transaction(async (tx) => {
  const [version] = await tx.$queryRaw<Array<{ status: string }>>(Prisma.sql`
    SELECT status::text AS status FROM agent_listing_versions WHERE id = ${versionId}::uuid FOR UPDATE
  `)
  if (version?.status !== 'preparing') return null
  const items = await tx.agentListingItem.findMany({
    where: { versionId },
    select: { preparedText: true, state: true },
  })
  const next = nextPreparingStatus({
    preparedCharacters: items.reduce((sum, item) => sum + item.preparedText.length, 0),
    states: items.map((item) => item.state),
  })
  if (next.status === 'preparing') return 'preparing'
  await tx.agentListingVersion.update({
    where: { id: versionId },
    data: { failure: next.failure, status: next.status },
  })
  return next.status
})

/**
 * The last attempt of a job that kept failing: what it held is not prepared,
 * and a version still preparing fails with `internal` — a check that did not
 * run never reads as one that passed.
 */
export const abandonAgentStorePreparation = async (prisma: PrismaClient, versionId: string): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    if (!await versionAcceptsWrites(tx, versionId)) return
    await tx.agentListingItem.updateMany({
      where: { state: { in: ['pending', 'checking'] }, versionId },
      data: { state: 'unprepared' },
    })
  })
  await prisma.agentListingVersion.updateMany({
    where: { id: versionId, status: 'preparing' },
    data: { failure: 'internal', status: 'failed' },
  })
}
