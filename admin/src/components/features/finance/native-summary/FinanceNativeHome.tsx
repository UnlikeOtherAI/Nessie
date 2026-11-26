import { cashPagePath, cashAreaLabel } from '../../../../facades/finance-cash/presentation'
import { useCashPage } from '../../../../facades/finance-cash/api'
import { useTranslation } from 'react-i18next'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { useFinanceDraftCapabilities } from '../../../../facades/finance-drafts/reads'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { FinanceHelpLayout } from '../FinanceHelpLayout'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody } from '../../../shared/PageBody'
import { Row, RowList } from '../../../shared/RowList'
import { Icon } from '../../../primitives/icons'
import { FinanceNativeSummary } from './FinanceNativeSummary'

export const FinanceNativeHome = () => {
  const { t } = useTranslation('financeNativeSummary')
  const { t: finance } = useTranslation('finance')
  const cash = useCashPage('preferences')
  const admission = useFinancePageAdmission()
  const drafts = useFinanceDraftCapabilities()
  const open = useOpenRoute()
  return <FinanceHelpLayout screenId="native-home" help={<p>{t('help')}</p>}>
    <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-live="home">
      <ScreenHeader title={t('title')} leading={<Icon name="credits" size="lg" />} />
      <PageBody>
        {admission.enabled ? <>
          <FinanceNativeSummary key={admission.identity} home />
          <RowList label={t('more')}>
            {cash.data && cash.canUse() ? <Row title={cashAreaLabel('accounts', finance)} wrapTitle
              onClick={() => { if (cash.canUse()) void open(cashPagePath('accounts')) }}
              trailing={<Icon name="chevronRight" size="sm" />} /> : null}
            {cash.data && cash.canUse() ? <Row title={cashAreaLabel('reconciliation', finance)} wrapTitle
              onClick={() => { if (cash.canUse()) void open(cashPagePath('reconciliation')) }}
              trailing={<Icon name="chevronRight" size="sm" />} /> : null}
            {cash.data && cash.canUse() ? <Row title={cashAreaLabel('suppliers', finance)} wrapTitle
              onClick={() => { if (cash.canUse()) void open(cashPagePath('suppliers')) }}
              trailing={<Icon name="chevronRight" size="sm" />} /> : null}
            {drafts.data && drafts.canUse() ? <Row title={t('drafts')} wrapTitle
              onClick={() => { if (drafts.canUse()) void open('/finance/live/drafts') }}
              trailing={<Icon name="chevronRight" size="sm" />} /> : null}
            <Row title={t('clients')} wrapTitle onClick={() => { void open('/finance/live/clients') }}
              trailing={<Icon name="chevronRight" size="sm" />} />
            <Row title={t('demo')} wrapTitle onClick={() => { void open('/finance/overview') }}
              trailing={<Icon name="chevronRight" size="sm" />} />
          </RowList>
        </> : <p role="status">{t('state.denied')}</p>}
      </PageBody>
    </div>
  </FinanceHelpLayout>
}
