import { useTranslation } from 'react-i18next'
import type { FinanceClientFailureState } from '@nessie/schemas'
import { useFinanceClientAdmission, useFinanceClientSettings } from '../../../../facades/finance-clients/hooks'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'

export const FinanceClientState = ({ state, retry, recovery = 'link', chooseAgain }: {
  state: FinanceClientFailureState | 'pending' | 'invalid_route'; retry?: () => unknown; recovery?: 'source' | 'link'
  chooseAgain?: () => void
}) => {
  const { t } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const open = useOpenRoute()
  const sourceChanged = state === 'binding_changed' && recovery === 'source'
  const canRetry = ['unavailable', 'denied', 'source_changed', 'invalid_cursor', 'schema_mismatch'].includes(state) || sourceChanged
  return <div className="grid min-w-0 justify-items-start gap-3 py-4 [overflow-wrap:anywhere]" role={state === 'pending' ? 'status' : 'alert'}>
    <p>{t(sourceChanged ? 'live.sourceChanged' : `live.states.${state}`)}</p>
    {canRetry && retry ? <button className="admin-button admin-button-secondary admin-button-wrap min-h-11" type="button"
      onClick={() => { void retry() }}>{common('retry')}</button> : null}
    {state === 'unconfigured' || state === 'unsupported' || state === 'schema_mismatch' || sourceChanged
      ? <CustomerRecordSettingsDoorway /> : null}
    {(!sourceChanged && state === 'binding_changed') || state === 'not_found' || state === 'invalid_route'
      ? <button className="admin-button admin-button-secondary admin-button-wrap min-h-11" type="button"
        onClick={chooseAgain ?? (() => { void open('/finance/live/clients') })}>{t('live.chooseAgain')}</button> : null}
  </div>
}
const CustomerRecordSettingsDoorway = () => {
  const { t } = useTranslation('finance')
  const admission = useFinanceClientAdmission()
  const settings = useFinanceClientSettings()
  const open = useOpenRoute()
  const allowed = settings.data?.teams.some(team => team.id === admission.teamId && team.canConfigure)
  return allowed && settings.canUse() ? <button type="button"
    className="admin-button admin-button-secondary admin-button-wrap min-h-11"
    onClick={() => { if (settings.canUse()) void open('/comms/crm-settings') }}>{t('live.openSettings')}</button> : null
}
