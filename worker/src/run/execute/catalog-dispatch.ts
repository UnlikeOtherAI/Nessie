import { TOOL_CATALOG_NAME, type ToolCatalog } from '@nessie/runtime'
import { LOCAL_INFERENCE_MALFORMED_ARGUMENTS_KEY } from '@nessie/schemas'
import type { AgenticToolResult } from '../tools.js'
import { summarizeToolInput } from '../tool-util.js'
import { buildApprovalSuspensionResult } from './builtin-runtime-context.js'
import type { ToolAuthorizationDecision } from './tool-authorization.js'

type Allowed = Extract<ToolAuthorizationDecision, { decision: 'allow' }>
type Authorize = (name: string, args: Record<string, unknown>, callId: string,
  options?: { consumeApprovalProof?: boolean; maySuspendForApproval?: boolean;
    skipAutoReview?: boolean }) => Promise<ToolAuthorizationDecision>

const unavailableOperation = (args: Record<string, unknown>) => ({
  correctable: true as const,
  inputSummary: summarizeToolInput(args),
  output: 'The requested operation is not in the active capability catalog. Use tool_catalog to inspect '
    + 'available capabilities and guides, and use only an operation listed there. This does not '
    + 'indicate that a provider connection or credentials are missing.',
  success: false,
})

const unloadedOperation = (args: Record<string, unknown>, name: string) => ({
  correctable: true as const,
  inputSummary: summarizeToolInput(args),
  output: `Operation ${name} is available but not loaded. Call tool_catalog with action "load" and `
    + `operationIds [${JSON.stringify(name)}], wait for a successful load, then retry once in a `
    + 'new tool-call batch. Its fields were not shown to you when you wrote this call, so take their names '
    + 'from the loaded schema. Calls in an already prepared batch are not reordered. Inactivity does not '
    + 'indicate missing authorization or credentials.',
  success: false,
})

/**
 * A local host relays a model's tool call whose arguments were not a JSON
 * object under one reserved key, so the slip is answered here as a result the
 * model can correct on its next turn rather than as a failed generation.
 */
const malformedArguments = (args: Record<string, unknown>, name: string): AgenticToolResult | null => {
  const raw = args[LOCAL_INFERENCE_MALFORMED_ARGUMENTS_KEY]
  if (typeof raw !== 'string') return null
  return {
    correctable: true,
    inputSummary: summarizeToolInput({ [LOCAL_INFERENCE_MALFORMED_ARGUMENTS_KEY]: raw.slice(0, 200) }),
    output: `The arguments for ${name} were not a JSON object. Call it again with a JSON object that `
      + 'matches its input schema.',
    success: false,
  }
}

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
      return unavailableOperation(args)
    }
    if (input.catalog.hasOperation(name) && !input.catalog.isActive(name)) {
      return unloadedOperation(args, name)
    }
    // A call is use: the room for schemas releases the least recently used first.
    input.catalog.markUsed(name)
    const malformed = malformedArguments(args, name)
    if (malformed) return malformed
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
      const failure = input.catalog.hasOperation(name)
        ? unloadedOperation(args, name)
        : unavailableOperation(args)
      return { execute: async () => failure, kind: 'execute' as const }
    }
    input.catalog.markUsed(name)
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
