import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Notice } from '../../primitives/Notice'
import type { TrackedSessionAction } from '../../../facades/executors/session-actions'

export type SessionDeliveryState = NonNullable<TrackedSessionAction['outcome']>['state']

/**
 * Where one owner action stands: waiting for the computer to confirm it,
 * accepted, refused, unconfirmable or expired — and, when the server never
 * confirmed it had the action at all, a Retry that repeats the same action.
 * When Nessie itself refused it outright, nothing was stored and the same
 * action would be refused again, so the refusal is said with no Retry.
 * A message and an answer read their own sentences for each state; the
 * states, their tones and Retry are this one component's.
 */
export const ExecutorSessionDelivery = ({ action, describe, describeRefusal, extra }: {
  action: TrackedSessionAction
  describe: (state: SessionDeliveryState) => string
  /** What Nessie's refusal, by its error code, means for the person and what they do next. */
  describeRefusal: (code: string) => string
  /** What follows the sentence for one state: the sent message, an Edit button. */
  extra?: (state: SessionDeliveryState) => ReactNode
}) => {
  const { t } = useTranslation('dev')
  const state = action.outcome?.state
  return <>
    {/* A refused message is still in its field, so the notice does not repeat it. */}
    {action.refused ? <Notice data-testid="dev-refusal" role="alert" tone="warning">
      {describeRefusal(action.refused)}
    </Notice> : null}
    {state ? <Notice data-testid="dev-delivery" role={state === 'failed' ? 'alert' : 'status'}
      tone={state === 'failed' ? 'danger' : state === 'outcome_unknown' || state === 'expired' ? 'warning' : 'neutral'}>
      {describe(state)}
      {extra?.(state)}
    </Notice> : null}
    {action.unconfirmed ? <Notice role="alert" tone="danger">
      {t('chat.error')}
      <button className="admin-button admin-button-secondary ml-2" type="button" onClick={() => action.retry()}>
        {t('chat.retry')}</button>
    </Notice> : null}
    {action.statusFailed ? <Notice role="alert" tone="danger">{t('chat.statusError')}
      <button className="admin-button admin-button-secondary ml-2" type="button" onClick={action.refetchStatus}>
        {t('chat.retry')}</button>
    </Notice> : null}
  </>
}
