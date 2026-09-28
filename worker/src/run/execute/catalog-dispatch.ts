import { TOOL_CATALOG_NAME, type ToolCatalog } from '@nessie/runtime'
import type { AgenticToolResult } from '../tools.js'
import { summarizeToolInput } from '../tool-util.js'
import { buildApprovalSuspensionResult } from './builtin-runtime-context.js'
import type { ToolAuthorizationDecision } from './tool-authorization.js'

type Allowed = Extract<ToolAuthorizationDecision, { decision: 'allow' }>
type Authorize = (name: string, args: Record<string, unknown>, callId: string,
  options?: { consumeApprovalProof?: boolean; maySuspendForApproval?: boolean;
    skipAutoReview?: boolean }) => Promise<ToolAuthorizationDecision>

/** The only model-call dispatch gate over one mutable catalog snapshot. */
export const createCatalogDispatch = (input: {
  authorize: Authorize
  catalog: ToolCatalog
  canonical: (name: string, args: Record<string, unknown>) => {
    name: string; args: Record<string, unknown>
  }
  dispatchArgs: (name: string, supplied: Record<string, unknown>,
    authorized?: Record<string, unknown>) => Record<string, unknown>
  executeAuthorized: (name: string, args: Record<string, unknown>, callId: string,
    authorization: Allowed, signal?: AbortSignal) => Promise<AgenticToolResult>
  isPreparedCall?: (name: string, args: Record<string, unknown>, callId: string) => boolean
  normalizeToolName: (name: string) => string
}) => {
  const executeTool = async (requested: string, args: Record<string, unknown>, callId: string,
    signal?: AbortSignal) => {
    const name = input.normalizeToolName(requested)
    if (name !== TOOL_CATALOG_NAME && !input.catalog.hasOperation(name)) {
      return { inputSummary: summarizeToolInput(args),
        output: 'This operation is outside the active capability catalog.', success: false }
    }
    if (input.catalog.hasOperation(name) && !input.catalog.isActive(name)) {
      return { inputSummary: summarizeToolInput(args),
        output: `Load ${name} with tool_catalog before calling it.`, success: false }
    }
    const invocation = input.canonical(name, args)
    const authorization = await input.authorize(invocation.name, invocation.args, callId)
    if (authorization.decision === 'deny') return authorization.result
    if (authorization.decision === 'suspend') return buildApprovalSuspensionResult(args, authorization)
    return input.executeAuthorized(name, input.dispatchArgs(name, args, authorization.executionArgs),
      callId, authorization, signal)
  }

  const executePrepared = async (requested: string, args: Record<string, unknown>, callId: string,
    signal?: AbortSignal) => {
    const name = input.normalizeToolName(requested)
    // A pressed card is independently authorized and runs before inference.
    const invocation = input.canonical(name, args)
    const authorization = await input.authorize(invocation.name, invocation.args, callId, {
      maySuspendForApproval: false, skipAutoReview: true,
    })
    if (authorization.decision === 'deny') return authorization.result
    if (authorization.decision === 'suspend') {
      throw new Error('Prepared tool authorization unexpectedly requested approval.')
    }
    return input.executeAuthorized(name, input.dispatchArgs(name, args, authorization.executionArgs),
      callId, authorization, signal)
  }

  const prepareTool = async (requested: string, args: Record<string, unknown>, callId: string) => {
    const name = input.normalizeToolName(requested)
    if (!input.isPreparedCall?.(name, args, callId)
      && name !== TOOL_CATALOG_NAME && (!input.catalog.hasOperation(name) || !input.catalog.isActive(name))) {
      return { execute: async () => ({ inputSummary: summarizeToolInput(args),
        output: 'Operation is not active.', success: false }), kind: 'execute' as const }
    }
    const invocation = input.canonical(name, args)
    const authorization = await input.authorize(invocation.name, invocation.args, callId, {
      consumeApprovalProof: false,
    })
    if (authorization.decision === 'suspend') {
      return { approval: {
        approvalId: authorization.approval.id,
        notice: authorization.approval.notice,
        toolName: authorization.approval.toolName,
      }, kind: 'suspend' as const }
    }
    return { execute: async (signal?: AbortSignal) => authorization.decision === 'deny'
      ? authorization.result : executePrepared(name, args, callId, signal), kind: 'execute' as const }
  }
  return { executeTool, prepareTool }
}
