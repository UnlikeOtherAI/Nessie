import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { GoalMetadata, GoalOwner } from '@nessie/schemas'
import type { ContextManifest, ContextSource } from '@deep/agent'
import { hashJsonValue, validateContextManifest } from '@deep/agent'
import type { AdmittedSourceVersion, BasisScope, PrivateConversationSource } from './disclosure-basis.js'
import { currentExecutorToken } from './lifecycle.js'

const compress = promisify(gzip)
const decompress = promisify(gunzip)
export const MAX_RUN_EVIDENCE_BYTES = 32_000_000
export const MAX_WORKING_VIEW_BYTES = 8_000_000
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
  goalRevision?: number
  manifest: ContextManifest
  sourceReceipts: ContextSourceReceipt[]
  spanSources?: Array<{ source: ContextSource; dependencies: ContextSource[]; evidenceRef: string;
    length: number; format?: 'json'; assignmentId?: string; parentEvidenceId?: string }>
  priorProjection?: { hash: string; length: number }
  appliedEdits?: Record<string, { hash: string; revision: number }>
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

export const commitContextView = async (
  prisma: PrismaClient, runId: string, expectedRevision: number, view: StoredContextView, contextKey = 'root',
): Promise<void> => {
  validateContextManifest(view.manifest)
  if (view.manifest.revision !== expectedRevision + 1) {
    throw new ContextDurabilityError('A context commit must advance exactly one revision')
  }
  const json = JSON.stringify(view)
  if (Buffer.byteLength(json, 'utf8') > MAX_WORKING_VIEW_BYTES) {
    throw new ContextDurabilityError('Working view exceeds its durable byte allowance')
  }
  // A timed-out transaction rolled back the view. Retry the database commit,
  // never the inference or tool effects that produced it. Every attempt takes
  // the current executor fence and the same expected revision again.
  for (let attempt = 0; ; attempt += 1) {
    try {
      await prisma.$transaction(async tx => {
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
        const workers = await tx.runWorkerContext.aggregate({ where: { runId, workerKey: { not: contextKey } },
          _sum: { viewBytes: true } })
        const root = contextKey === 'root' ? 0 : Buffer.byteLength(JSON.stringify((await tx.run
          .findUniqueOrThrow({ where: { id: runId }, select: { contextView: true } })).contextView ?? {}), 'utf8')
        if (Buffer.byteLength(json, 'utf8') + root + (workers._sum.viewBytes ?? 0) > MAX_WORKING_VIEW_BYTES) {
          throw new ContextDurabilityError('Run working views exceed their aggregate byte allowance')
        }
        const updated = contextKey === 'root'
          ? await tx.run.updateMany({ where: { id: runId, contextViewRevision: expectedRevision },
            data: { contextView: JSON.parse(json) as Prisma.InputJsonValue, contextViewRevision: view.manifest.revision } })
          : await tx.runWorkerContext.updateMany({ where: { runId, workerKey: contextKey, revision: expectedRevision },
            data: { view: JSON.parse(json) as Prisma.InputJsonValue, revision: view.manifest.revision,
              viewBytes: Buffer.byteLength(json, 'utf8') } })
        if (updated.count !== 1) throw new ContextDurabilityError('Context revision changed before commit')
      })
      return
    } catch (error) {
      const retryable = error instanceof Prisma.PrismaClientKnownRequestError
        && (error.code === 'P2028' || error.code === 'P2034')
      if (!retryable || attempt >= 2) throw error
    }
  }
}

/** Whole original result/group commits before its working representation can be shortened. */
export const retainContextEvidence = async (input: {
  prisma: PrismaClient; runId: string; payload: object; sourceReceipts: ContextSourceReceipt[]; contextKey?: string
}): Promise<string> => {
  const encoded = Buffer.from(JSON.stringify(input.payload), 'utf8')
  if (encoded.byteLength > MAX_RUN_EVIDENCE_BYTES) throw new ContextDurabilityError('Evidence exceeds run byte allowance')
  const contentHash = createHash('sha256').update(encoded).digest('hex')
  const payload = await compress(encoded)
  return input.prisma.$transaction(async tx => {
    await holdContextExecutor(tx, input.runId)
    const prior = await tx.runContextEvidence.findUnique({
      where: { runId_contextKey_contentHash: { runId: input.runId, contextKey: input.contextKey ?? 'root',
        contentHash } }, select: { id: true, sources: true, metadataBytes: true } })
    const receipts = new Map<string, ContextSourceReceipt>()
    for (const receipt of [...(prior ? prior.sources as unknown as ContextSourceReceipt[] : []),
      ...input.sourceReceipts]) {
      receipts.set(hashJsonValue(receipt), receipt)
    }
    const sources = [...receipts.values()]
    const metadataBytes = Buffer.byteLength(JSON.stringify(sources), 'utf8')
    const used = await tx.runContextEvidence.aggregate({ where: { runId: input.runId },
      _sum: { bytes: true, metadataBytes: true } })
    const additionalBytes = prior ? metadataBytes - prior.metadataBytes : encoded.byteLength + metadataBytes
    if ((used._sum.bytes ?? 0) + (used._sum.metadataBytes ?? 0) + additionalBytes > MAX_RUN_EVIDENCE_BYTES) {
      throw new ContextDurabilityError('Retained evidence exhausted the run byte allowance')
    }
    if (prior) {
      await tx.runContextEvidence.update({ where: { id: prior.id }, data: {
        sources: sources as unknown as Prisma.InputJsonValue, metadataBytes } })
      return prior.id
    }
    const row = await tx.runContextEvidence.create({ data: { runId: input.runId,
      contextKey: input.contextKey ?? 'root', contentHash,
      bytes: encoded.byteLength, metadataBytes, payload, sources: sources as unknown as Prisma.InputJsonValue } })
    return row.id
  })
}

export const readContextEvidence = async (input: {
  prisma: PrismaClient; runId: string; evidenceId: string; contextKey?: string
  authorize: (receipts: ContextSourceReceipt[]) => Promise<void>
}): Promise<unknown> => {
  const row = await input.prisma.runContextEvidence.findFirst({
    where: { id: input.evidenceId, runId: input.runId, contextKey: input.contextKey ?? 'root' } })
  if (!row) throw new ContextDurabilityError('Evidence is absent from this assignment')
  await input.authorize(row.sources as unknown as ContextSourceReceipt[])
  const bytes = await decompress(row.payload, { maxOutputLength: MAX_RUN_EVIDENCE_BYTES })
  if (bytes.byteLength !== row.bytes || createHash('sha256').update(bytes).digest('hex') !== row.contentHash) {
    throw new ContextDurabilityError('Retained evidence hash changed')
  }
  return JSON.parse(bytes.toString('utf8')) as unknown
}
