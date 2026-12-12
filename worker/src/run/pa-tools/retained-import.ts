import { RETAINED_IMPORT_TOOL_OPERATIONS } from '@nessie/schemas'
import { isExplicitToolGranted } from '@nessie/runtime'
import { executeRetainedImportTool } from '@nessie/executor-manage'
import { requireDelegatedExecutorSurface } from './executor-human-surface.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'

/** Called from the ordinary builtin dispatcher after its registry/grant gate. */
export async function runRetainedImportTool(context: BuiltinToolRuntimeContext, name: string, args: unknown)
: Promise<ToolExecutionResult> {
  if (!RETAINED_IMPORT_TOOL_OPERATIONS.some(operation => operation.name === name)) {
    throw new Error('RETAINED_TOOL_OPERATION_UNKNOWN')
  }
  // Re-read the same protected policy used by discovery, including the PA.
  // A resumed run or stale loaded schema cannot retain a withdrawn grant.
  const current = await context.prisma.agent.findUnique({ where: { id: context.agentId },
    select: { organizationId: true, toolPolicy: true } })
  if (!current || current.organizationId !== context.actorContext.tenant.organizationId
    || !isExplicitToolGranted(current.toolPolicy, name)) throw new Error('RETAINED_TOOL_NOT_GRANTED')
  const actor = await requireDelegatedExecutorSurface(context)
  const result = await executeRetainedImportTool({ prisma: context.prisma,
    humanAuthority: context.humanAuthorityAdmission, actor, name, args })
  if (!result.ok) throw new Error(JSON.stringify(result))
  return { toolName: name, inputSummary: 'Retained source management', outputPreview: JSON.stringify(result) }
}
