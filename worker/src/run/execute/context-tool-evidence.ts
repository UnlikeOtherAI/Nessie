import { investigationReceipts } from './investigation-receipts.js'
import { hashJsonValue } from '@deep/agent'
import { z } from 'zod'
import type { ExecuteToolFn, ExecutedToolResult, PrepareToolFn } from '../tool-batch.js'
import { collectToolOriginalOutputs, redactToolOriginalOutput } from '../tool-original-output.js'
import { truncateToolResult } from '../tool-util.js'
import { capabilityWorkerKey } from '../inline-worker-policy.js'
import { currentContextSourceReceipt } from './context-source-authority.js'
import { ContextDurabilityError, retainContextEvidence } from './context-state-store.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/** The available complete tool result is retained before the loop's truncation boundary. */
export const retainRunToolEvidence = (deps: ExecutionDependencies, context: RunContext,
  dispatch: { executeTool: ExecuteToolFn; prepareTool?: PrepareToolFn }) => {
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
    return { ...presentation, evidenceRef, output: truncateToolResult(output) }
  }
  // A result that outlived its call being cut short (Stop, Pause, a deadline)
  // is not retained: the model was told the call did not complete.
  const settled = <T>(signal: AbortSignal | undefined, result: T): T => {
    signal?.throwIfAborted()
    return result
  }
  return {
    executeTool: async (name: string, args: Record<string, unknown>, callId: string, signal?: AbortSignal) =>
      retain(name, args, callId, settled(signal,
        await collectToolOriginalOutputs(() => dispatch.executeTool(name, args, callId, signal)))),
    prepareTool: dispatch.prepareTool ? async (name: string, args: Record<string, unknown>, callId: string) => {
      const prepared = await dispatch.prepareTool!(name, args, callId)
      return prepared.kind === 'suspend' ? prepared : { kind: 'execute' as const,
        execute: async (signal?: AbortSignal) => retain(name, args, callId, settled(signal,
          await collectToolOriginalOutputs(() => prepared.execute(signal)))) }
    } : undefined,
  }
}
