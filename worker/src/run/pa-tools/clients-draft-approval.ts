import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { hashJsonValue } from '../tool-util.js'

/** The authorizer consumed this human decision for this exact resumed call.
 * SMTP rechecks the immutable receipt; an actor-supplied approval flag is never
 * enough. Repeating the same call still uses its durable transport send key. */
export const hasDispatchedClientsDraftApproval = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
): Promise<boolean> => {
  const proof = context.actorContext.approval
  if (!proof?.approvalId || !proof.approvalProof || !context.toolCallId) return false
  const approval = await context.prisma.approvalRequest.findFirst({ where: {
    id: proof.approvalId, continuationToken: proof.approvalProof,
    organizationId: context.channel.organizationId, agentId: context.agentId,
    action: 'tool.invoke', status: 'approved', toolName: 'clients_reply',
    toolCallId: context.toolCallId, argsHash: hashJsonValue(args), proofConsumedAt: { not: null },
    resolverId: { not: null },
  }, select: { runId: true, resolverId: true, requiredApproverUserId: true } })
  if (!approval?.runId || approval.resolverId === context.agentId
    || !approval.requiredApproverUserId || approval.resolverId !== approval.requiredApproverUserId) return false
  const run = await context.prisma.run.findUnique({ where: { id: context.run.id },
    select: { continuationOfRunId: true } })
  return run?.continuationOfRunId === approval.runId
}
