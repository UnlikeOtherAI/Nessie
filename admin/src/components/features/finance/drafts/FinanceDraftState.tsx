import { FinanceClientFailureStateSchema } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { draftStateLabels } from '../../../../facades/finance-drafts/labels'
import { FinanceReadState } from '../FinanceReadState'
import { FinanceClientState } from '../live/FinanceClientState'

export const FinanceDraftState = ({ state, retry }: { state: string; retry?: () => unknown }) => {
  const { t } = useTranslation('finance')
  const source = FinanceClientFailureStateSchema.safeParse(state.startsWith('client:') ? state.slice(7) : null)
  if (source.success) return <FinanceClientState state={source.data} retry={retry} />
  return <FinanceReadState
    className="grid min-w-0 gap-3 [overflow-wrap:anywhere]"
    message={t(draftStateLabels[state as keyof typeof draftStateLabels] ?? 'drafts.states.unavailable')}
    role={state === 'pending' || state === 'saved' ? 'status' : 'alert'}
    retry={retry} retryLabel={t('drafts.retry')} minHeight
  />
}
