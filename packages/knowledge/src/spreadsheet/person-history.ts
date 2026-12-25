import type { Prisma, PrismaClient } from '@prisma/client'
import {
  SpreadsheetBatchSummarySchema,
  type SpreadsheetBatchSummary,
  type SpreadsheetIntent,
  type SpreadsheetStructuralKind,
} from '@nessie/schemas'
import type { SpreadsheetStructuralEdit } from '@nessie/spreadsheet'

/**
 * One person's undo and redo on one page, read from the journal.
 *
 * The browser keeps its history in its own engine. An app without an engine
 * has none to keep it in, so the journal is the history: each typed change is
 * stored with its inverse, and an undo is one more batch that names the change
 * it took back. Nothing is held in a process, so undo works after an app
 * restart, from the person's other phone, and on any replica.
 */

export type SpreadsheetUndoKind = 'edit' | 'undo' | 'redo' | 'final'

export type HistoryRow = { seq: number; undoKind: SpreadsheetUndoKind; undoOfSeq: number | null }

/** Both stacks hold the `seq` of the original edit, latest last. */
export type PersonHistory = { undo: number[]; redo: number[] }

const HISTORY_DEPTH = 400

/** `rows` oldest first. */
export const foldHistory = (rows: readonly HistoryRow[]): PersonHistory => {
  let undo: number[] = []
  let redo: number[] = []
  for (const row of rows) {
    if (row.undoKind === 'edit') {
      undo.push(row.seq)
      redo = []
    } else if (row.undoKind === 'final') {
      // Its inverse was not kept, and what lies under it can only be taken
      // back after it.
      undo = []
      redo = []
    } else if (row.undoOfSeq !== null) {
      const target = row.undoOfSeq
      undo = undo.filter((seq) => seq !== target)
      redo = redo.filter((seq) => seq !== target)
      if (row.undoKind === 'undo') redo.push(target)
      else undo.push(target)
    }
  }
  return { undo, redo }
}

type Reader = Pick<PrismaClient, 'spreadsheetOpBatch'> | Pick<Prisma.TransactionClient, 'spreadsheetOpBatch'>

export const loadHistoryRows = async (
  db: Reader,
  pageId: string,
  actorId: string,
): Promise<HistoryRow[]> => {
  // A restore, an import and an engine upgrade all replace the whole workbook
  // and are journalled as `restore`. No inverse from before one means anything.
  const restart = await db.spreadsheetOpBatch.findFirst({
    where: { pageId, structuralKind: 'restore' },
    orderBy: { seq: 'desc' },
    select: { seq: true },
  })
  const rows = await db.spreadsheetOpBatch.findMany({
    where: { pageId, actorId, undoKind: { not: null }, seq: { gt: restart?.seq ?? 0n } },
    orderBy: { seq: 'desc' },
    take: HISTORY_DEPTH,
    select: { seq: true, undoKind: true, undoOfSeq: true },
  })
  return rows.reverse().map((row) => ({
    seq: Number(row.seq),
    undoKind: row.undoKind as SpreadsheetUndoKind,
    undoOfSeq: row.undoOfSeq === null ? null : Number(row.undoOfSeq),
  }))
}

export const historyFlags = async (
  db: Reader,
  pageId: string,
  actorId: string,
): Promise<{ canUndo: boolean; canRedo: boolean }> => {
  const { undo, redo } = foldHistory(await loadHistoryRows(db, pageId, actorId))
  return { canUndo: undo.length > 0, canRedo: redo.length > 0 }
}

/** When the edit was last put in or taken out: everything newer may have moved the grid. */
export const lastTouchedSeq = (rows: readonly HistoryRow[], editSeq: number): number =>
  rows.reduce((last, row) => (row.undoOfSeq === editSeq ? Math.max(last, row.seq) : last), editSeq)

const SHEET_KINDS: ReadonlySet<string> = new Set(['addSheet', 'deleteSheet', 'moveSheet', 'restore'])

/**
 * Would applying the inverse land where the edit was?
 *
 * The inverse names cells by position. A plain edit is safe until somebody
 * else moves rows, columns or sheets. An edit that itself moved them is also
 * unsafe once anybody has written to that sheet since: taking back an inserted
 * row would take their row with it.
 */
export const undoIsBlocked = (
  target: { structuralKind: string | null; sheetIndexes: readonly number[] },
  since: readonly { structuralKind: string | null; sheetIndexes: readonly number[] }[],
): boolean => since.some((batch) => {
  if (batch.structuralKind === 'renameSheet') return false
  if (batch.structuralKind && SHEET_KINDS.has(batch.structuralKind)) return true
  if (!batch.structuralKind && !target.structuralKind) return false
  return batch.sheetIndexes.some((sheet) => target.sheetIndexes.includes(sheet))
})

// ------------------------------------------------------------------- inverses

const INVERSE_KIND: Partial<Record<SpreadsheetStructuralKind, SpreadsheetStructuralKind>> = {
  insertRows: 'deleteRows',
  deleteRows: 'insertRows',
  insertColumns: 'deleteColumns',
  deleteColumns: 'insertColumns',
  addSheet: 'deleteSheet',
  deleteSheet: 'addSheet',
}

const inverseIntent = (intent: SpreadsheetIntent): SpreadsheetIntent | null => {
  switch (intent.kind) {
    case 'insertRows': return { ...intent, kind: 'deleteRows' }
    case 'deleteRows': return { ...intent, kind: 'insertRows' }
    case 'insertColumns': return { ...intent, kind: 'deleteColumns' }
    case 'deleteColumns': return { ...intent, kind: 'insertColumns' }
    case 'moveRows':
    case 'moveColumns':
      return { ...intent, start: intent.start + intent.delta, delta: -intent.delta }
    default: return null
  }
}

/** What the inverse does to the grid, said the way every other batch says it. */
export const inverseSummary = (summary: SpreadsheetBatchSummary): SpreadsheetBatchSummary => {
  const { intents, structuralKind, ...rest } = summary
  const inverted = (intents ?? [])
    .map(inverseIntent)
    .filter((intent): intent is SpreadsheetIntent => intent !== null)
    .reverse()
  return {
    ...rest,
    structuralKind: structuralKind ? INVERSE_KIND[structuralKind] ?? structuralKind : null,
    ...(inverted.length > 0 ? { intents: inverted } : {}),
  }
}

export const inverseSheetEdits = (
  edits: readonly SpreadsheetStructuralEdit[],
): SpreadsheetStructuralEdit[] =>
  edits.flatMap((edit): SpreadsheetStructuralEdit[] => {
    switch (edit.kind) {
      case 'addSheet': return [{ kind: 'deleteSheet', index: edit.index }]
      case 'deleteSheet': return [{ kind: 'addSheet', index: edit.index }]
      case 'moveSheet': return [{ kind: 'moveSheet', from: edit.to, to: edit.from }]
      default: return []
    }
  }).reverse()

/** The journalled summary, with the whole-sheet edits this door writes beside it. */
export const parseStoredSummary = (
  value: unknown,
): { summary: SpreadsheetBatchSummary; sheetEdits: SpreadsheetStructuralEdit[] } | null => {
  const parsed = SpreadsheetBatchSummarySchema.safeParse(value)
  if (!parsed.success) return null
  const stored = (value as { sheetEdits?: unknown }).sheetEdits
  return {
    summary: parsed.data,
    // Written only by `commit.ts`, from this package's own type.
    sheetEdits: Array.isArray(stored) ? (stored as SpreadsheetStructuralEdit[]) : [],
  }
}
