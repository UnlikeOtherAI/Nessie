import { useConversation } from '../../../../facades/threads/hooks'
import { useTicketWorkThreadGate } from '../../../../facades/ticket-work/hooks'

/**
 * The conversation record can be withheld from a room member outside the project.
 * The work-thread endpoint still tells that member whether they may post. Never
 * borrow a previous conversation's title or posting rights during a switch.
 */
export function useThreadPosting(threadId?: string | null) {
  const query = useConversation(threadId ?? undefined)
  const record = threadId && !query.isPlaceholderData && !query.isError && query.data?.id === threadId
    ? query.data : null
  const needsGate = Boolean(threadId && (record?.ticket || query.isError))
  const gate = useTicketWorkThreadGate(threadId, needsGate)
  const work = needsGate && !gate.isError && !gate.isPlaceholderData ? gate.data : undefined
  const checking = Boolean(threadId && (needsGate ? work === undefined : !record))
  return {
    conversationRecord: record,
    checking,
    workThread: work ? {
      messageOutcome: work.messageOutcome,
      readOnly: !work.viewerCanPost,
      taskTitle: work.taskTitle,
      ticketHref: `/projects/${work.projectId}/board?task=${encodeURIComponent(work.taskId)}`,
    } : null,
  }
}
