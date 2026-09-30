import { TeamScopeError } from '@nessie/db'
import { readOriginalMcpExecution, recheckOriginalMcpExecution, type OriginalMcpExecution } from '@nessie/runtime'

/** Attribution is compared with the original job's canonical parents; it cannot mint authority. */
export const requireMcpExecutionForToolset = async (
  execution: OriginalMcpExecution | undefined,
  expected: { organizationId: string; agentId: string; channelId: string; runId?: string | null },
): Promise<OriginalMcpExecution> => {
  const original = execution ?? await readOriginalMcpExecution()
  const parents = await recheckOriginalMcpExecution(original)
  if (parents.organizationId !== expected.organizationId || parents.agentId !== expected.agentId
    || parents.channelId !== expected.channelId || (expected.runId && parents.runId !== expected.runId)) {
    throw new TeamScopeError('MCP attribution differs from its original execution.')
  }
  return original
}
