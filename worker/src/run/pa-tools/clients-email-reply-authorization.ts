import type { Prisma } from '@prisma/client'
import { prepareCommsQuestionReplyAuthority, type CommsQuestionReplyReceipt } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { evaluateClientsSendGate } from '../execute/clients-send-gate.js'
import { hasDispatchedClientsDraftApproval } from './clients-draft-approval.js'
import { runConversationId } from './clients-conversations.js'

/** Human Send remains mandatory except for one fresh, explicitly shared customer answer. */
export const clientsEmailReplyAuthorizer = (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  receipt: CommsQuestionReplyReceipt,
) => {
  let questionAuthority: Awaited<ReturnType<typeof prepareCommsQuestionReplyAuthority>> = null
  const authorize = async (tx?: Prisma.TransactionClient): Promise<boolean> => {
    const client = tx ? tx as typeof context.prisma : context.prisma
    if (await hasDispatchedClientsDraftApproval({ ...context, prisma: client }, args)) {
      questionAuthority = null
      return true
    }
    if (!context.consumedSources) return false
    // The transport uses the explicit consume/recheck methods around its locks.
    if (tx) return questionAuthority !== null && await questionAuthority.authorize(tx)
    const conversationId = runConversationId(context)
    const purpose = context.actorContext.actionContext.purpose
    const decision = await evaluateClientsSendGate(context.prisma, {
      agent: { id: context.agentId }, channel: context.channel, run: context.run,
      commsConversationId: conversationId ?? undefined, consumedSources: context.consumedSources,
    }, { args, purpose }, context.uoaEntitlementDeps)
    if (decision.required) return false
    const preflight = await prepareCommsQuestionReplyAuthority(context.prisma, {
      organizationId: context.channel.organizationId, agentId: context.agentId, runId: context.run.id,
      conversationId: conversationId ?? undefined, purpose, receipt,
    }, context.uoaEntitlementDeps)
    if (!preflight || !await context.prisma.$transaction(tx => preflight.authorize(tx))) {
      questionAuthority = null
      return false
    }
    // The preflight receipt was consumed in its own read transaction. Prepare
    // a new receipt for the actual send transaction's consume-before-lock phase.
    questionAuthority = await prepareCommsQuestionReplyAuthority(context.prisma, {
      organizationId: context.channel.organizationId, agentId: context.agentId, runId: context.run.id,
      conversationId: conversationId ?? undefined, purpose, receipt,
    }, context.uoaEntitlementDeps)
    return questionAuthority !== null
  }
  return Object.assign(authorize, {
    consume: async (tx: Prisma.TransactionClient) => questionAuthority !== null
      ? await questionAuthority.consume(tx)
      : await hasDispatchedClientsDraftApproval({ ...context, prisma: tx as typeof context.prisma }, args),
    recheck: async (tx: Prisma.TransactionClient) => questionAuthority !== null
      ? await questionAuthority.recheck(tx)
      : await hasDispatchedClientsDraftApproval({ ...context, prisma: tx as typeof context.prisma }, args),
  })
}
