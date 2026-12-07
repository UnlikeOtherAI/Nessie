import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useFinanceDraftCapabilities } from '../../../../facades/finance-drafts/reads'
import { useNewInvoice } from '../../../../facades/finance-drafts/useNewInvoice'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { hasNativeAction, useFinanceNativeHomeContext } from '../../../../facades/finance-native-summary/reads'
import { financeNativeRouteFilter } from '../../../../facades/finance-native-summary/routes'
import { useTabParam } from '../../../../navigation/useTabParam'
import { TabBar } from '../../../primitives/TabBar'
import { FinanceDraftInventory } from '../drafts/FinanceDraftInventory'
import { FinanceDraftState } from '../drafts/FinanceDraftState'
import { FinanceNativeRoute } from './FinanceNativeRoute'
import { invoiceTabs } from './invoice-stage'

export function FinanceInvoiceInventory() {
  const { t } = useTranslation('financeNativeSummary')
  const { search } = useLocation()
  const params = new URLSearchParams(search)
  const admission = useFinancePageAdmission()
  const filter = financeNativeRouteFilter(search, admission.organizationId, admission.teamId)
  const drafts = useFinanceDraftCapabilities()
  const context = useFinanceNativeHomeContext()
  const canView = Boolean(context.data && context.canUse()
    && hasNativeAction(context.data, { resourceType: 'finance_invoice', action: 'view' }))
  const canDraft = Boolean(drafts.data && drafts.canUse())
  const newInvoice = useNewInvoice(drafts, filter.state === 'client' ? filter.client : undefined)
  const [tab, select] = useTabParam('tab', invoiceTabs, 'issued', {
    clears: ['afterId', 'limit', 'cursor', 'trail', 'page'],
  })
  // A pinned history or an explicit client filter must never open a broader inventory.
  const teamInventory = [...params.keys()].every(key => ['tab', 'afterId', 'limit', 'cursor', 'trail', 'page'].includes(key))
  const visible = invoiceTabs.filter(value => value === 'drafts' ? canDraft : canView)
  const active = teamInventory ? tab : 'issued'
  const views = teamInventory && visible.includes(active) && visible.length > 1 ?
    <TabBar role="tablist" touchTarget idPrefix="invoice-stage" ariaLabel={t('invoices')} value={active}
      items={visible.map(value => ({ value, label: t('stages.' + value) }))} onChange={select} /> : undefined
  if (active === 'drafts') return <FinanceDraftInventory views={views} invoiceList />
  const historical = ['throughSequence', 'knownThrough', 'effectiveThrough'].some(key => params.has(key))
  return <FinanceNativeRoute inventoryContext={context} inventoryViews={views} preparedList={active === 'prepared'}
    createAction={!historical && filter.state !== 'invalid' ? newInvoice.action ?? undefined : undefined}
    storageError={newInvoice.storageFailed ? <FinanceDraftState state="storage" /> : null} />
}
