import { hashJsonValue } from '@deep/agent'
import type { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import {
  ContextDurabilityError, readContextEvidence, type ContextSourceReceipt, type EvidenceInvestigationReader,
} from './context-state-store.js'
import { ContextEvidenceRetiredError } from './context-evidence-retirement.js'

const InlineParentEvidenceSchema = z.object({
  toolCallId: z.string(),
  workerKey: z.string().optional(),
  workerEvidence: z.object({
    runId: z.string(),
    contextKey: z.string(),
    refs: z.array(z.string()).max(16),
    count: z.number().int().nonnegative(),
  }).optional(),
})

export type InlineEvidenceScopeResult =
  | { kind: 'scope'; runId: string; contextKey: string }
  | { kind: 'no_archive' }

/**
 * Validates the retained outer call envelope for an inline worker archive.
 * A completed inline worker returns a bound `workerEvidence` receipt; an interrupted
 * call or ordinary tool call retains no receipt (`no_archive`) and never opens
 * unreturned inner rows or leaks a raw schema validation error.
 */
export const resolveInlineEvidenceEnvelope = (origin: {
  runId: string
  evidence: unknown
}): InlineEvidenceScopeResult => {
  const parsed = InlineParentEvidenceSchema.safeParse(origin.evidence)
  if (!parsed.success) {
    throw new ContextDurabilityError('Evidence was not returned by this inline worker')
  }
  const { toolCallId, workerKey, workerEvidence } = parsed.data
  if (!workerEvidence) return { kind: 'no_archive' }
  if (workerEvidence.runId !== origin.runId
    // A capability worker's key is the server-recorded one its outer call retained.
    || workerEvidence.contextKey !== `inline:${hashJsonValue(workerKey ?? toolCallId)}`) {
    throw new ContextDurabilityError('Evidence was not returned by this inline worker')
  }
  return { kind: 'scope', runId: origin.runId, contextKey: workerEvidence.contextKey }
}

export const NO_INLINE_ARCHIVE_PAGE = {
  refs: [] as string[],
  count: 0,
  countScope: 'page' as const,
  nextCursor: null,
  archiveAvailable: false,
  notice: 'This tool call retained no inline worker evidence archive (for example, it was interrupted before returning evidence or is not an inline worker).',
}

export const listInlineEvidencePage = async (input: {
  prisma: PrismaClient
  location: InlineEvidenceScopeResult
  cursor?: string
  limit: number
  authorizeInvestigations?: EvidenceInvestigationReader
  authorize: (receipts: ContextSourceReceipt[]) => Promise<void>
}) => {
  if (input.location.kind === 'no_archive') {
    if (input.cursor) {
      throw new ContextDurabilityError('Evidence directory cursor is outside this admitted archive scope')
    }
    return NO_INLINE_ARCHIVE_PAGE
  }
  return listContextEvidencePage({
    prisma: input.prisma,
    where: { runId: input.location.runId, contextKey: input.location.contextKey },
    cursor: input.cursor,
    limit: input.limit,
    authorize: input.authorize,
    authorizeInvestigations: input.authorizeInvestigations,
  })
}

/** Page metadata describes only validated rows. A full page permits a probe, never promises another row. */
export const listContextEvidencePage = async (input: {
  prisma: PrismaClient; where: Prisma.RunContextEvidenceWhereInput; cursor?: string; limit: number;
  authorizeInvestigations?: EvidenceInvestigationReader
  authorize: (receipts: ContextSourceReceipt[]) => Promise<void>;
}) => {
  const limit = z.number().int().min(1).max(16).parse(input.limit)
  const read = (row: { id: string; runId: string; contextKey: string }) => readContextEvidence({
    prisma: input.prisma, runId: row.runId, contextKey: row.contextKey,
    evidenceId: row.id, authorizeInvestigations: input.authorizeInvestigations, authorize: input.authorize,
  })
  if (input.cursor) {
    const cursor = await input.prisma.runContextEvidence.findFirst({ where: { AND: [input.where,
      { id: input.cursor }] }, select: { id: true, runId: true, contextKey: true } })
    if (!cursor) throw new ContextDurabilityError('Evidence directory cursor is outside this admitted archive scope')
    // A cursor retired since the last page still positions the next one; its source is still checked.
    await read(cursor).catch((error: unknown) => {
      if (!(error instanceof ContextEvidenceRetiredError)) throw error
    })
  }
  // The directory lists originals that can still be read.
  const rows = await input.prisma.runContextEvidence.findMany({ where: { AND: [input.where, { retiredAt: null },
    ...(input.cursor ? [{ id: { gt: input.cursor } }] : [])] }, orderBy: { id: 'asc' }, take: limit,
    select: { id: true, runId: true, contextKey: true } })
  for (const row of rows) await read(row)
  return { refs: rows.map(row => row.id), count: rows.length, countScope: 'page' as const,
    nextCursor: rows.length === limit ? rows.at(-1)!.id : null }
}
