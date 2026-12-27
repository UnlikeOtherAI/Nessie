import { readAgentTodoScheduledKickoff, type CommsSourceAuthorityDeps } from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'

import { rerenderClientsReplyKickoff } from '../../control/clients-reply-kickoff.js'
import { rerenderInternalEventKickoff } from '../../control/internal-event-wake.js'
import { kickoffMetadata, rerenderTicketWorkKickoff } from '../../control/ticket-work-run.js'
import { resolveAgentTodoKickoffPrompt } from './todo-kickoff.js'
import type { RunContext } from './types.js'
import { otherRequest, type RunRequest } from './trigger-words.js'
import { personalSmsRunAuthorized } from '../../control/personal-sms-run-authority.js'
import { PERSONAL_SMS_OWNER_PURPOSE } from '../../control/personal-sms-owner-run.js'
import { isPersonalGuestBookingPurpose } from '@nessie/team-admin/personal-guest'

/**
 * The request a run starts from, once it holds its claim: the trigger
 * message's own words, unless the message is a kickoff the platform rebuilds
 * at the start of the run that consumes it — then other words
 * (`RunRequest.messageWords` null, `trigger-words.ts`).
 *
 * - A personal SMS owner's turn keeps the message's words as its request,
 *   framed by a fixed preamble; a guest booking's is unchanged.
 * - An agent-todo kickoff claims ("Run now", words unchanged) or materialises
 *   its items and rewrites the request from them (a scheduled kickoff)
 *   (`resolveAgentTodoKickoffPrompt`).
 * - A `ticket.work` kickoff is rendered again from its work record as it is
 *   now (`rerenderTicketWorkKickoff`, docs/standards/ticket-work.md → "What
 *   every wake says"): a wake that pended behind another run may drain after
 *   the ticket moved on, the work ended or parked, and its run is told that —
 *   never the state it was queued in.
 * - An internal event's kickoff is rendered again through its event's hook
 *   from the trigger and the facts as they are now
 *   (`rerenderInternalEventKickoff`, docs/standards/internal-events.md).
 * - A Clients kickoff is rendered again from its conversation and the agent's
 *   role as they are now (`rerenderClientsReplyKickoff`).
 */
export const resolveRunKickoffPrompt = async (
  prisma: PrismaClient,
  context: RunContext,
  input: {
    actorContext?: AuthorizedActionContext
    messageId: string
    metadata: Prisma.JsonValue | null
    request: RunRequest
  },
  deps: CommsSourceAuthorityDeps = {},
): Promise<RunRequest> => {
  if (input.actorContext?.actionContext.purpose === PERSONAL_SMS_OWNER_PURPOSE
    || isPersonalGuestBookingPurpose(input.actorContext?.actionContext.purpose)) {
    if (!input.actorContext) throw new Error('PERSONAL_SMS_AUTHORITY_REVOKED')
    if (!await personalSmsRunAuthorized(prisma, { actorContext: input.actorContext,
      runId: context.run.id, agentId: context.agent.id, threadId: context.run.threadId })) {
      throw new Error('PERSONAL_SMS_AUTHORITY_REVOKED')
    }
    if (isPersonalGuestBookingPurpose(input.actorContext.actionContext.purpose)) return input.request
    return { ...input.request, prompt: 'The owner is speaking through their UOA-verified personal SMS number. '
      + 'Use the ordinary private assistant context and tools, retaining all approval requirements. '
      + 'Your final reply is sent as SMS: use plain text, at most 1200 characters, in the owner’s language. '
      + 'Approval cards remain in this private conversation in Nessie; explain when the owner must open it.\n\n'
      + input.request.prompt }
  }
  const todo = await resolveAgentTodoKickoffPrompt(prisma, context, {
    ...(input.actorContext ? { actorContext: input.actorContext } : {}),
    messageId: input.messageId, metadata: input.metadata, prompt: input.request.prompt,
  })
  const rerender = {
    messageId: input.messageId,
    metadata: input.metadata,
    agentId: context.agent.id,
    threadId: context.run.threadId,
  }
  const kickoff = kickoffMetadata(input.metadata)
  if (kickoff) context.ticketWorkSteered = kickoff.events.some(event => event.source?.kind === 'thread_message')
  const rendered = await rerenderTicketWorkKickoff(prisma, rerender)
    ?? await rerenderInternalEventKickoff(prisma, rerender, { humanAuthorityAdmission: deps.humanAuthority })
    ?? await rerenderClientsReplyKickoff(prisma, rerender, deps)
  if (rendered !== null) return otherRequest(rendered)
  // A scheduled checklist kickoff always rewrites the request from its items; a claim leaves it as it was.
  return readAgentTodoScheduledKickoff(input.metadata) ? otherRequest(todo) : input.request
}
