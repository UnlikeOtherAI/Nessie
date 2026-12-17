import {
  isPersonAuthoredMessageMetadata,
  NESSIE_SUPPORT_CARD_DECLINE,
  NESSIE_SUPPORT_CARD_FIELD,
  NESSIE_SUPPORT_CARD_SEND,
  NESSIE_SUPPORT_REPORT_MAX_CHARS,
  NESSIE_SUPPORT_REPORT_TOOL,
  NessieReportOfferInputSchema,
} from '@nessie/schemas'
import { isInlineCustomerSupportEnabled, nessieSupportTeamId } from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveLiveActingMember } from './access.js'
import { postAgentCard } from './agent-card-post.js'

/**
 * `nessie_report_offer`: the card that asks the person who is talking to the
 * agent whether to report a Nessie problem to Nessie Support
 * (docs/standards/nessie-support.md). The agent's draft is bound to the card
 * server-side, so only that person sees it; their press sends or declines it
 * without waking the agent.
 */
export const runNessieReportOfferTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const runContext = context.runContext
  const messageId = runContext?.run.triggerMessageId
  if (!runContext || !messageId || runContext.run.delegationInvocationId || runContext.mailAutomation) {
    throw new Error('A report can only be offered to the person you are talking to.')
  }
  if (!nessieSupportTeamId() || !await isInlineCustomerSupportEnabled()) {
    throw new Error('Reporting to Nessie Support is not available here.')
  }
  const member = await resolveLiveActingMember(context)
  const request = await context.prisma.message.findFirst({
    where: { id: messageId, userId: member.userId, role: 'user', threadId: context.run.threadId, deletedAt: null },
    select: { metadata: true },
  })
  if (!request || !isPersonAuthoredMessageMetadata(request.metadata)) {
    throw new Error('Only the person who sent this message can be offered a report.')
  }
  const args = NessieReportOfferInputSchema.parse(input)
  const created = await postAgentCard(context, runContext, {
    card: {
      schemaVersion: 1,
      title: 'Would you like me to report this to the Nessie team for fixing?',
      blocks: [{
        type: 'input', key: NESSIE_SUPPORT_CARD_FIELD, label: 'What happened', input: 'textarea',
        maxLength: NESSIE_SUPPORT_REPORT_MAX_CHARS, required: true,
      }],
      actions: [
        { key: NESSIE_SUPPORT_CARD_DECLINE, label: 'Not now', style: 'secondary', submits: false },
        { key: NESSIE_SUPPORT_CARD_SEND, label: 'Send', style: 'primary', submits: true },
      ],
    },
    supportReport: { teamId: member.teamId, agentName: runContext.agent.name, draft: args.report },
    respondentUserIds: [member.userId],
    expiresAt: null,
  })
  return {
    deliveredToConversation: true,
    inputSummary: 'Offer a Nessie Support report',
    outputPreview: JSON.stringify({ cardId: created.cardId, messageId: created.messageId, status: 'open' }),
    toolName: NESSIE_SUPPORT_REPORT_TOOL,
  }
}
