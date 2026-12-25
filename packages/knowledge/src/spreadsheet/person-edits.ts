import type { Prisma } from '@prisma/client'
import {
  SPREADSHEET_ERROR_CODES,
  SPREADSHEET_LIMITS,
  type SpreadsheetBatchSummary,
  type SpreadsheetEditInput,
  type SpreadsheetEditOperation,
  type SpreadsheetEditOutcome,
  type SpreadsheetEditView,
  type SpreadsheetHistoryInput,
  type SpreadsheetWindow,
} from '@nessie/schemas'
import {
  SpreadsheetEngineError,
  type SpreadsheetEngineModel,
  type SpreadsheetStructuralEdit,
} from '@nessie/spreadsheet'

import { applySpreadsheetBatch, type ApplySpreadsheetBatchResult } from './apply.js'
import type { SpreadsheetRef } from './agent-reads.js'
import type { SpreadsheetEditActor } from './agent-edits.js'
import type { SpreadsheetPersonBatch } from './commit.js'
import type { SpreadsheetServiceDeps } from './deps.js'
import { applyDiffs, type SpreadsheetWorkbook } from './engine.js'
import {
  SpreadsheetServiceError,
  batchRejected,
  catchUpExpired,
  nothingToUndo,
  structuralConflict,
  tooLarge,
  undoBlocked,
} from './errors.js'
import { ensureSpreadsheetFormulaTokenizer } from './formula-tokenizer.js'
import {
  foldHistory,
  historyFlags,
  inverseSheetEdits,
  inverseSummary,
  lastTouchedSeq,
  loadHistoryRows,
  parseStoredSummary,
  undoIsBlocked,
} from './person-history.js'
import { advisorySummaryOf, runOperation } from './person-operations.js'
import { foreignMoveOf, rebaseOperation, type ForeignMove } from './person-rebase.js'
import { changedWindow, seeWindow } from './person-view.js'
import { recordChange } from './recording.js'

/**
 * The write door for a person whose app has no spreadsheet engine.
 *
 * The app says what the person did; the server's engine does it. Everything
 * after that is the agents' path and the browser's: `applySpreadsheetBatch`
 * takes the automatic version, the commit takes the page lock and the next
 * sequence number, and the batch goes out on the live lane, where a browser
 * applies it like any other.
 *
 * Two things are this door's own. A change is moved across whatever landed
 * since the person looked (`person-rebase.ts`), because the app cannot do that
 * itself. And its inverse is kept (`recording.ts`), because the app has no
 * engine to undo with.
 *
 * docs/standards/spreadsheets.md
 */

type EditRequest = Omit<SpreadsheetEditInput, 'view' | 'clientOpId'> & { view?: SpreadsheetEditView | undefined }
type HistoryRequest = Omit<SpreadsheetHistoryInput, 'view' | 'clientOpId'> & { view?: SpreadsheetEditView | undefined }

/** More structural batches than this behind, and the person is looking at another sheet. */
const MAX_FOREIGN_MOVES = 200

const foreignMovesSince = async (
  tx: Prisma.TransactionClient,
  input: { pageId: string; actorId: string; baseSeq: number; headSeq: number; ownOpIds: readonly string[] },
): Promise<ForeignMove[]> => {
  if (input.baseSeq >= input.headSeq) return []
  const oldest = await tx.spreadsheetOpBatch.findFirst({
    where: { pageId: input.pageId },
    orderBy: { seq: 'asc' },
    select: { seq: true },
  })
  // What happened just after `baseSeq` is past retention, so nobody can say
  // whether the grid moved.
  if (oldest && Number(oldest.seq) > input.baseSeq + 1) throw catchUpExpired(input.pageId, input.baseSeq)
  const rows = await tx.spreadsheetOpBatch.findMany({
    where: {
      pageId: input.pageId,
      seq: { gt: BigInt(input.baseSeq) },
      structuralKind: { not: null },
    },
    orderBy: { seq: 'asc' },
    take: MAX_FOREIGN_MOVES + 1,
    select: { actorId: true, clientOpId: true, structuralKind: true, sheetIndexes: true, summary: true },
  })
  const own = new Set(input.ownOpIds)
  const isOwn = (row: (typeof rows)[number]): boolean =>
    row.actorId === input.actorId && own.has(row.clientOpId)
  const moves = rows.filter((row) => !isOwn(row))
    .map(foreignMoveOf)
    .filter((move): move is ForeignMove => move !== null)
  if (moves.length === 0) return []
  // The person's own waiting changes moved the grid too. Their addresses and
  // the other person's cannot both be the starting point.
  const ownMoves = rows.some((row) => isOwn(row) && foreignMoveOf(row) !== null)
  if (ownMoves || rows.length > MAX_FOREIGN_MOVES) throw structuralConflict(input.pageId, input.headSeq, [])
  return moves
}

