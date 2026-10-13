import type { AgentListingItemKind, AgentListingItemState, PrismaClient } from '@prisma/client'
import { AgentStorePrepareJobPayloadSchema, type AgentStorePrepareJobPayload } from '@nessie/schemas'
import {
  AGENT_STORE_SCANNER_VERSION,
  AgentSnapshotConfigSchema,
  AgentStorePreparationInterrupted,
  abandonAgentStorePreparation,
  buildPrivateIdentifierInventory,
  claimAgentStoreVersion,
  judgeItems,
  markAgentStoreItemUnprepared,
  preparedTextDigest,
  rewriteItems,
  runStructuralDetectors,
  settleAgentStoreVersion,
  storedFindingsFor,
  writeAgentStoreFindings,
  writeAgentStoreRewrite,
  type AgentStoreModelOptions,
  type PrivateIdentifierInventoryDeps,
  type StructuralFinding,
} from '@nessie/team-admin'

import { createAgentStoreModelCall, type AgentStoreModelDeps } from './agent-store-prepare-model.js'

/**
 * `agent_store.prepare` — one version's preparation
 * (docs/plans/2026-10-05-agent-store/03-architecture.md → "The prepare job";
 * 02-preparation-and-checks.md is the specification).
 *
 * The job reads item states and nothing else, so one payload serves the first
 * preparation, a retry and the re-check after a publisher's edit:
 *
 * ```text
 * pending items (never the listing's own):  rewrite → prepared text; checking
 * checking items:                           structural detectors, then the judge → findings; checked
 * no item pending or checking:              a preparing version → draft, or failed with its reason
 * ```
 *
 * Horizontal scaling (invariant 12): no state outside the database. The run
 * claims its version by a conditional update — only a version that is
 * preparing, a draft or sent back for changes is the job's — and every item
 * write is a compare-and-set on what was read, under a shared lock on the
 * version's row (`settle.ts`). A write whose item changed meanwhile lands
 * nothing and the job that change enqueued checks it, so two runs over one
 * version end in the rows one run would. A drain stops the run without
 * deciding anything and hands the job back; the last failed attempt leaves
 * what it held unprepared and fails a preparing version as `internal`.
 */

export type AgentStorePrepareDeps = AgentStoreModelDeps & PrivateIdentifierInventoryDeps & {
  /** Reports what an operator must see: a capped inventory, a row the other side wrote wrongly. */
  log?: (event: Record<string, unknown>) => void
}

export type AgentStorePrepareJob = { payload: unknown; attempt: number; maxAttempts: number }

type ItemRow = {
  id: string
  kind: AgentListingItemKind
  state: AgentListingItemState
  sourceText: string | null
  preparedText: string
  preparedDigest: string
}

const loadItems = (prisma: PrismaClient, versionId: string): Promise<ItemRow[]> =>
  prisma.agentListingItem.findMany({
    where: { versionId },
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    select: { id: true, kind: true, preparedDigest: true, preparedText: true, sourceText: true, state: true },
  })

const defaultLog = (event: Record<string, unknown>): void => {
  console.warn(JSON.stringify({ service: 'worker', ...event }))
}

/**
 * Step 3: what is pending is rewritten. An item that cannot be — the
 * listing's own words, or one with no original — is not prepared.
 */
const rewritePending = async (
  deps: AgentStorePrepareDeps,
  items: readonly ItemRow[],
  input: { versionId: string; model: AgentStoreModelOptions },
): Promise<void> => {
  const { prisma } = deps
  const { versionId } = input
  const log = deps.log ?? defaultLog
  const pending = items.filter((item) => item.state === 'pending')
  const rewritable = pending.filter((item) => item.kind !== 'listing' && item.sourceText !== null)
  for (const item of pending.filter((candidate) => !rewritable.includes(candidate))) {
    log({ event: 'agent_store.prepare.unrewritable_item', itemId: item.id, kind: item.kind, versionId })
    await markAgentStoreItemUnprepared(prisma, { itemId: item.id, versionId })
  }
  await rewriteItems(rewritable.map((item) => ({ id: item.id, kind: item.kind, text: item.sourceText ?? '' })), {
    ...input.model,
    onSettled: async (outcomes) => {
      for (const outcome of outcomes) {
        if (outcome.status === 'rewritten') {
          await writeAgentStoreRewrite(prisma, {
            itemId: outcome.id, removed: outcome.removed, text: outcome.text, versionId,
          })
        } else {
          await markAgentStoreItemUnprepared(prisma, { itemId: outcome.id, versionId })
        }
      }
    },
  })
}

