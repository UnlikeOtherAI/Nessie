import { agentHoursAwayLine } from '@nessie/schemas'

import { createAgentMessage } from './agent-message.js'
import { applyRunReplyBookkeeping } from './lifecycle.js'
import type { MemberRulesDecision } from './member-rules-admission.js'
import { publishMessageCreated } from './realtime.js'
import { publishAfterCommit } from './terminal-publication.js'
import type { RunJobTriggerMessage } from './run-job-admission.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * Outside a member's agent hours the run is not started
 * (docs/standards/member-agent-rules.md → "Agent hours"). When the member
 * themselves wrote the message, the agent answers with one fixed line, in the
 * member's interface language, saying when it is back; a scheduled wake or a
 * trigger has nobody waiting and posts nothing. Only the job that cancelled
 * the run before funding admission can post this answer.
 */
export const answerOutsideAgentHours = async (
  deps: ExecutionDependencies,
  context: RunContext,
  message: RunJobTriggerMessage,
  decision: Extract<MemberRulesDecision, { kind: 'outside_hours' }>,
): Promise<void> => {
  if (message.role === 'user' && message.userId === decision.memberUserId) {
    const content = agentHoursAwayLine(decision.language, decision.reopens)
    const posted = await createAgentMessage(deps.prisma, context, {
      agentId: context.agent.id,
      content,
      role: 'assistant',
      threadId: context.run.threadId,
      ...(context.replyRootMessageId ? { rootMessageId: context.replyRootMessageId } : {}),
    })
    const reply = await applyRunReplyBookkeeping(deps.prisma, context, posted.createdAt)
    await publishAfterCommit(context.run.id, () => publishMessageCreated(deps.realtimeTransport, context, {
      content: posted.content, messageId: posted.id, role: posted.role, ...(reply ? { reply } : {}),
    }))
  }
}
