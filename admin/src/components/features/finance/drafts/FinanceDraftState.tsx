import { draftStateLabels } from '../../../../facades/finance-drafts/labels'
import { FinanceClientFailureStateSchema } from '@nessie/schemas'
import { FinanceClientState } from '../live/FinanceClientState'
import { useTranslation } from 'react-i18next'
export const FinanceDraftState = ({ state, retry }: { state: string; retry?: () => unknown }) => {
  const { t } = useTranslation('finance')
  const source = FinanceClientFailureStateSchema.safeParse(state.startsWith('client:') ? state.slice(7) : null)
  if (source.success) return <FinanceClientState state={source.data} retry={retry} />
  return <div className="grid min-w-0 gap-3 [overflow-wrap:anywhere]" role={state === 'pending' || state === 'saved' ? 'status' : 'alert'}>
    <p>{t(draftStateLabels[state as keyof typeof draftStateLabels] ?? 'drafts.states.unavailable')}</p>
    {retry ? <button className="admin-button admin-button-secondary admin-button-wrap justify-self-start min-h-11" type="button"
      onClick={() => { void retry() }}>{t('drafts.retry')}</button> : null}
  </div>
}
