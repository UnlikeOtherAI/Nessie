import { investigationReceipts } from './investigation-receipts.js'
import { hashJsonValue } from '@deep/agent'
import { z } from 'zod'
import type { ExecuteToolFn, ExecutedToolResult, PrepareToolFn } from '../tool-batch.js'
import { collectToolOriginalOutputs, redactToolOriginalOutput } from '../tool-original-output.js'
import { summarizeToolInput, truncateToolResult } from '../tool-util.js'
import { capabilityWorkerKey } from '../inline-worker-policy.js'
import { readTargetKey, withoutFresh } from '../work-receipts.js'
import { currentContextSourceReceipt } from './context-source-authority.js'
import { ContextDurabilityError, retainContextEvidence } from './context-state-store.js'
import type { SavedReadCopy } from './context-work-log.js'
import type { WorkReceiptDraft } from './run-work-state.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/** The run's work log (`context-work-log.ts`): what each call touched, and the saved copy of a read. */
export type ToolWorkLog = {
  record: (tool: string, drafts: readonly WorkReceiptDraft[], evidenceId: string | undefined) => void
  savedCopy: (tool: string, targetKey: string) => Promise<SavedReadCopy | null>
}

/**
 * The available complete tool result is retained before the loop's truncation
 * boundary. With a work log, each call's receipts are recorded, and a repeat
 * of a read answers from its saved copy unless the call asks `fresh: true`.
 */
export const retainRunToolEvidence = (deps: ExecutionDependencies, context: RunContext,
  dispatch: { executeTool: ExecuteToolFn; prepareTool?: PrepareToolFn }, work?: ToolWorkLog) => {
  const InlineEvidence = z.object({ runId: z.literal(context.run.id), contextKey: z.string(),
    refs: z.array(z.string().uuid()).max(16), count: z.number().int().nonnegative() }).strict()
  const retain = async (name: string, args: Record<string, unknown>, callId: string,
    result: ExecutedToolResult): Promise<ExecutedToolResult> => {
    if (result.pendingApproval || result.pendingInput) return result
    const output = redactToolOriginalOutput(result.output)
    const workerEvidence = 'workerEvidence' in result && result.workerEvidence !== undefined
      ? InlineEvidence.safeParse(result.workerEvidence) : null
    // An inline worker is keyed by this outer call, or — a capability worker
    // kept for the run — by the capability and group this call named.
    const workerKey = workerEvidence?.success ? [callId, capabilityWorkerKey(args)].find((key) =>
      key && workerEvidence.data.contextKey === `inline:${hashJsonValue(key)}`) : undefined
    if (workerEvidence && (!workerEvidence.success || !workerKey)) {
      throw new ContextDurabilityError('Inline worker evidence belongs to another outer call')
    }
    const evidenceRef = await retainContextEvidence({ prisma: deps.prisma, retirable: true,
      allowanceBytes: deps.contextEvidenceAllowanceBytes, runId: context.run.id,
      investigations: investigationReceipts(context.investigationCitations),
      payload: { toolName: name, toolCallId: callId, success: result.success,
        output, originalOutputs: result.originalOutputs ?? [], imageRefs: result.imageRefs ?? [],
        workerEvidence: workerEvidence?.success ? workerEvidence.data : undefined,
        ...(workerKey ? { workerKey } : {}) },
      sourceReceipts: [currentContextSourceReceipt(context)] })
    const presentation = { ...result }
    delete presentation.originalOutputs
    // Typed facts only: the read's own arguments, and what the tool's structured result declared.
    const target = result.success ? readTargetKey(name, args) : null
    work?.record(name, [...(target ? [{ kind: 'read' as const, targetKey: target }] : []),
      ...(result.workReceipts ?? [])], evidenceRef)
    return { ...presentation, evidenceRef, output: truncateToolResult(output) }
  }
  // A result that outlived its call being cut short (Stop, Pause, a deadline)
  // is not retained: the model was told the call did not complete.
  const settled = <T>(signal: AbortSignal | undefined, result: T): T => {
    signal?.throwIfAborted()
    return result
  }
  /** A repeat read: the saved copy, with when it was fetched; its sources were rechecked to read it. */
  const saved = async (name: string, args: Record<string, unknown>): Promise<ExecutedToolResult | null> => {
    const target = args.fresh === true || !work ? null : readTargetKey(name, args)
    const copy = target ? await work!.savedCopy(name, target) : null
    return copy && { inputSummary: summarizeToolInput(args), success: true, toolName: name,
      evidenceRef: copy.evidenceRef, output: `[Saved copy from earlier in this run, fetched ${copy.fetchedAt}. `
        + 'Call again with "fresh": true to fetch it anew.]\n' + truncateToolResult(copy.output) }
  }
  return {
    executeTool: async (name: string, args: Record<string, unknown>, callId: string, signal?: AbortSignal) => {
      const copy = await saved(name, args)
      if (copy) return settled(signal, copy)
      const forwarded = withoutFresh(name, args)
      return retain(name, forwarded, callId, settled(signal,
        await collectToolOriginalOutputs(() => dispatch.executeTool(name, forwarded, callId, signal))))
    },
    prepareTool: dispatch.prepareTool ? async (name: string, args: Record<string, unknown>, callId: string) => {
      const copy = await saved(name, args)
      if (copy) return { kind: 'execute' as const, execute: async (signal?: AbortSignal) => settled(signal, copy) }
      const forwarded = withoutFresh(name, args)
      const prepared = await dispatch.prepareTool!(name, forwarded, callId)
      return prepared.kind === 'suspend' ? prepared : { kind: 'execute' as const,
        execute: async (signal?: AbortSignal) => retain(name, forwarded, callId, settled(signal,
          await collectToolOriginalOutputs(() => prepared.execute(signal)))) }
    } : undefined,
  }
}