/** The engine's refusals, with the code a client can say in the person's language. */
const asServiceError = (pageId: string, error: unknown): unknown => {
  if (error instanceof SpreadsheetServiceError) return error
  if (error instanceof SpreadsheetEngineError && error.code === SPREADSHEET_ERROR_CODES.tooLarge) {
    return tooLarge(error.message)
  }
  return batchRejected(pageId, error instanceof Error ? error.message : String(error))
}

/** One pause and one evaluation around the whole batch, whatever the helpers do. */
const evaluatedOnce = <T>(model: SpreadsheetEngineModel, body: (quiet: SpreadsheetEngineModel) => T): T => {
  model.pauseEvaluation()
  let result: T
  try {
    result = body({
      ...model,
      pauseEvaluation: () => undefined,
      resumeEvaluation: () => undefined,
      evaluate: () => undefined,
    })
  } finally {
    model.resumeEvaluation()
  }
  model.evaluate()
  return result
}

const mergeSummaries = (summaries: readonly SpreadsheetBatchSummary[]): SpreadsheetBatchSummary => {
  if (summaries.length === 1) return summaries[0]!
  return {
    // A structural operation travels alone (`SpreadsheetEditInputSchema`).
    structuralKind: null,
    sheetIndexes: [...new Set(summaries.flatMap((summary) => summary.sheetIndexes))].sort((a, b) => a - b),
    cellCount: summaries.reduce((total, summary) => total + summary.cellCount, 0),
    touched: summaries.flatMap((summary) => summary.touched).slice(0, SPREADSHEET_LIMITS.maxTouchedRectangles),
  }
}

const PLAIN_OPERATIONS: ReadonlySet<SpreadsheetEditOperation['kind']> = new Set(['setCells', 'clear', 'style', 'copy'])

const movesLayout = (operation: SpreadsheetEditOperation): boolean => {
  if (!PLAIN_OPERATIONS.has(operation.kind)) return true
  // A line break or a larger font makes the engine grow the row.
  if (operation.kind === 'setCells') return operation.values.some((line) => line.some((text) => text.includes('\n')))
  return operation.kind === 'style' && operation.style.fontSize !== undefined
}

type Watched = { changed: SpreadsheetWindow | null }

/** Run `body` and note which cells on the person's screen came out different. */
const watching = <T>(
  workbook: SpreadsheetWorkbook,
  view: SpreadsheetEditView | undefined,
  headSeq: number,
  into: Watched,
  body: () => T,
): T => {
  if (!view || view.sheet >= workbook.model.sheets().length) return body()
  const before = seeWindow(workbook, view)
  const result = body()
  if (view.sheet < workbook.model.sheets().length) {
    into.changed = changedWindow(headSeq + 1, view, before, seeWindow(workbook, view))
  }
  return result
}

const outcomeFor = async (
  deps: SpreadsheetServiceDeps,
  ref: SpreadsheetRef,
  who: SpreadsheetEditActor,
  result: ApplySpreadsheetBatchResult,
  layoutChanged: boolean,
  watched: Watched,
): Promise<SpreadsheetEditOutcome> => ({
  headSeq: result.headSeq,
  seq: result.batch?.seq ?? null,
  replayed: result.replayed,
  noop: result.noop,
  // A replay answers for a change made earlier: the client reads again.
  layoutChanged: result.replayed || (layoutChanged && !result.noop),
  changed: result.replayed || result.noop ? null : watched.changed,
  ...(await historyFlags(deps.prisma, ref.pageId, who.actor.id)),
  safetyNetVersionId: result.safetyNetVersionId,
})

export const editSpreadsheet = async (
  deps: SpreadsheetServiceDeps,
  who: SpreadsheetEditActor,
  input: SpreadsheetRef & EditRequest,
): Promise<SpreadsheetEditOutcome> => {
  if (input.operations.some((operation) => operation.kind === 'sort' || operation.kind === 'copy')) {
    // Without it a moved formula keeps pointing at its old row.
    await ensureSpreadsheetFormulaTokenizer()
  }
  const watched: Watched = { changed: null }
  const result = await applySpreadsheetBatch(
    deps,
    {
      organizationId: input.organizationId,
      pageId: input.pageId,
      clientOpId: who.clientOpId,
      actor: who.actor,
      attribution: who.attribution,
      source: {
        kind: 'person',
        prepare: async (tx, head) => {
          const headSeq = Number(head.headSeq)
          const moves = await foreignMovesSince(tx, {
            pageId: input.pageId,
            actorId: who.actor.id,
            baseSeq: input.baseSeq,
            headSeq,
            ownOpIds: input.ownOpIds,
          })
          const operations = input.operations.map((operation) => {
            const moved = rebaseOperation(operation, moves)
            if (!moved) throw structuralConflict(input.pageId, headSeq, [])
            return moved
          })
          return (workbook) => watching(workbook, input.view, headSeq, watched, () =>
            runOperations(input.pageId, workbook, operations))
        },
      },
    },
    mergeSummaries(input.operations.map(advisorySummaryOf)),
  )
  return outcomeFor(deps, input, who, result, input.operations.some(movesLayout), watched)
}

