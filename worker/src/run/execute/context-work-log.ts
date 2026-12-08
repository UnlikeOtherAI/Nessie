// The controller's side of the run's work log and plan
// (docs/standards/working-context.md#work-log-and-plan): receipts wait in
// memory until the next commit of the working view, a repeat read answers from
// the saved copy, the plan and the paged log are `context_view` actions, and a
// condensation places one rebuilt block after the protected request.

import { admitContextBlock, hashJsonValue, type ContextBlock, type ContextManifest, type ContextScope } from '@deep/agent'
import { z } from 'zod'
import { estimateMessagesTokens } from '../context-management.js'
import type { DiscoveryReviewEvidence } from '../discovery-continuation.js'
import { ContextEvidenceRetiredError } from './context-evidence-retirement.js'
import type { StoredContextView } from './context-state-store.js'
import { pageWorkLog, renderPlan, renderWorkStateBlock, WORK_LOG_PAGE, WORK_STATE_BLOCK_PREFIX } from './run-work-log-render.js'
import {
  appendReceipts, applyPlanEdit, closeWorkEpoch, emptyWorkState, PlanEditSchema, savedRead,
  type RunWorkState, type WorkReceipt, type WorkReceiptDraft,
} from './run-work-state.js'

/** A repeat read answered from the run's saved copy. */
export type SavedReadCopy = { output: string; evidenceRef: string; fetchedAt: string }

const SavedEvidence = z.object({ success: z.boolean(), output: z.string() }).passthrough()

export const isWorkStateBlock = (block: { id: string }): boolean => block.id.startsWith(WORK_STATE_BLOCK_PREFIX)
const isEmpty = (work: RunWorkState): boolean => !work.receipts.length && !work.plan.items.length
  && !work.plan.rules && !work.plan.folded

export const createContextWorkLog = (input: {
  runId: string
  scope: ContextScope
  /** A continuation's copy of its parent's log and plan. */
  inherited?: RunWorkState
  current: () => StoredContextView | null
  /** Commit the next view revision through the controller's fence and CAS. */
  save: (next: StoredContextView) => Promise<void>
  /** Read retained evidence, this run's or a predecessor's, rechecking its sources. */
  readEvidence: (evidenceId: string) => Promise<unknown>
}) => {
  let pending: WorkReceipt[] = []
  const base = (view = input.current()): RunWorkState => view?.work ?? input.inherited ?? emptyWorkState()
  const state = (view = input.current()): RunWorkState => appendReceipts(base(view), pending)
  const commit = async (work: RunWorkState): Promise<void> => {
    const view = input.current()!
    await input.save({ ...view, work, manifest: { ...view.manifest, revision: view.manifest.revision + 1 } })
  }

  return {
    state,
    /** Fold waiting receipts into a view about to commit; `committed` drops exactly those. */
    stage: (next: StoredContextView): { view: StoredContextView; committed: () => void } => {
      const taken = pending.length
      return { view: { ...next, work: appendReceipts(next.work ?? base(), pending.slice(0, taken)) },
        committed: () => { pending = pending.slice(taken) } }
    },
    record: (tool: string, drafts: readonly WorkReceiptDraft[], evidenceId: string | undefined): void => {
      const epoch = state().epoch
      const at = new Date().toISOString()
      pending.push(...drafts.map(draft => ({ ...draft, tool, runId: input.runId, epoch, firstEpoch: epoch, at,
        ...(evidenceId && (draft.kind === 'read' || draft.kind === 'created' || draft.kind === 'changed')
          ? { evidenceId } : {}) })))
    },
    /**
     * The saved copy of a read this run (or its predecessor) already made. A
     * retired original or an unsuccessful one is not answered from: the tool
     * runs again. Its sources are rechecked by the evidence reader.
     */
    savedCopy: async (tool: string, targetKey: string): Promise<SavedReadCopy | null> => {
      const hit = savedRead(state(), targetKey)
      if (!hit?.evidenceId || hit.tool !== tool) return null
      let evidence: unknown
      try { evidence = await input.readEvidence(hit.evidenceId) } catch (error) {
        if (error instanceof ContextEvidenceRetiredError) return null
        throw error
      }
      const saved = SavedEvidence.safeParse(evidence)
      if (!saved.success || !saved.data.success) return null
      pending.push({ ...hit, epoch: state().epoch })
      return { output: saved.data.output, evidenceRef: hit.evidenceId, fetchedAt: hit.at }
    },
    plan: async (args: Record<string, unknown>) => {
      const parsed = PlanEditSchema.safeParse({ items: args.items, rules: args.rules })
      if (!parsed.success) {
        return { success: false, correctable: true as const, output: 'The plan did not change: '
          + parsed.error.issues.map(issue => `${issue.path.join('.') || 'input'}: ${issue.message}`).join('; ') }
      }
      const edit = parsed.data
      if (!edit.items?.length && edit.rules === undefined) return { success: true, output: renderPlan(state()) }
      const applied = applyPlanEdit(state(), edit)
      await commit(applied.state)
      return { success: true, output: [...applied.notes, renderPlan(applied.state)].join('\n') }
    },
    workLog: (args: Record<string, unknown>) => {
      const page = z.object({ cursor: z.coerce.number().int().nonnegative().default(0),
        limit: z.number().int().positive().default(WORK_LOG_PAGE) }).parse({ cursor: args.cursor, limit: args.limit })
      return { success: true, output: JSON.stringify(pageWorkLog(state(), input.runId, page.cursor, page.limit)) }
    },
    /** The allowance a condensation keeps for the rebuilt block. */
    blockTokens: (targetTokens: number): number => isEmpty(state()) ? 0 : estimateMessagesTokens([{ role: 'user',
      content: renderWorkStateBlock(state(), { runId: input.runId, targetTokens }) }]),
    /**
     * After a condensation: close the epoch and put the rebuilt block right
     * after the last protected block, where everything after it changed anyway.
     * A run with nothing logged and no plan (an inline worker) gets no block.
     */
    condensed: (manifest: ContextManifest, blocks: ContextBlock[], targetTokens: number) => {
      const work = closeWorkEpoch(state())
      if (isEmpty(work)) return { work, blocks }
      const sources = [...new Map(blocks.flatMap(block => block.sources)
        .map(source => [hashJsonValue(source), source])).values()]
      const block = admitContextBlock({ id: `${WORK_STATE_BLOCK_PREFIX}${manifest.revision + 1}`,
        scope: input.scope, kind: 'working', retention: 'editable', trust: 'derived', sources,
        messages: [{ role: 'user', content: renderWorkStateBlock(work, { runId: input.runId, targetTokens }) }] })
      const anchor = blocks.reduce((last, candidate, index) => candidate.retention === 'protected' ? index : last, -1)
      return { work, blocks: [...blocks.slice(0, anchor + 1), block, ...blocks.slice(anchor + 1)] }
    },
    emptyCondensations: (): number => state().emptyEpochs,
    markStalled: () => commit({ ...state(), stalled: true }),
    reviewEvidence: (): DiscoveryReviewEvidence => {
      const recent = state().receipts.slice(-10)
      return { emptySearches: recent.filter(receipt => receipt.kind === 'not_found').length,
        discoveryCalls: recent.filter(receipt => receipt.kind === 'read').length,
        recent: recent.map(receipt => ({ tool: receipt.tool, input: receipt.targetKey.slice(0, 300),
          result: `${receipt.kind}${receipt.label ? ` ${receipt.label}` : ''}` })),
        proposed: [] }
    },
  }
}
