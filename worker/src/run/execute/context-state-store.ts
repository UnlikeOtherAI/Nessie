import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { GoalMetadata, GoalOwner, InvestigationReceipt } from '@nessie/schemas'
import { mergeStoredInvestigations, type BlockInvestigations } from './context-investigations.js'
import { InvestigationReplayError } from './investigation-receipts.js'
import type { ContextManifest, ContextSource } from '@deep/agent'
import { hashJsonValue, validateContextManifest } from '@deep/agent'
import type { AdmittedSourceVersion, BasisScope, PrivateConversationSource } from './disclosure-basis.js'
import { currentExecutorToken } from './lifecycle.js'
import { ContextEvidenceRetiredError, retireOldestContextEvidence } from './context-evidence-retirement.js'

const compress = promisify(gzip)
const decompress = promisify(gunzip)
/** What a run keeps of its originals, never how much work it does (docs/standards/working-context.md). */
export const MAX_RUN_EVIDENCE_BYTES = 32_000_000
export type ContextSourceReceipt = {
  goalRevision?: { owner: GoalOwner; revision: number; sha256: string;
    sourceLineage: GoalMetadata['revisions'][number]['sourceLineage'] }
  source: ContextSource
  basis: BasisScope[]
  privateSources: PrivateConversationSource[]
  versions: AdmittedSourceVersion[]
  sharedScopes: BasisScope[]
}
export type StoredContextView = {
  version: 1
  investigations?: BlockInvestigations
  goalRevision?: number
  manifest: ContextManifest
  sourceReceipts: ContextSourceReceipt[]
  spanSources?: Array<{ source: ContextSource; dependencies: ContextSource[]; evidenceRef: string;
    length: number; format?: 'json'; assignmentId?: string; parentEvidenceId?: string }>
  priorProjection?: { hash: string; length: number }
  appliedEdits?: Record<string, { hash: string; revision: number }>
  /** The run's work log and plan (`run-work-state.ts`); absent on views written before them. */
  work?: import('./run-work-state.js').RunWorkState
}