const runOperations = (
  pageId: string,
  workbook: SpreadsheetWorkbook,
  operations: readonly SpreadsheetEditOperation[],
): SpreadsheetPersonBatch => {
  const sheetEdits: SpreadsheetStructuralEdit[] = []
  try {
    const recorded = recordChange(workbook, (model) => evaluatedOnce(model, (quiet) =>
      mergeSummaries(operations.map((operation) => {
        const done = runOperation(quiet, operation)
        sheetEdits.push(...done.sheetEdits)
        return done.summary
      }))), { dropsReferences: operations.some(({ kind }) => kind === 'deleteLines' || kind === 'deleteSheet') })
    const keep = recorded.undoDiffs.byteLength <= SPREADSHEET_LIMITS.maxBatchBytes
    return {
      diffs: recorded.diffs,
      summary: recorded.result,
      sheetEdits,
      undo: { kind: keep ? 'edit' : 'final', ofSeq: null, diffs: keep ? recorded.undoDiffs : null },
    }
  } catch (error) {
    throw asServiceError(pageId, error)
  }
}

/** Take back, or put back, this person's own latest change on this page. */
export const stepSpreadsheetHistory = async (
  deps: SpreadsheetServiceDeps,
  who: SpreadsheetEditActor,
  input: SpreadsheetRef & HistoryRequest,
): Promise<SpreadsheetEditOutcome> => {
  const { pageId } = input
  const watched: Watched = { changed: null }
  const targetIn = async (db: Prisma.TransactionClient | SpreadsheetServiceDeps['prisma']) => {
    const rows = await loadHistoryRows(db, pageId, who.actor.id)
    const seq = foldHistory(rows)[input.direction].at(-1)
    if (seq === undefined) throw nothingToUndo(pageId)
    const row = await db.spreadsheetOpBatch.findUnique({
      where: { pageId_seq: { pageId, seq: BigInt(seq) } },
    })
    const stored = row ? parseStoredSummary(row.summary) : null
    if (!row || !stored || !row.undoDiffs) throw nothingToUndo(pageId)
    return { seq, row, stored, touchedAt: lastTouchedSeq(rows, seq) }
  }

  // A retried request must be answered by the journal, not refused because the
  // first attempt already emptied the stack.
  const already = await deps.prisma.spreadsheetOpBatch.findFirst({
    where: { pageId, actorId: who.actor.id, clientOpId: who.clientOpId },
    select: { id: true },
  })
  const back = input.direction === 'undo'
  const advisory = already ? BLANK_SUMMARY : (await targetIn(deps.prisma)).stored.summary

  const result = await applySpreadsheetBatch(
    deps,
    {
      organizationId: input.organizationId,
      pageId,
      clientOpId: who.clientOpId,
      actor: who.actor,
      attribution: who.attribution,
      source: {
        kind: 'person',
        prepare: async (tx, head) => {
          const target = await targetIn(tx)
          if (target.row.engineVersion !== head.engineVersion) throw undoBlocked(pageId)
          const since = await tx.spreadsheetOpBatch.findMany({
            where: {
              pageId,
              seq: { gt: BigInt(target.touchedAt) },
              // This person's own later changes are all taken back by now: the
              // stack is last in, first out.
              NOT: { actorId: who.actor.id, undoKind: { not: null } },
            },
            select: { structuralKind: true, sheetIndexes: true },
          })
          if (undoIsBlocked(target.row, since)) throw undoBlocked(pageId)
          const diffs = back ? target.row.undoDiffs! : target.row.diffs
          const summary = back ? inverseSummary(target.stored.summary) : target.stored.summary
          const sheetEdits = back ? inverseSheetEdits(target.stored.sheetEdits) : target.stored.sheetEdits
          return (workbook) => watching(workbook, input.view, Number(head.headSeq), watched, () => {
            applyDiffs(workbook, diffs)
            return {
              diffs,
              summary,
              sheetEdits,
              undo: { kind: input.direction, ofSeq: target.seq, diffs: null },
            }
          })
        },
      },
    },
    back ? inverseSummary(advisory) : advisory,
  )
  return outcomeFor(deps, input, who, result, true, watched)
}

const BLANK_SUMMARY: SpreadsheetBatchSummary = {
  structuralKind: null, sheetIndexes: [], cellCount: 0, touched: [],
}
