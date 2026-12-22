import { useTranslation } from 'react-i18next'
import { useSmsAction } from '../../../facades/sms/hooks'
export const useSmsOperation = ({ operation }: { operation: { id: string; kind: string; state: string } }) => {
  const { t } = useTranslation('sms')
  const action = useSmsAction()
  if (operation.kind === 'acquire' && ['awaiting_payment', 'payment_cancellation_pending', 'cancelled'].includes(operation.state)) {
    return { payment: true, t, action } as const
  }
  const pending = ['pending', 'dispatching', 'uncertain', 'reserved',
    'acquisition_billing_pending', 'released_billing_pending'].includes(operation.state)
  const resumable = operation.kind === 'routing'
    || (operation.kind === 'submission' && ['pending', 'failed'].includes(operation.state))
  const message = operation.state === 'released_billing_pending' ? 'payment.states.ending'
    : operation.state === 'acquisition_billing_pending' ? 'payment.states.refund_required'
    : operation.kind === 'routing' ? 'operationRoutingRecovery'
    : operation.kind === 'submission' && operation.state === 'pending' ? 'operationSubmissionReady'
      : operation.state === 'pending' ? 'operationReady' : pending ? 'operationPending' : 'operationFailed'
  if (!pending && operation.state !== 'failed') return null
  return { payment: false, t, action, message, resumable } as const
}
