import type { PrismaClient } from '@prisma/client'
import { executorIMessageRecipientKnown, normalizeIMessageHandle } from '@nessie/executor-manage'
import { IMESSAGE_SEND_TOOL_ID } from '@nessie/runtime'
import { personalIMessageConversationExists } from '@nessie/team-admin'

export const IMESSAGE_FIRST_MESSAGE_REASON = 'Your Personal Assistant is sending your first iMessage to somebody who has not written '
  + 'to you from this Mac, so you approve it first.'

/**
 * The `structuralGate` hook for `executor_imessage_send` (docs/standards/imessage.md):
 * a message to somebody the owner already corresponds with from this Mac goes
 * at once; the first to anybody else waits for the owner's approval, in the
 * conversation it came from, with the exact address and words. Every other
 * tool returns null. The machine is the run's own `imessage.send` binding,
 * never one the model names that the run does not hold.
 */
export const buildIMessageSendApprovalHook = (prisma: PrismaClient, runId: string) =>
  async (input: { toolName: string; args: Record<string, unknown> }) => {
    if (input.toolName !== IMESSAGE_SEND_TOOL_ID) return null
    if (typeof input.args.to !== 'string' || input.args.to.trim().length === 0) return { escalate: false }
    const bindings = await prisma.executorBinding.findMany({
      where: { runId, operationKey: 'imessage.send' }, select: { executorId: true },
    })
    const named = typeof input.args.executorId === 'string' ? input.args.executorId : null
    const executorId = named ?? (bindings.length === 1 ? bindings[0]!.executorId : null)
    // No machine this run holds: the dispatch refuses it, so there is nothing to approve.
    if (!executorId || !bindings.some((binding) => binding.executorId === executorId)) return { escalate: false }
    const row = await prisma.executorIMessage.findUnique({ where: { executorId },
      select: { ownerUserId: true, commsEndpointId: true } })
    if (!row) return { escalate: false }
    const handle = normalizeIMessageHandle(input.args.to)
    const known = await executorIMessageRecipientKnown(prisma, executorId, handle)
      || await personalIMessageConversationExists(prisma, { executorId, ownerUserId: row.ownerUserId, handle })
      // In Clients mode the chat lives on the owner's iMessage channel instead of their PA home.
      || Boolean(row.commsEndpointId && await prisma.commsStream.count({ where: {
        endpointId: row.commsEndpointId, customerAddress: { equals: handle, mode: 'insensitive' } } }) > 0)
    if (known) return { escalate: false }
    return {
      escalate: true,
      reason: IMESSAGE_FIRST_MESSAGE_REASON,
      // The address and the words are read from the frozen invocation, not copied here.
      contextExtra: { executorId },
      requiredApproverUserId: row.ownerUserId,
    }
  }
