import { useTranslation } from 'react-i18next'
import type { FinanceClientFailureState } from '@nessie/schemas'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'

export const FinanceClientState = ({ state, retry }: {
  state: FinanceClientFailureState | 'pending' | 'invalid_route'; retry?: () => unknown
}) => {
  const { t } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const open = useOpenRoute()
  const canRetry = ['unavailable', 'denied', 'source_changed', 'invalid_cursor', 'schema_mismatch'].includes(state)
  return <div className="grid justify-items-start gap-3 py-4" role={state === 'pending' ? 'status' : 'alert'}>
    <p>{t(`live.states.${state}`)}</p>
    {canRetry && retry ? <button className="admin-button admin-button-secondary" type="button"
      onClick={() => { void retry() }}>{common('retry')}</button> : null}
    {state === 'unconfigured' || state === 'unsupported' || state === 'schema_mismatch'
      ? <button className="admin-button admin-button-secondary" type="button"
        onClick={() => { void open('/comms/crm-settings') }}>{t('live.openSettings')}</button> : null}
    {state === 'binding_changed' || state === 'not_found' || state === 'invalid_route'
      ? <button className="admin-button admin-button-secondary" type="button"
        onClick={() => { void open('/finance/live/clients') }}>{t('live.chooseClient')}</button> : null}
  </div>
}
