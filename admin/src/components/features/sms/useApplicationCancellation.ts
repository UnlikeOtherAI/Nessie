import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { useSmsAction } from '../../../facades/sms/hooks'
import { smsErrorMessage } from '../../../facades/sms/error-message'
import type { SmsApplication } from '../../../facades/sms/contracts'

const underReview = ['pending', 'reviewing', 'provisional']
const running = ['pending', 'dispatching', 'uncertain']

/** An application can be cancelled while no number holds it and nothing is still running on it. */
export const smsApplicationCancellable = (application: SmsApplication) => application.status !== 'cancelled'
  && !application.numberId && !(application.operation && running.includes(application.operation.state))

const refusal = (error: unknown) => error instanceof ApiClientError
  ? error.code === 'APPLICATION_IN_USE' ? 'cancelApplicationInUse'
    : error.code === 'APPLICATION_OPERATION_PENDING' ? 'cancelApplicationPending' : null : null

export function useApplicationCancellation(application: SmsApplication, onClose: () => void) {
  const { t } = useTranslation('sms')
  const action = useSmsAction()
  const known = refusal(action.error)
  const error = !action.error ? undefined : known ? t(known) : smsErrorMessage(action.error)
  const dismiss = () => { if (!action.isPending) { action.reset(); onClose() } }
  const cancel = () => {
    if (!action.isPending && smsApplicationCancellable(application)) {
      action.mutate({ path: 'applications/' + application.id + '/cancel',
        body: { revision: application.revision } }, { onSuccess: onClose })
    }
  }
  const message = t(underReview.includes(application.status) ? 'cancelApplicationReviewing' : 'cancelApplicationConfirm')
  return { t, message, error, pending: action.isPending, dismiss, cancel }
}
