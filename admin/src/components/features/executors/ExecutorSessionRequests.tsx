import { useTranslation } from 'react-i18next'
import type { ExecutorSessionRequest } from '@nessie/schemas'

import { ExecutorSessionApprovalCard } from './ExecutorSessionApprovalCard'
import { ExecutorSessionQuestionCard } from './ExecutorSessionQuestionCard'
import type { SessionRequestContext } from './ExecutorSessionRequestFrame'
import { ExecutorSessionSecretCard } from './ExecutorSessionSecretCard'
import { orderSessionRequests } from '../../../lib/executor-session-requests'

const RequestCard = ({ context, request }: { context: SessionRequestContext; request: ExecutorSessionRequest }) => {
  if (request.kind === 'question') return <ExecutorSessionQuestionCard context={context} request={request} />
  if (request.kind === 'secret') return <ExecutorSessionSecretCard context={context} request={request} />
  return <ExecutorSessionApprovalCard context={context} request={request} />
}

/**
 * What the session asked its owner, at the end of its conversation: what
 * still waits, one card per request, directly above the composer, where a
 * person's answer goes. What settled before this page answered anything is
 * history and folds away above them, saying how much is there; what this page
 * just answered stays in place, so the person sees what their answer did.
 */
export const ExecutorSessionRequests = ({ context, requests }: {
  context: SessionRequestContext; requests: readonly ExecutorSessionRequest[]
}) => {
  const { t } = useTranslation('dev')
  const { pending, settled } = orderSessionRequests(requests)
  const earlier = settled.filter((request) => !context.answered[request.id])
  const shown = [...settled.filter((request) => context.answered[request.id]), ...pending]
  if (!earlier.length && !shown.length) return null
  return (
    <div className="grid min-w-0 gap-3" data-testid="dev-requests">
      {earlier.length ? (
        <details className="agent-card-details" data-testid="dev-requests-earlier">
          <summary className="min-h-11 content-center md:min-h-0">{t('request.earlier', { count: earlier.length })}</summary>
          <ol className="agent-card-details-body">
            {earlier.map((request) => (
              <li className="min-w-0" key={request.id}><RequestCard context={context} request={request} /></li>
            ))}
          </ol>
        </details>
      ) : null}
      {shown.length ? (
        <ol className="grid min-w-0 gap-3">
          {shown.map((request) => (
            <li className="min-w-0" key={request.id}><RequestCard context={context} request={request} /></li>
          ))}
        </ol>
      ) : null}
    </div>
  )
}
