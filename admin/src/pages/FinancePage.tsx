import { z } from 'zod'
import { ConnectedFinanceNativeProvider } from '../components/features/finance/native-summary/ConnectedFinanceNativeProvider'
import { FinanceDraftInventory } from '../components/features/finance/drafts/FinanceDraftInventory'
import { FinanceDraftEditor } from '../components/features/finance/drafts/FinanceDraftEditor'
import { useFinanceDraftCapabilities } from '../facades/finance-drafts/reads'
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
import { FinanceNativeHome } from '../components/features/finance/native-summary/FinanceNativeHome'
import { FinanceNativeRoute } from '../components/features/finance/native-summary/FinanceNativeRoute'
import { FinanceNativeIssueDoorway } from '../components/features/finance/native-summary/FinanceNativeIssueDoorway'
import { Icon } from '../components/primitives/icons'
import { useOpenRoute } from '../navigation/useOpenRoute'

const FinancePageContent = () => {
  const params = useParams()
  const { pathname } = useLocation()
  const { t } = useTranslation('finance')
  const admission = useFinanceClientAdmission()
  const open = useOpenRoute()
  const drafts = useFinanceDraftCapabilities(pathname === '/finance/live/drafts')
  const live = pathname === '/finance/live' || pathname.startsWith('/finance/live/')
  // Reserve the live family before the authored renderer, including malformed segments.
  if (!live && params.screen) return <FinanceMockScreen key={params.screen} screenId={params.screen} />
  if (pathname === '/finance' || pathname === '/finance/live') return <FinanceNativeHome />
  if (/^\/finance\/live\/(?:issuer|(?:invoices|credits|settlements)(?:\/[^/]+)?)$/.test(pathname))
    return <FinanceNativeRoute />
  const draftInventory = pathname === '/finance/live/drafts'
  const draftDetail = pathname.startsWith('/finance/live/drafts/') && pathname.split('/').length === 5
  const inventoryHelp = drafts.data?.actions.create && drafts.data?.actions.edit
    ? 'drafts.inventoryHelp' : 'drafts.inventoryHelpReadOnly'
  if (draftInventory || draftDetail) return <FinanceHelpLayout screenId="drafts"
    help={<p>{t(draftInventory ? inventoryHelp : 'drafts.help')}</p>}>
    {draftInventory ? <FinanceDraftInventory key={admission.identity} />
      : z.string().uuid().safeParse(params.draftId).success ? <FinanceDraftEditor
        key={admission.identity + params.draftId} id={params.draftId!}
        renderIssueAction={record => <FinanceNativeIssueDoorway draftId={record.id} />} />
        : <><ScreenHeader title={t('drafts.editorTitle')} onBack={() => { void open('/finance/live/drafts') }} />
          <PageBody><FinanceClientState state="invalid_route" /></PageBody></>}
  </FinanceHelpLayout>
  const picker = pathname === '/finance/live/clients'
  const reference = financeRouteReference(params, admission.organizationId, admission.teamId)
  const exact = pathname.startsWith('/finance/live/clients/') && pathname.split('/').length === 9
  return <FinanceHelpLayout screenId="live-clients" help={<p>{t('live.help')}</p>}>
    <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-live={picker ? 'picker' : 'context'}>
      <ScreenHeader title={t(picker ? 'live.chooseClient' : 'live.clientFinance')}
        leading={<Icon name="credits" size="lg" />}
        onBack={() => { void open(picker ? '/finance' : '/finance/live/clients') }} />
      <PageBody className="[overflow-wrap:anywhere]">
        {!admission.enabled ? <p role="status">{t('live.unavailable')}</p> : picker ? <FinanceLiveClients key={admission.identity} />
          : exact && reference ? <ClientFinanceContext key={JSON.stringify([admission.identity, reference])}
            reference={reference} /> : <FinanceClientState state="invalid_route" />}
      </PageBody>
    </div>
  </FinanceHelpLayout>
}

export const FinancePage = () => <ConnectedFinanceNativeProvider><FinancePageContent /></ConnectedFinanceNativeProvider>
