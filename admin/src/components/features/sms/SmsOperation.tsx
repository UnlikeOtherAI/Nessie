import { useTranslation } from 'react-i18next'
import { useSmsAction } from '../../../facades/sms/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { SmsError } from './SmsPage'

export const SmsOperation = ({ operation }: { operation: { id: string; kind: string; state: string } }) => {
  const { t } = useTranslation('sms')
  const action = useSmsAction()
  const pending = ['pending', 'dispatching', 'uncertain', 'reserved'].includes(operation.state)
  const resumable = operation.kind === 'routing'
    || (operation.kind === 'submission' && ['pending', 'failed'].includes(operation.state))
  const message = operation.kind === 'routing' ? 'operationRoutingRecovery'
    : operation.kind === 'submission' && operation.state === 'pending' ? 'operationSubmissionReady'
      : operation.state === 'pending' ? 'operationReady' : pending ? 'operationPending' : 'operationFailed'
  if (!pending && operation.state !== 'failed') return null
  return <div className="grid gap-3">
    <p role="status">{t(message)}</p>
    <div className="flex flex-wrap gap-3"><button className="admin-button admin-button-secondary" type="button"
      disabled={action.isPending} onClick={() => action.mutate({ path: 'operations/' + operation.id + '/reconcile' })}>
      {t('checkStatus')}</button>
      {resumable && <button className="admin-button admin-button-primary" type="button"
        disabled={action.isPending} onClick={() => action.mutate({ path: 'operations/' + operation.id + '/resume' })}>
        {t(operation.kind === 'submission' ? 'continue' : 'continueSetup')}</button>}
    </div>
    <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
  </div>
}
