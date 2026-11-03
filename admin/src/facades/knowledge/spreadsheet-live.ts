import { useRef } from 'react'
import { z } from 'zod'
import {
  SPREADSHEET_ERROR_CODES,
  SpreadsheetAppliedBatchSchema,
  type SpreadsheetAppliedBatch,
} from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import type { OutgoingBatch, SubmitOutcome } from '../../lib/spreadsheet-wire'
import { useApiClient } from '../../providers/ApiClientProvider'
import i18n from '../../i18n/i18n'

/**
 * The spreadsheet ops wire: catch-up and the write door, and nothing else.
 *
 * The lane the ops ride and the presence that rides beside them are the
 * shared document lane in `presence-lane.ts`, which every page kind opens.
 * Ordering, replay and the offline queue are **not** here either — they are in
 * `spreadsheet/live/sync-engine.ts`, which has no `fetch` in it so those rules
 * can be tested without a server. This file is the seam between them.
 *
 * docs/plans/2026-09-15-spreadsheets-ironcalc/realtime-and-presence.md
 */

const base = '/api/knowledge-base'

/**
 * The catch-up route's envelope. It is a *page*, not an array: `headSeq` says
 * where the journal actually ends and `hasMore` says this page did not reach
 * it, which is what stops a client that fell a long way behind mistaking one
 * page of 200 for "I am up to date".
 */
const OpsPageSchema = z.object({
  batches: z.array(SpreadsheetAppliedBatchSchema),
  headSeq: z.number().int().min(0),
  hasMore: z.boolean(),
})

/**
 * The write door's answer, which is not the batch — it is the batch plus what
 * the door decided around it. `noop` is an empty payload it refused to burn a
 * `seq` on, `replayed` is the idempotency key answering a retry, and
 * `safetyNetVersionId` names the version it saved *before* a destructive
 * change, which is the writer's own copy of the notice a peer gets from
 * `sheet.snapshot`.
 */
const OpsWriteResultSchema = z.object({
  batch: SpreadsheetAppliedBatchSchema.nullable(),
  replayed: z.boolean(),
  noop: z.boolean(),
  headSeq: z.number().int().min(0),
  sheetNames: z.array(z.string()),
  safetyNetVersionId: z.string().nullable().optional(),
})

/**
 * Catch-up. Returns batches strictly after `afterSeq`, oldest first, with the
 * diffs the fan-out may have dropped.
 */
export const useSpreadsheetOpsFetcher = (pageId?: string) => {
  const apiClient = useApiClient()
  return useRef(async (afterSeq: number): Promise<SpreadsheetAppliedBatch[]> => {
    if (!pageId) return []
    const page = await apiClient.get(
      `${base}/pages/${pageId}/spreadsheet/ops?afterSeq=${afterSeq}`,
      OpsPageSchema,
    )
    return page.batches
  }).current
}

/**
 * The write door, with every verdict turned into an outcome the sync engine
 * can act on. Nothing throws: a network failure and a structural refusal are
 * both ordinary states of this lane, and a thrown error would be indisting-
 * uishable from a bug at the call site.
 */
export const submitSpreadsheetBatch = async (
  apiClient: ReturnType<typeof useApiClient>,
  pageId: string,
  batch: OutgoingBatch,
): Promise<SubmitOutcome> => {
  try {
    const result = await apiClient.post(
      `${base}/pages/${pageId}/spreadsheet/ops`,
      {
        clientOpId: batch.clientOpId,
        baseSeq: batch.baseSeq,
        diffs: batch.diffs,
        summary: batch.summary,
      },
      undefined,
      OpsWriteResultSchema,
    )
    // An empty payload the door declined to number. Nothing landed and nothing
    // is missing, so the batch simply leaves the queue.
    if (!result.batch) return { kind: 'noop', headSeq: result.headSeq }
    return {
      kind: 'applied',
      batch: result.batch,
      ...(result.safetyNetVersionId ? { safetyNetVersionId: result.safetyNetVersionId } : {}),
    }
  } catch (error) {
    if (!(error instanceof ApiClientError)) return { kind: 'offline' }
    if (error.code === SPREADSHEET_ERROR_CODES.structuralConflict) {
      // The 409's own `details`, which carries every batch since `baseSeq` —
      // a plain array here, not the catch-up route's page envelope.
      const details = z
        .object({ headSeq: z.number(), since: z.array(SpreadsheetAppliedBatchSchema) })
        .safeParse(error.details)
      // A 409 whose details will not parse is not a conflict this client can
      // repair. Re-bootstrapping is the only honest answer, and `refused` is
      // what asks for one.
      if (!details.success) {
        return { kind: 'refused', message: i18n.t('liveStructuralConflictUnparseable', { ns: 'spreadsheet' }) }
      }
      return { kind: 'conflict', headSeq: details.data.headSeq, since: details.data.since }
    }
    if (error.code === SPREADSHEET_ERROR_CODES.engineMismatch) return { kind: 'engine-mismatch' }
    // A 5xx, a 401 mid-rotation or a dropped connection are all transient by
    // nature; only a verdict about *this batch* is terminal for it.
    if (error.status >= 500 || error.status === 401 || error.status === 0) return { kind: 'offline' }
    return { kind: 'refused', message: i18n.t('liveBatchRefused', { ns: 'spreadsheet' }) }
  }
}
