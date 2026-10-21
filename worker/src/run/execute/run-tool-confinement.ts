import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { RunContext } from './types.js'
import { personalSmsRunAuthorized } from '../../control/personal-sms-run-authority.js'
import { ticketWorkStandingRefusal } from './ticket-work-standing-gate.js'
import { clientsReplyRunRefusal } from './clients-reply-setup.js'
import { internalEventRunRefusal } from './internal-event-run-setup.js'
import { emailReplyReadRefusal } from './email-trigger-reply-confinement.js'

/** Transport/work-purpose confinement precedes tool grants and human approvals. */
export const runToolConfinement = async (prisma: PrismaClient, input: {
  context: RunContext; actorContext: AuthorizedActionContext; executorToolNames?: ReadonlySet<string>
  toolName: string; args: Record<string, unknown>
}) => {
  const { context, actorContext, toolName, args, executorToolNames } = input
  if (!await personalSmsRunAuthorized(prisma, { actorContext, runId: context.run.id,
    agentId: context.agent.id, threadId: context.run.threadId })) {
    return { message: 'Personal SMS authority is no longer available.',
      source: 'personal_sms_authority', reason: 'tool_not_granted' as const }
  }
  const email = await emailReplyReadRefusal(prisma, context.emailTriggerReply, toolName, args)
  if (email) return { message: email, source: 'email_reply_scope', reason: 'tool_not_granted' as const }
  const standing = ticketWorkStandingRefusal({ args, context, executorToolNames, toolName })
  if (standing) return { message: standing, source: 'ticket_work_standing_gate',
    reason: 'ticket_work_standing' as const }
  const clients = clientsReplyRunRefusal(toolName, actorContext, context.websiteChatAnswerSpaceIds != null)
  if (clients) return { message: clients, source: 'clients_reply_gate', reason: 'clients_reply_confined' as const }
  const event = internalEventRunRefusal(toolName, actorContext)
  return event ? { message: event, source: 'internal_event_gate', reason: 'internal_event_confined' as const } : null
}
