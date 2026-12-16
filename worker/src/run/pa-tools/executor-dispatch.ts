import { runDevBuildTool } from '../dev-build-tools.js'
import { runDevControl, runDevMachines } from '../dev-machine-tools.js'
import { runDevT3Readiness } from '../dev-t3-readiness.js'
import {
  runExecutorAgentAccessPrepareTool,
  runExecutorAgentGrantPrepareTool,
  runExecutorDescriptorReviewPrepareTool,
  runExecutorInspectTool,
  runExecutorLifecyclePrepareTool,
  runExecutorListTool,
  runExecutorPairTool,
  runExecutorPrivateAssignmentPrepareTool,
  runExecutorWorkspacePromotionPrepareTool,
} from './executors.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { DevMachinesInputSchema, RETAINED_IMPORT_TOOL_OPERATIONS } from '@nessie/schemas'
import { runRetainedImportTool } from './retained-import.js'

type ExecutorToolThunk = () => Promise<ToolExecutionResult>

/** Keep PA-only executor preparation out of the general builtin dispatcher. */
export const executorManagementTool = (
  toolName: string,
  args: Record<string, unknown>,
  context: BuiltinToolRuntimeContext,
): ExecutorToolThunk | null => {
  if (RETAINED_IMPORT_TOOL_OPERATIONS.some(operation => operation.name === toolName)) {
    return () => runRetainedImportTool(context, toolName, args)
  }
  switch (toolName) {
    case 'dev_pause':
    case 'dev_resume':
      return () => runDevControl(context, toolName, args)
    case 'dev_builds':
    case 'dev_build_read':
      return () => runDevBuildTool(context, toolName, args)
    case 'dev_machines':
      return () => {
        const input = DevMachinesInputSchema.parse(args)
        return runDevMachines(context, undefined, undefined, input.projectId, input)
      }
    case 'dev_t3_readiness':
      return () => runDevT3Readiness(context, args)
    case 'executor_list':
      return () => runExecutorListTool(context)
    case 'executor_inspect':
      return () => runExecutorInspectTool(context, { executorId: args.executorId })
    case 'executor_pair':
      return () => runExecutorPairTool(context)
    case 'executor_pause':
    case 'executor_drain':
    case 'executor_revoke':
      return () => runExecutorLifecyclePrepareTool(context, {
        action: toolName.replace('executor_', '') as 'pause' | 'drain' | 'revoke',
        executorId: args.executorId,
      })
    case 'executor_descriptor_review_prepare':
      return () => runExecutorDescriptorReviewPrepareTool(context, {
        executorId: args.executorId,
        revision: args.revision,
        status: args.status,
      })
    case 'executor_agent_access_prepare':
      return () => runExecutorAgentAccessPrepareTool(context, {
        agentId: args.agentId,
        executorId: args.executorId,
        operationKey: args.operationKey,
        state: args.state,
      })
    case 'executor_agent_grant_prepare':
      return () => runExecutorAgentGrantPrepareTool(context, {
        agentId: args.agentId,
        executorId: args.executorId,
        state: args.state,
      })
    case 'executor_private_assignment_prepare':
      return () => runExecutorPrivateAssignmentPrepareTool(context, {
        action: args.action,
        executorId: args.executorId,
        principalId: args.principalId,
        principalKind: args.principalKind,
        role: args.role,
      })
    case 'executor_workspace_promotion_prepare':
      return () => runExecutorWorkspacePromotionPrepareTool(context, {
        reviewCommandId: args.reviewCommandId,
      })
    default:
      return null
  }
}
