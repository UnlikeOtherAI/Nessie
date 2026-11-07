import type { ExecutorSessionRequest } from '@nessie/schemas'

import { ExecutorSessionApprovalCard } from './ExecutorSessionApprovalCard'
import { ExecutorSessionQuestionCard } from './ExecutorSessionQuestionCard'
import type { SessionRequestContext } from './ExecutorSessionRequestFrame'
import { ExecutorSessionSecretCard } from './ExecutorSessionSecretCard'
import { orderSessionRequests } from './executor-session-requests'

const RequestCard = ({ context, request }: { context: SessionRequestContext; request: ExecutorSessionRequest }) => {
  if (request.kind === 'question') return <ExecutorSessionQuestionCard context={context} request={request} />
  if (request.kind === 'secret') return <ExecutorSessionSecretCard context={context} request={request} />
  return <ExecutorSessionApprovalCard context={context} request={request} />
}

/**
 * What the session asked its owner, at the end of its conversation: what has
 * settled first, saying what happened, then what still waits — one card per
 * request, directly above the composer, where a person's answer goes.
 */
export const ExecutorSessionRequests = ({ context, requests }: {
  context: SessionRequestContext; requests: readonly ExecutorSessionRequest[]
}) => {
  const { pending, settled } = orderSessionRequests(requests)
  if (!pending.length && !settled.length) return null
  return (
    <ol className="grid min-w-0 gap-3" data-testid="dev-requests">
      {[...settled, ...pending].map((request) => (
        <li className="min-w-0" key={request.id}><RequestCard context={context} request={request} /></li>
      ))}
    </ol>
  )
}
