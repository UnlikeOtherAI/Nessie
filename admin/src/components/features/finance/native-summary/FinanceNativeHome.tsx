import { financeSettingsRoot } from '../../../../navigation/finance-settings-paths'
import { cashAreas, cashPagePath, cashAreaLabel } from '../../../../facades/finance-cash/presentation'
import { useCashPage } from '../../../../facades/finance-cash/api'
import { useTranslation } from 'react-i18next'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { useFinanceDraftCapabilities } from '../../../../facades/finance-drafts/reads'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody } from '../../../shared/PageBody'
import { Row, RowList } from '../../../shared/RowList'
import { Icon } from '../../../primitives/icons'
import { FinanceNativeSummary } from './FinanceNativeSummary'
import { CashOverview } from '../cash/CashReportsWorkspace'
import { generalLedgerPath } from '../../../../facades/finance-general-ledger'

const everydayCashAreas = ['receipts', 'accounts', 'transactions', 'suppliers'] as const

export const FinanceNativeHome = () => {
  const { t } = useTranslation('financeNativeSummary')
  const { t: finance } = useTranslation('finance')
  const cash = useCashPage('preferences')
  const admission = useFinancePageAdmission()
  const drafts = useFinanceDraftCapabilities()
  const open = useOpenRoute()
  const canOpenCash = cash.data && cash.canUse()
  const cashRow = (area: (typeof cashAreas)[number]) =>
    <Row key={area} title={cashAreaLabel(area, finance)} wrapTitle
      onClick={() => { if (cash.canUse()) void open(cashPagePath(area)) }}
      trailing={<Icon name="chevronRight" size="sm" />} />
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-live="home">
    <ScreenHeader title={t('title')} leading={<Icon name="credits" size="lg" />} />
    <PageBody>
      {admission.enabled ? <>
        <div className="contents" data-nessie-finance-navigation>
          {canOpenCash ? <RowList>{everydayCashAreas.map(cashRow)}</RowList> : null}
        </div>
        <FinanceNativeSummary key={'native:' + admission.identity} />
        <CashOverview key={'cash:' + admission.identity} />
      </> : <p role="status">{t('state.denied')}</p>}
      <div className="contents" data-nessie-finance-navigation>
        <RowList label={t('more')}>
          {admission.enabled && <>
            {canOpenCash ? <Row title={finance('ledger.title')} wrapTitle
              onClick={() => { if (cash.canUse()) void open(generalLedgerPath) }}
              trailing={<Icon name="chevronRight" size="sm" />} /> : null}
            {canOpenCash ? cashAreas.filter(area => area !== 'reports' &&
              !everydayCashAreas.some(everyday => everyday === area)).map(cashRow) : null}
            {drafts.data && drafts.canUse() ? <Row title={t('drafts')} wrapTitle
              onClick={() => { if (drafts.canUse()) void open('/finance/live/drafts') }}
              trailing={<Icon name="chevronRight" size="sm" />} /> : null}
            <Row title={t('clients')} wrapTitle onClick={() => { void open('/finance/live/clients') }}
              trailing={<Icon name="chevronRight" size="sm" />} />
            <Row title={finance('bankSettings.settings')} wrapTitle onClick={() => { if (admission.enabled) void open(financeSettingsRoot) }}
              trailing={<Icon name="chevronRight" size="sm" />} />
          </>}
          <Row title={t('demo')} wrapTitle onClick={() => { void open('/finance/overview') }}
            trailing={<Icon name="chevronRight" size="sm" />} />
        </RowList>
      </div>
    </PageBody>
  </div>
}
