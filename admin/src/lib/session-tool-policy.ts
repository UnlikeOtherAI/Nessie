import { executorSessionAnswerProblem, type ExecutorSessionActionBody } from '@nessie/schemas'
import type { ExecutorSessionToolView } from '../facades/executors/session-transport'
import { approvalDeclinedByMessage } from '../components/features/executors/executor-session-requests'

/** These are prerequisite reports, never executable placeholders or a second session protocol. */
export const SESSION_TOOL_UNAVAILABLE = {
  source_catalog: 'admitted_three_source_catalog_unbound',
  source_filter: 'admitted_three_source_catalog_unbound',
  source_order: 'original_catalog_order_unbound',
  full_history: 'admitted_history_paging_unbound',
  create: 'admitted_creation_unbound',
  queue_edit: 'original_queue_operations_unbound',
  queue_reorder: 'original_queue_operations_unbound',
  lifecycle: 'original_lifecycle_operations_unbound',
  secret_reference: 'canonical_session_secret_reference_unbound',
  lineage: 'admitted_lineage_unbound',
  files: 'admitted_file_resource_unbound',
  review: 'admitted_review_operations_unbound',
  interactive: 'admitted_resource_handles_unbound',
  subscribe: 'admitted_bounded_stream_handles_unbound',
} as const

/** The legacy facade does not carry app-source identity. A provider never supplies that identity. */
export const sessionToolIdentity = (view: ExecutorSessionToolView, executorId: string, sessionId: string) => ({
  executorId, sessionId, source: null, sourceState: 'not_reported' as const,
  provider: view.session.agent,
})

export const sessionToolWriteProblem = (
  view: ExecutorSessionToolView, body: ExecutorSessionActionBody,
): string | null => {
  if (!view.canInteract) return 'read_only'
  if (!view.online) return 'offline'
  const conversation = view.conversation
  if (!conversation) return 'conversation_unavailable'
  const requests = conversation.requests ?? []
  if (body.kind === 'interrupt') return conversation.canInterrupt ? null : 'interrupt_unavailable'
  if (body.kind === 'answer') {
    const request = requests.find((entry) => entry.id === body.answer?.requestId)
    if (body.answer?.secret !== undefined || request?.kind === 'secret'
      || request?.questions?.some((question) => question.secret)) return 'canonical_secret_reference_required'
    if (!body.answer) return 'answer_required'
    return executorSessionAnswerProblem(request, { ...body.answer, secret: false }) ?? null
  }
  if (conversation.sendMode !== body.kind) return 'send_mode_changed'
  // Reuse the composer's structural pending-request policy, but require an explicit answer here.
  if (approvalDeclinedByMessage(requests)) return 'answer_pending_approval_explicitly'
  if (requests.some((request) => request.status === 'pending' && (request.kind === 'secret'
    || request.questions?.some((question) => question.secret)))) return 'canonical_secret_reference_required'
  return null
}

/** No usage, costs, host ownership keys, credential values or copied person records. */
export const sessionToolSummary = (view: ExecutorSessionToolView) => ({
  online: view.online, canInteract: view.canInteract === true,
  sendMode: view.conversation?.sendMode ?? null, canInterrupt: view.conversation?.canInterrupt ?? false,
  history: { kind: 'recent_snapshot', truncated: view.conversation?.truncated ?? true,
    messageCount: view.conversation?.messages.length ?? 0 },
  requests: (view.conversation?.requests ?? []).map((request) => ({
    id: request.id, kind: request.kind, status: request.status, answerable: request.answerable,
    sensitive: request.kind === 'secret' || request.questions?.some((question) => question.secret) === true,
  })),
  unavailable: SESSION_TOOL_UNAVAILABLE,
})
