import { useTranslation } from 'react-i18next'
import type { FinanceClientRef } from '@nessie/schemas'
import { useFinanceNativeHomeContext, useFinanceNativeSummary, nativeSummaryFailure, hasNativeAction } from '../../../../facades/finance-native-summary/reads'
import { financeNativePath } from '../../../../facades/finance-native-summary/routes'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Row, RowList } from '../../../shared/RowList'
import { Icon } from '../../../primitives/icons'
import { FinanceNativeSummaryView } from './FinanceNativeSummaryView'
import { useFinanceNativeIntegration } from './integration'

/** Same selected-team view at Finance home and an explicit client reference in Clients. */
export const FinanceNativeSummary = ({ reference, home = false }: { reference?: FinanceClientRef; home?: boolean }) => {
  const { t } = useTranslation('financeNativeSummary')
  const context = useFinanceNativeHomeContext()
  const ports = useFinanceNativeIntegration()
  const query = useFinanceNativeSummary(context, reference, ports.schedule)
  const open = useOpenRoute()
  const current = context.data && context.canUse() ? context.data : null
  const canSummarize = current && ['finance_invoice', 'finance_credit', 'finance_settlement'].every(resourceType =>
    current.admittedActions.some(item => item.resourceType === resourceType && item.action === 'view'))
  const state = context.isError ? nativeSummaryFailure(context.error) : !current ? 'loading'
    : !current.admittedActions.length ? 'denied' : !current.ledger ? 'noLedger' : !canSummarize ? 'denied' : query.isError ? nativeSummaryFailure(query.error)
      : !query.data ? 'loading' : null
  const destinations = current ? [
    ...(home && (hasNativeAction(current, { resourceType: 'finance_issuer', action: 'view' })
      || hasNativeAction(current, { resourceType: 'finance_issuer', action: 'admin' })) ? ['issuer' as const] : []),
    ...(hasNativeAction(current, { resourceType: 'finance_invoice', action: 'view' }) ? ['invoices' as const] : []),
    ...(hasNativeAction(current, { resourceType: 'finance_credit', action: 'view' }) ? ['credits' as const] : []),
    ...(hasNativeAction(current, { resourceType: 'finance_settlement', action: 'view' }) ? ['settlements' as const] : []),
  ] : []
  return <section className="grid min-w-0 gap-4 [overflow-wrap:anywhere]" data-finance-native-summary data-nessie-private>
    <p>{t(reference ? 'clientFilter' : 'teamFilter')}</p>
    {destinations.length ? <RowList label={t('records')}>
      {destinations.map(destination => <Row key={destination} wrapTitle title={t(destination)}
        onClick={() => { if (context.canUse()) void open(financeNativePath(destination,
          destination === 'issuer' ? undefined : reference)) }} trailing={<Icon name="chevronRight" size="sm" />} />)}
    </RowList> : null}
    {state ? <div className="grid justify-items-start gap-3">
      <p role="status">{t('state.' + state)}</p>
      {context.isError || query.isError ? <button type="button"
        className="admin-button admin-button-secondary admin-button-wrap min-h-11"
        onClick={() => { context.refetch(); query.refetch() }}>{t('retry')}</button> : null}
    </div> : query.data ? <FinanceNativeSummaryView summary={query.data} /> : null}
  </section>
}
