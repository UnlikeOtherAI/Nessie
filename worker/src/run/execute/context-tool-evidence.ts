import { redactDetectedSecrets } from '@nessie/schemas'
import type { ExecuteToolFn, ExecutedToolResult, PrepareToolFn } from '../tool-batch.js'
import { collectToolOriginalOutputs } from '../tool-original-output.js'
import { truncateToolResult } from '../tool-util.js'
import { currentContextSourceReceipt } from './context-source-authority.js'
import { retainContextEvidence } from './context-state-store.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/** The available complete tool result is retained before the loop's truncation boundary. */
export const retainRunToolEvidence = (deps: ExecutionDependencies, context: RunContext,
  dispatch: { executeTool: ExecuteToolFn; prepareTool?: PrepareToolFn }) => {
  const retain = async (name: string, callId: string, result: ExecutedToolResult): Promise<ExecutedToolResult> => {
    if (result.pendingApproval || result.pendingInput) return result
    const output = redactDetectedSecrets(result.output)
    const evidenceRef = await retainContextEvidence({ prisma: deps.prisma, runId: context.run.id,
      payload: { toolName: name, toolCallId: callId, success: result.success,
        output, originalOutputs: result.originalOutputs ?? [], imageRefs: result.imageRefs ?? [] },
      sourceReceipts: [currentContextSourceReceipt(context)] })
    const presentation = { ...result }
    delete presentation.originalOutputs
    return { ...presentation, evidenceRef, output: truncateToolResult(output) }
  }
  return {
    executeTool: async (name: string, args: Record<string, unknown>, callId: string, signal?: AbortSignal) =>
      retain(name, callId, await collectToolOriginalOutputs(() => dispatch.executeTool(name, args, callId, signal))),
    prepareTool: dispatch.prepareTool ? async (name: string, args: Record<string, unknown>, callId: string) => {
      const prepared = await dispatch.prepareTool!(name, args, callId)
      return prepared.kind === 'suspend' ? prepared : { kind: 'execute' as const,
        execute: async (signal?: AbortSignal) => retain(name, callId,
          await collectToolOriginalOutputs(() => prepared.execute(signal))) }
    } : undefined,
  }
}
