import type { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { ContextDurabilityError, readContextEvidence, type ContextSourceReceipt, type EvidenceInvestigationReader } from './context-state-store.js'
import { ContextEvidenceRetiredError } from './context-evidence-retirement.js'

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
