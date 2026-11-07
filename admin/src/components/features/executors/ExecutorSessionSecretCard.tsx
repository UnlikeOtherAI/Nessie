import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExecutorSessionRequest } from '@nessie/schemas'

import { AgentCardSecret } from '../channels/AgentCardSecret'
import { useTrackedSessionAction } from '../../../facades/executors/session-actions'
import {
  ExecutorSessionRequestFrame, requestButtonClass, type SessionRequestContext,
} from './ExecutorSessionRequestFrame'

/**
 * A secret the agent needs — an API key, a password — and where the computer
 * will write it. The value goes from this field to the computer and nowhere
 * else: it is cleared from the page as it is sent, never drawn again, and the
 * conversation never carries it. A reader who cannot answer sees what is asked
 * and where it would go, without a field.
 */
export const ExecutorSessionSecretCard = ({ context, request }: {
  context: SessionRequestContext; request: ExecutorSessionRequest
}) => {
  const { t } = useTranslation('dev')
  const action = useTrackedSessionAction(context.executorId, context.sessionId, context.onRefused)
  const [value, setValue] = useState('')
  const params = {
    computer: context.computer, destination: request.destination ?? '', envName: request.envName ?? '',
    program: context.program,
  }
  const where = request.destination
    ? t(request.envName ? 'request.secret.whereEnv' : 'request.secret.where', params)
    : t('request.secret.whereComputer', params)
  const answerable = context.canInteract && request.answerable
  const send = () => {
    const secret = value
    setValue('')
    context.onAnswered(request.id, { kind: 'secret' })
    action.submit({ answer: { requestId: request.id, secret }, id: crypto.randomUUID(), kind: 'answer' })
  }
  return (
    <ExecutorSessionRequestFrame
      action={action}
      actions={(disabled) => <>
        <button className={requestButtonClass('primary')} data-testid="dev-secret-save"
          disabled={disabled || !value} onClick={send} type="button">
          {request.destination ? t('request.secret.save', params) : t('request.secret.send')}
        </button>
        <button className={requestButtonClass('secondary')} data-testid="dev-request-decline" disabled={disabled}
          onClick={() => {
            setValue('')
            context.onAnswered(request.id, { decision: 'decline' })
            action.submit({ answer: { decision: 'decline', requestId: request.id }, id: crypto.randomUUID(), kind: 'answer' })
          }}
          type="button">
          {t('request.decision.decline')}
        </button>
      </>}
      context={context}
      request={request}
    >
      <div className="agent-card-blocks">
        {request.justification ? (
          <p className="agent-card-text whitespace-pre-wrap break-words">{request.justification}</p>
        ) : null}
        {answerable && !action.busy && action.outcome?.state !== 'accepted' && !action.unconfirmed ? (
          <AgentCardSecret
            agentName={context.program}
            block={{
              destinationLabel: request.destination ?? context.computer, help: where, key: request.id,
              label: request.secretName ?? request.title, type: 'secret',
            }}
            disabled={!context.online}
            onChange={setValue}
            value={value}
          />
        ) : (
          <p className="agent-card-text" data-testid="dev-secret-where">
            {request.secretName ? `${request.secretName} · ` : ''}{where}
          </p>
        )}
      </div>
    </ExecutorSessionRequestFrame>
  )
}
