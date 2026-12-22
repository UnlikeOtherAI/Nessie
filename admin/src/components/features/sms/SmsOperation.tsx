import { useSmsOperation } from './useSmsOperation'
import { smsErrorMessage } from '../../../facades/sms/error-message'
import { SmsError } from './SmsPage'
import { NumberPayments } from './NumberPayments'

export const SmsOperation = ({ operation }: { operation: { id: string; kind: string; state: string } }) => {
  const state = useSmsOperation({ operation })
  if (!state) return null
  if (state.payment) return <NumberPayments operationIds={[operation.id]} />
  const { t, action, message, resumable } = state
  return <div className="grid gap-3">
    <p role="status">{t(message)}</p>
    <div className="flex flex-wrap gap-3"><button className="admin-button admin-button-secondary" type="button"
      disabled={action.isPending} onClick={() => action.mutate({ path: 'operations/' + operation.id + '/reconcile' })}>
      {t('checkStatus')}</button>
      {resumable && <button className="admin-button admin-button-primary" type="button"
        disabled={action.isPending} onClick={() => action.mutate({ path: 'operations/' + operation.id + '/resume' })}>
        {t(operation.kind === 'submission' ? 'continue' : 'continueSetup')}</button>}
    </div>
    <SmsError error={smsErrorMessage(action.error)} />
  </div>
}
