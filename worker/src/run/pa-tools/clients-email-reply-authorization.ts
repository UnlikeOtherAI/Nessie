import type { Prisma } from '@prisma/client'
import { prepareCommsReleasedReplyAuthority, type CommsQuestionReplyReceipt } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { evaluateClientsSendGate } from '../execute/clients-send-gate.js'
import { hasDispatchedClientsDraftApproval } from './clients-draft-approval.js'
import { runConversationId } from './clients-conversations.js'

/**
 * Human Send remains mandatory except for one fresh, explicitly shared
 * customer answer, or one fresh wake telling a settled customer service result.
 */
export const clientsEmailReplyAuthorizer = (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  receipt: CommsQuestionReplyReceipt,
) => {
  let questionAuthority: Awaited<ReturnType<typeof prepareCommsReleasedReplyAuthority>> = null
  return async (tx?: Prisma.TransactionClient): Promise<boolean> => {
    const client = tx ? tx as typeof context.prisma : context.prisma
    if (await hasDispatchedClientsDraftApproval({ ...context, prisma: client }, args)) return true
    if (!context.consumedSources) return false
    // The transport invokes this again under its locks using only prepared UOA reads.
    if (tx) return questionAuthority !== null && questionAuthority(tx)
    const conversationId = runConversationId(context)
    const purpose = context.actorContext.actionContext.purpose
    const decision = await evaluateClientsSendGate(context.prisma, {
      agent: { id: context.agentId }, channel: context.channel, run: context.run,
      commsConversationId: conversationId ?? undefined, consumedSources: context.consumedSources,
    }, { args, purpose }, { humanAuthority: context.humanAuthorityAdmission,
      assuranceResolver: context.uoaAssuranceResolver })
    if (decision.required) return false
    questionAuthority = await prepareCommsReleasedReplyAuthority(context.prisma, {
      organizationId: context.channel.organizationId, agentId: context.agentId, runId: context.run.id,
      conversationId: conversationId ?? undefined, purpose, receipt,
    }, { humanAuthority: context.humanAuthorityAdmission, assuranceResolver: context.uoaAssuranceResolver })
    return questionAuthority !== null && questionAuthority(context.prisma)
  }
}
