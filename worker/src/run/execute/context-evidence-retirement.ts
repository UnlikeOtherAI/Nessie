import { Prisma } from '@prisma/client'
import { workEvidenceInUse, type RunWorkState } from './run-work-state.js'

/**
 * Originals newer than this stay retained while older ones are retired, so a
 * result the model was just handed (and an archive a concurrent working-view
 * save is about to reference) keeps its original.
 */
export const EVIDENCE_RETIREMENT_MIN_AGE_MS = 10 * 60_000

/** A retired original answers a request plainly; it never ends the run. */
export class ContextEvidenceRetiredError extends Error {
  override readonly name = 'ContextEvidenceRetiredError'
  constructor() {
    super('The original of this result is no longer kept. This run archived more than its evidence '
      + 'allowance, so originals that did not fit were retired to let the work continue. The '
      + 'shortened version already in the conversation is what remains; run the tool again if you '
      + 'need the full content.')
  }
}

type ViewSpan = { source: { id: string }; format?: 'json'; evidenceRef?: unknown }
type StoredView = { manifest?: { blocks?: Array<{ id: string; evidenceRef?: unknown }> }; spanSources?: ViewSpan[]
  work?: RunWorkState }

/**
 * A span the next edit can still select: an evidence read the model asked for
 * (`format: 'json'`), or the exact archive of a group still in the view. A
 * `block:` span outlives its block when compaction or an edit evicts it; the
 * edit validator rejects it from then on, so it protects nothing.
 */
export const isExpandableSpan = (blocks: ReadonlyArray<{ id: string }>, span: ViewSpan): boolean =>
  span.format === 'json' || blocks.some(block => span.source.id === `block:${block.id}`)

const referencedEvidence = (view: unknown, into: Set<string>, runId: string): void => {
  if (!view || typeof view !== 'object') return
  const stored = view as StoredView
  // What the open plan and the current condensation epoch rely on.
  if (stored.work?.version === 1) for (const id of workEvidenceInUse(stored.work, runId)) into.add(id)
  const blocks = stored.manifest?.blocks ?? []
  for (const block of blocks) {
    if (typeof block.evidenceRef === 'string') into.add(block.evidenceRef)
  }
  for (const span of stored.spanSources ?? []) {
    if (typeof span.evidenceRef === 'string' && isExpandableSpan(blocks, span)) into.add(span.evidenceRef)
  }
}

/**
 * Retire the run's oldest retained originals until `needed` bytes fit. A
 * retired row keeps its id, content hash and source receipts — only the
 * payload goes — so the run's disclosure basis and every view's receipts are
 * exactly what they were. Originals any current working view of the run can
 * still expand (its live blocks' archives and its expandable spans), and those
 * its open plan steps or its current condensation epoch name, are never retired.
 * A retired row stops counting against the allowance (payload and receipt
 * bytes alike). All or nothing: when the candidates cannot release `needed`
 * bytes, none is retired and it returns 0, so no original is given up for a
 * newcomer that will not be kept either.
 */
export const retireOldestContextEvidence = async (tx: Prisma.TransactionClient, input: {
  runId: string; needed: number; keep?: string; now?: Date
}): Promise<number> => {
  if (input.needed <= 0) return 0
  const protectedIds = new Set<string>(input.keep ? [input.keep] : [])
  const root = await tx.run.findUnique({ where: { id: input.runId }, select: { contextView: true } })
  referencedEvidence(root?.contextView, protectedIds, input.runId)
  for (const worker of await tx.runWorkerContext.findMany({ where: { runId: input.runId },
    select: { view: true } })) referencedEvidence(worker.view, protectedIds, input.runId)
  const cutoff = new Date((input.now ?? new Date()).getTime() - EVIDENCE_RETIREMENT_MIN_AGE_MS)
  let released = 0
  const retire: string[] = []
  // Pages keep a long run's candidate scan bounded per read.
  for (let cursor: { createdAt: Date; id: string } | null = null; released < input.needed;) {
    type Candidate = { id: string; bytes: number; metadataBytes: number; createdAt: Date }
    const page: Candidate[] = await tx.runContextEvidence.findMany({
      where: { runId: input.runId, retiredAt: null, createdAt: { lt: cutoff },
        ...(cursor ? { OR: [{ createdAt: { gt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { gt: cursor.id } }] } : {}) },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 256,
      select: { id: true, bytes: true, metadataBytes: true, createdAt: true } })
    if (!page.length) break
    for (const row of page) {
      if (released >= input.needed) break
      if (protectedIds.has(row.id)) continue
      retire.push(row.id)
      released += row.bytes + row.metadataBytes
    }
    cursor = page.at(-1)!
  }
  if (!retire.length || released < input.needed) return 0
  await tx.runContextEvidence.updateMany({ where: { id: { in: retire }, runId: input.runId, retiredAt: null },
    data: { payload: Buffer.alloc(0), bytes: 0, retiredAt: new Date() } })
  return released
}
