import type { AuthorizedActionContext } from '@nessie/schemas'
import type { ExecutionDependencies, RunContext } from './types.js'
import type { RunExecutionAgentLoopInput } from './agent-loop-contract.js'
import { INLINE_WORKER_DENIED_TOOL_IDS } from '../inline-worker-policy.js'
import { toolDeniedResult } from './policy.js'
import { authorizeToolExecution, type ToolAuthorizationDecision, type ToolAuthorizationHooks } from './tool-authorization.js'

/** Nested calls keep the resolved tool ceiling but receive no live-person or identity grant. */
export const createSubAgentToolAuthorizer = (prisma: ExecutionDependencies['prisma'],
  actorContext: AuthorizedActionContext, context: RunContext,
  input: Pick<RunExecutionAgentLoopInput, 'allowedToolIds' | 'resolvedToolIds' | 'executorToolset'
    | 'mcpToolset' | 'toolPolicy' | 'deepWaterHandoffGuard'>, metaToolNames: readonly string[],
  reviewProposedAction?: ToolAuthorizationHooks['reviewProposedAction']) => {
  // Only the continuing run may spend its proof, even for the very same arguments.
  const workerActor = { ...actorContext }
  delete workerActor.approval
  return (mcpNames: ReadonlySet<string>) => async (
    toolName: string, args: Record<string, unknown>,
  ): Promise<ToolAuthorizationDecision> => {
    if (INLINE_WORKER_DENIED_TOOL_IDS.has(toolName)) {
      return { decision: 'deny', result: toolDeniedResult(toolName, args, {
        reason: 'tool_not_granted', message: 'This tool is unavailable to inline workers.',
      }) }
    }
    return authorizeToolExecution(prisma, workerActor, context, toolName, args, 'sub-agent', {
      agentKind: context.agent.agentKind,
      allowedToolIds: input.allowedToolIds,
      // Identity and project-operator grants belong to the person's own
      // interactive turn, never a nested worker or history lookup.
      resolvedBuiltinToolIds: input.resolvedToolIds,
      unregisteredToolNames: new Set([...mcpNames, ...input.executorToolset.handledNames, ...metaToolNames]),
      externalContentToolNames: new Set(mcpNames),
      mcpToolNames: new Set(mcpNames),
      executorToolNames: input.executorToolset.handledNames,
      mcpEntries: input.mcpToolset.entries,
      maySuspendForApproval: false,
      parentAgentId: context.agent.parentAgentId,
      toolPolicy: input.toolPolicy,
    }, {
      deepWaterHandoffGuard: input.deepWaterHandoffGuard,
      reviewProposedAction,
      // Nested recording remains owned by its caller; denials were silent.
      emitAudit: async () => undefined,
    })
  }
}