/** No model-facing success is emitted when this durable write loses its fence. */
export class ContextDurabilityError extends Error {
  override readonly name = 'ContextDurabilityError'
  readonly fatalToolExecution = true
}
export const holdContextExecutor = async (tx: Prisma.TransactionClient, runId: string): Promise<void> => {
  const token = currentExecutorToken(runId)
  if (!token) throw new ContextDurabilityError('Context write requires the current executor lease')
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM runs WHERE id = ${runId}::uuid AND executor_token = ${token}::uuid FOR NO KEY UPDATE
  `
  if (!rows.length) throw new ContextDurabilityError('Context write lost its executor lease')
}

export const readContextView = async (prisma: PrismaClient, runId: string,
  contextKey = 'root'): Promise<StoredContextView | null> => {
  const row = contextKey === 'root'
    ? await prisma.run.findUnique({ where: { id: runId }, select: { contextView: true } })
    : { contextView: (await prisma.runWorkerContext.findUnique({ where: { runId_workerKey: { runId,
      workerKey: contextKey } } }))?.view }
  if (row?.contextView == null) return null
  const view = row.contextView as unknown as StoredContextView
  if (view.version !== 1 || !Array.isArray(view.sourceReceipts)) throw new ContextDurabilityError('Unreadable context state')
  validateContextManifest(view.manifest)
  return view
}

const CONTEXT_TX_OPTIONS = { maxWait: 10_000, timeout: 15_000 } as const

/** Retry rolled-back database writes only; never replay the tool or inference.
 * Each callback rechecks the executor fence and its existing revision/hash.
 */
export const withContextTransaction = async <T>(
  prisma: PrismaClient, work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> => {
  for (let attempt = 0; ; attempt += 1) {
    try { return await prisma.$transaction(work, CONTEXT_TX_OPTIONS) }
    catch (error) {
      const retryable = error instanceof Prisma.PrismaClientKnownRequestError
        && (error.code === 'P2028' || error.code === 'P2034')
      if (!retryable || attempt >= 2) throw error
    }
  }
}

export const commitContextView = async (
  prisma: PrismaClient, runId: string, expectedRevision: number, view: StoredContextView, contextKey = 'root',
): Promise<void> => {
  validateContextManifest(view.manifest)
  if (view.manifest.revision !== expectedRevision + 1) {
    throw new ContextDurabilityError('A context commit must advance exactly one revision')
  }
  // No byte cap: the live blocks are what the model sees, which compaction keeps
  // inside the real context window, and the receipts and source graph beside them
  // are the run's disclosure basis, which is never cut to fit a number.
  const json = JSON.stringify(view)
  await withContextTransaction(prisma, async tx => {
    await holdContextExecutor(tx, runId)
    const prior = contextKey === 'root'
      ? await tx.run.findUnique({ where: { id: runId }, select: { contextView: true } })
      : { contextView: (await tx.runWorkerContext.findUnique({ where: { runId_workerKey: { runId,
        workerKey: contextKey } } }))?.view }
    if (prior?.contextView) {
      const previous = prior.contextView as unknown as StoredContextView
      validateContextManifest(previous.manifest)
      const oldProtected = previous.manifest.blocks.filter(block => block.retention === 'protected')
      const nextProtected = view.manifest.blocks.filter(block => block.retention === 'protected')
      if (hashJsonValue(oldProtected) !== hashJsonValue(JSON.parse(JSON.stringify(nextProtected.slice(0,
        oldProtected.length))))) {
        throw new ContextDurabilityError('An admitted protected assignment changed before commit')
      }
    }
    if (contextKey !== 'root') await tx.runWorkerContext.upsert({
      where: { runId_workerKey: { runId, workerKey: contextKey } },
      create: { runId, workerKey: contextKey }, update: {},
    })
    const updated = contextKey === 'root'
      ? await tx.run.updateMany({ where: { id: runId, contextViewRevision: expectedRevision },
        data: { contextView: JSON.parse(json) as Prisma.InputJsonValue, contextViewRevision: view.manifest.revision } })
      : await tx.runWorkerContext.updateMany({ where: { runId, workerKey: contextKey, revision: expectedRevision },
        data: { view: JSON.parse(json) as Prisma.InputJsonValue, revision: view.manifest.revision,
          viewBytes: Buffer.byteLength(json, 'utf8') } })
    if (updated.count !== 1) throw new ContextDurabilityError('Context revision changed before commit')
  })
}

type EvidenceSources = { version: 1; receipts: ContextSourceReceipt[]; investigations: InvestigationReceipt[] }
const evidenceSources = (raw: unknown): EvidenceSources => {
  const row = raw as Partial<EvidenceSources> | null
  if (row?.version !== 1 || !Array.isArray(row.receipts)) throw new InvestigationReplayError()
  return { version: 1, receipts: row.receipts, investigations: mergeStoredInvestigations([row.investigations]) }
}
export type EvidenceInvestigationReader = (receipts: InvestigationReceipt[], sourceRunId: string) => Promise<void>

/** Whole original result/group commits before its working representation can be shortened. */
export const retainContextEvidence = async (input: {
  prisma: PrismaClient; runId: string; payload: object; sourceReceipts: ContextSourceReceipt[]; contextKey?: string
  investigations: InvestigationReceipt[]
  /** Tests scale the allowance down (`ExecutionDependencies.contextEvidenceAllowanceBytes`); production omits it. */
  allowanceBytes?: number | undefined
  /**
   * A tool's complete result, which the tool can produce again: past the
   * allowance it is kept as its receipts only. Anything else (a live group's
   * archive, a decision request, a Goal revision) backs the working view or an
   * audit record and is kept even past the allowance; the live view it backs
   * is bounded by the model's real context window.
   */
  retirable?: boolean
}): Promise<string> => {
  const allowance = input.allowanceBytes ?? MAX_RUN_EVIDENCE_BYTES
  const encoded = Buffer.from(JSON.stringify(input.payload), 'utf8')
  // A retirable original larger than the whole allowance is never kept whole; its receipts still are.
  const keepable = !input.retirable || encoded.byteLength <= allowance
  const contentHash = createHash('sha256').update(encoded).digest('hex')
  const payload = keepable ? await compress(encoded) : null
  return withContextTransaction(input.prisma, async tx => {
    await holdContextExecutor(tx, input.runId)
    const prior = await tx.runContextEvidence.findUnique({
      where: { runId_contextKey_contentHash: { runId: input.runId, contextKey: input.contextKey ?? 'root',
        contentHash } }, select: { id: true, sources: true, metadataBytes: true, retiredAt: true } })
    const receipts = new Map<string, ContextSourceReceipt>()
    const stored = prior ? evidenceSources(prior.sources) : null
    for (const receipt of [...(stored?.receipts ?? []), ...input.sourceReceipts]) {
      receipts.set(hashJsonValue(receipt), receipt)
    }
    const sources: EvidenceSources = { version: 1, receipts: [...receipts.values()],
      investigations: mergeStoredInvestigations([stored?.investigations ?? [], input.investigations]) }
    const metadataBytes = Buffer.byteLength(JSON.stringify(sources), 'utf8')
    // Only retained originals count: a retired row is its receipts, which the
    // run's disclosure needs whatever the run's length.
    const used = await tx.runContextEvidence.aggregate({ where: { runId: input.runId, retiredAt: null },
      _sum: { bytes: true, metadataBytes: true } })
    const held = Boolean(prior && !prior.retiredAt)
    const additionalBytes = held ? metadataBytes - prior!.metadataBytes : encoded.byteLength + metadataBytes
    const over = (used._sum.bytes ?? 0) + (used._sum.metadataBytes ?? 0) + additionalBytes - allowance
    // A long run keeps going: its oldest originals make room, and their
    // shortened spans already in the conversation say what remains. When they
    // cannot (only recent or still-referenced originals are left, or this one
    // alone is larger than the allowance), a retirable original is kept as its
    // receipts only, retired on arrival, and the work continues all the same.
    const room = (held || keepable) && (over <= 0 || await retireOldestContextEvidence(tx, {
      runId: input.runId, needed: over, keep: prior?.id }) >= over)
    const kept = held || (keepable && (room || !input.retirable))
    const original = kept && !held
      ? { payload: payload!, bytes: encoded.byteLength, retiredAt: null }
      : { payload: Buffer.alloc(0), bytes: 0, retiredAt: new Date() }
    if (prior) {
      // The same original arriving again after its retirement is retained again, as new, when it fits.
      await tx.runContextEvidence.update({ where: { id: prior.id }, data: {
        sources: sources as unknown as Prisma.InputJsonValue, metadataBytes,
        ...(prior.retiredAt && kept ? { ...original, createdAt: new Date() } : {}) } })
      return prior.id
    }
    const row = await tx.runContextEvidence.create({ data: { runId: input.runId,
      contextKey: input.contextKey ?? 'root', contentHash, metadataBytes, ...original,
      sources: sources as unknown as Prisma.InputJsonValue } })
    return row.id
  })
}

export const readContextEvidence = async (input: {
  prisma: PrismaClient; runId: string; evidenceId: string; contextKey?: string
  authorize: (receipts: ContextSourceReceipt[]) => Promise<void>
  authorizeInvestigations?: EvidenceInvestigationReader
}): Promise<unknown> => {
  const row = await input.prisma.runContextEvidence.findFirst({
    where: { id: input.evidenceId, runId: input.runId, contextKey: input.contextKey ?? 'root' } })
  if (!row) throw new ContextDurabilityError('Evidence is absent from this assignment')
  const sources = evidenceSources(row.sources)
  await input.authorize(sources.receipts)
  if (sources.investigations.length) {
    if (!input.authorizeInvestigations) throw new InvestigationReplayError()
    await input.authorizeInvestigations(sources.investigations, row.runId)
  }
  if (row.retiredAt) throw new ContextEvidenceRetiredError()
  const bytes = await decompress(row.payload, { maxOutputLength: MAX_RUN_EVIDENCE_BYTES })
  if (bytes.byteLength !== row.bytes || createHash('sha256').update(bytes).digest('hex') !== row.contentHash) {
    throw new ContextDurabilityError('Retained evidence hash changed')
  }
  return JSON.parse(bytes.toString('utf8')) as unknown
}