/** Steps 4 and 5: every item waiting to be checked — rewritten, edited, the listing's own words. */
const checkWaiting = async (
  deps: AgentStorePrepareDeps,
  items: readonly ItemRow[],
  input: {
    payload: AgentStorePrepareJobPayload
    sourceAgentId: string | null
    role: string
    config: unknown
    model: AgentStoreModelOptions
  },
): Promise<void> => {
  const { prisma } = deps
  const log = deps.log ?? defaultLog
  const { organizationId, versionId } = input.payload
  const checking: ItemRow[] = []
  for (const item of items.filter((candidate) => candidate.state === 'checking')) {
    // The digest is the text's. A row whose digest is not cannot be checked, and must not pass for checked.
    if (preparedTextDigest(item.preparedText) === item.preparedDigest) {
      checking.push(item)
      continue
    }
    log({ event: 'agent_store.prepare.digest_mismatch', itemId: item.id, versionId })
    await writeAgentStoreFindings(prisma, {
      findings: [], itemId: item.id, preparedDigest: item.preparedDigest, state: 'unprepared', versionId,
    })
  }
  if (checking.length === 0) return

  const config = AgentSnapshotConfigSchema.parse(input.config)
  const inventory = await buildPrivateIdentifierInventory(
    prisma,
    { organizationId, sourceAgentId: input.sourceAgentId },
    { readOrganizationHostLabel: deps.readOrganizationHostLabel },
  )
  if (inventory.capped) {
    log({ event: 'agent_store.prepare.inventory_capped', omitted: inventory.omitted, organizationId, versionId })
  }
  const identical = new Map<string, number>()
  for (const item of items) {
    if (item.preparedText !== '') identical.set(item.preparedDigest, (identical.get(item.preparedDigest) ?? 0) + 1)
  }
  // Run per item as its judgement lands, so a large version's scanning is spread between writes
  // rather than holding the worker's event loop for all of it at once.
  const structuralOf = (item: ItemRow): StructuralFinding[] => runStructuralDetectors(item.preparedText, {
    identicalItems: identical.get(item.preparedDigest) ?? 1,
    inventory,
    kind: item.kind,
  })
  const byId = new Map<string, ItemRow>(checking.map((item): [string, ItemRow] => [item.id, item]))

  await judgeItems(checking.map((item) => ({ id: item.id, kind: item.kind, text: item.preparedText })), {
    ...input.model,
    context: {
      apps: config.apps.map((app) => app.name),
      grants: config.grants,
      role: input.role,
      tools: config.tools.map((tool) => tool.id),
    },
    onSettled: async (outcomes) => {
      for (const outcome of outcomes) {
        const item = byId.get(outcome.id)
        if (!item) continue
        await writeAgentStoreFindings(prisma, {
          findings: storedFindingsFor({
            itemId: item.id,
            judged: outcome.status === 'judged' ? outcome.findings : [],
            preparedDigest: item.preparedDigest,
            preparedText: item.preparedText,
            structural: structuralOf(item),
          }),
          itemId: item.id,
          preparedDigest: item.preparedDigest,
          state: outcome.status === 'judged' ? 'checked' : 'unprepared',
          versionId,
        })
      }
    },
  })
}

export const executeAgentStorePrepareJob = async (
  deps: AgentStorePrepareDeps,
  job: AgentStorePrepareJob,
  options: { signal?: AbortSignal } = {},
): Promise<void> => {
  // A payload that does not parse is a failed job, never a guess.
  const payload = AgentStorePrepareJobPayloadSchema.parse(job.payload)
  const { prisma } = deps
  const version = await prisma.agentListingVersion.findFirst({
    where: { id: payload.versionId, listing: { organizationId: payload.organizationId, teamId: payload.teamId } },
    select: { config: true, listing: { select: { sourceAgentId: true } }, role: true },
  })
  if (!version) return
  const claimed = await claimAgentStoreVersion(prisma, {
    reviewModel: `${deps.reviewModel.provider}/${deps.reviewModel.model}`,
    scannerVersion: AGENT_STORE_SCANNER_VERSION,
    versionId: payload.versionId,
  })
  if (!claimed) return

  const model: AgentStoreModelOptions = {
    call: createAgentStoreModelCall(deps, {
      organizationId: payload.organizationId,
      origin: payload.origin,
      sourceAgentId: version.listing.sourceAgentId,
      teamId: payload.teamId,
      versionId: payload.versionId,
    }),
    ...(options.signal ? { signal: options.signal } : {}),
  }
  try {
    await rewritePending(deps, await loadItems(prisma, payload.versionId), { model, versionId: payload.versionId })
    await checkWaiting(deps, await loadItems(prisma, payload.versionId), {
      config: version.config,
      model,
      payload,
      role: version.role,
      sourceAgentId: version.listing.sourceAgentId,
    })
    await settleAgentStoreVersion(prisma, payload.versionId)
  } catch (error) {
    // Interrupted: the queue's signal fired, so this worker is draining or has
    // lost the claim. Nothing is decided and nothing abandoned; the item states
    // are where the next run resumes. The queue releases a drained job without
    // spending an attempt and counts a lost claim as the failure it is.
    if (error instanceof AgentStorePreparationInterrupted || options.signal?.aborted) {
      throw error
    }
    if (job.attempt >= job.maxAttempts) await abandonAgentStorePreparation(prisma, payload.versionId)
    throw error
  }
}
