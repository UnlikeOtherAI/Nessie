import { useLocation, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FinanceMockScreen } from '../components/features/finance/FinanceMockScreen'
import { FinanceHelpLayout } from '../components/features/finance/FinanceHelpLayout'
import { FinanceLiveClients } from '../components/features/finance/live/FinanceLiveClients'
import { ClientFinanceContext } from '../components/features/finance/live/ClientFinanceContext'
import { FinanceClientState } from '../components/features/finance/live/FinanceClientState'
import { useFinanceClientAdmission } from '../facades/finance-clients/hooks'
import { financeRouteReference } from '../facades/finance-clients/model'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { PageBody } from '../components/shared/PageBody'
import { Row, RowList } from '../components/shared/RowList'
import { Icon } from '../components/primitives/icons'
import { useOpenRoute } from '../navigation/useOpenRoute'

export const FinancePage = () => {
  const params = useParams()
  const { pathname } = useLocation()
  const { t } = useTranslation('finance')
  const admission = useFinanceClientAdmission()
  const open = useOpenRoute()
  const live = pathname === '/finance/live' || pathname.startsWith('/finance/live/')
  // Reserve the live family before the authored renderer, including malformed segments.
  if (!live && params.screen) return <FinanceMockScreen key={params.screen} screenId={params.screen} />
  const home = pathname === '/finance'
  const picker = pathname === '/finance/live/clients'
  const reference = financeRouteReference(params, admission.organizationId, admission.teamId)
  const exact = pathname.startsWith('/finance/live/clients/') && pathname.split('/').length === 9
  return <FinanceHelpLayout screenId="live-clients" help={<p>{t('live.help')}</p>}>
    <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-live={home ? 'home' : picker ? 'picker' : 'context'}>
      <ScreenHeader title={t(home ? 'title' : picker ? 'live.chooseClient' : 'live.clientFinance')}
        leading={<Icon name="credits" size="lg" />} wrapTitle
        onBack={home ? undefined : () => { void open(picker ? '/finance' : '/finance/live/clients') }} />
      <PageBody>
        {!admission.enabled ? <p role="status">{t('live.unavailable')}</p> : home ? <div className="grid gap-4">
          <p>{t('live.intro')}</p>
          <RowList label={t('title')}>
            <Row title={t('live.chooseClient')} wrapTitle onClick={() => { void open('/finance/live/clients') }}
              trailing={<Icon name="chevronRight" size="sm" />} />
            <Row title={t('live.viewDemo')} wrapTitle onClick={() => { void open('/finance/overview') }}
              trailing={<Icon name="chevronRight" size="sm" />} />
          </RowList>
        </div> : picker ? <FinanceLiveClients key={admission.identity} />
          : exact && reference ? <ClientFinanceContext key={JSON.stringify([admission.identity, reference])}
            reference={reference} /> : <FinanceClientState state="invalid_route" />}
      </PageBody>
    </div>
  </FinanceHelpLayout>
}
