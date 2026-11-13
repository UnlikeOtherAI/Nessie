import { useTranslation } from 'react-i18next'
import type { ExecutorSessionDecision, ExecutorSessionRequest } from '@nessie/schemas'

import { useTrackedSessionAction } from '../../../facades/executors/session-actions'
import { approvalDecisions } from '../../../lib/executor-session-requests'
import {
  ExecutorSessionRequestFrame, requestButtonClass, type SessionRequestContext,
} from './ExecutorSessionRequestFrame'

const codeClass = [
  'max-h-60 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded-md border border-[color:var(--sep)]',
  'bg-[var(--overlay-weak)] p-2 font-mono text-xs text-[color:var(--tx)]',
].join(' ')

/** What a person is approving, exactly as the agent will do it. */
const ApprovalBody = ({ request }: { request: ExecutorSessionRequest }) => {
  const { t } = useTranslation('dev')
  return (
    <div className="agent-card-blocks">
      {request.justification ? (
        <p className="agent-card-text whitespace-pre-wrap break-words">{request.justification}</p>
      ) : null}
      {request.kind === 'command' && request.command ? (
        <div className="grid gap-1">
          <pre className={codeClass} data-testid="dev-request-command">{request.command}</pre>
          {request.cwd ? (
            <p className="text-xs text-[color:var(--tx3)]">{t('request.command.folder', { folder: request.cwd })}</p>
          ) : null}
        </div>
      ) : null}
      {request.kind === 'file_change' && request.files?.length ? (
        <ul className="grid gap-1" aria-label={t('request.files.label')}>
          {request.files.map((file) => (
            <li className="flex min-w-0 items-baseline gap-2 text-xs" key={`${file.change}:${file.path}`}>
              <span className="shrink-0 text-[color:var(--tx3)]">{t(`request.files.${file.change}`)}</span>
              <span className="min-w-0 break-all font-mono text-[color:var(--tx)]">{file.path}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {request.kind === 'file_change' && request.diff ? (
        <details className="agent-card-details">
          <summary>{t('request.files.diff')}</summary>
          <div className="agent-card-details-body">
            <pre className={codeClass} data-testid="dev-request-diff">{request.diff}</pre>
          </div>
        </details>
      ) : null}
      {request.kind === 'permission' && request.input ? (
        <pre className={codeClass} data-testid="dev-request-input">{request.input}</pre>
      ) : null}
    </div>
  )
}

/**
 * A command to run, files to change or a tool to use, waiting on the owner's
 * word. The buttons are the ones this provider accepts, in its order; a
 * decline with a note goes through the composer below, where the note is the
 * agent's next instruction.
 */
export const ExecutorSessionApprovalCard = ({ context, request }: {
  context: SessionRequestContext; request: ExecutorSessionRequest
}) => {
  const { t } = useTranslation('dev')
  const action = useTrackedSessionAction(context.executorId, context.sessionId, context.onRefused)
  const decide = (decision: ExecutorSessionDecision) => {
    context.onAnswered(request.id, { decision })
    action.submit({ answer: { decision, requestId: request.id }, id: crypto.randomUUID(), kind: 'answer' })
  }
  const allow = request.kind === 'permission' ? 'allow' : 'approve'
  return (
    <ExecutorSessionRequestFrame
      action={action}
      actions={(disabled) => approvalDecisions(request).map((decision) => (
        <button
          className={requestButtonClass(decision === 'accept' ? 'primary' : 'secondary')}
          data-testid={`dev-request-${decision}`}
          disabled={disabled}
          key={decision}
          onClick={() => decide(decision)}
          type="button"
        >
          {t(`request.decision.${decision === 'accept' || decision === 'accept_for_session'
            ? `${allow}.${decision}` : decision}`)}
        </button>
      ))}
      context={context}
      request={request}
    >
      <ApprovalBody request={request} />
    </ExecutorSessionRequestFrame>
  )
}
