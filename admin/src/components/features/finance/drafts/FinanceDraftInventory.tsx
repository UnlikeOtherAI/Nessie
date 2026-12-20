import { invoicePanel } from '../native-summary/invoice-stage'
import { FinanceClientFilterHeader } from '../FinanceClientFilterHeader'
import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FinanceDraftInventoryQuerySchema } from '@nessie/schemas'
import { useFinanceDraftCapabilities, useFinanceDraftInventory, draftFailure } from '../../../../facades/finance-drafts/reads'
import { draftFilterPath } from '../../../../facades/finance-drafts/model'
import { useNewInvoice } from './useNewInvoice'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { useActiveFinanceEntity, withFinanceEntityParam } from '../../../../facades/finance-entities/active-entity'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { FinanceDataTable } from '../FinanceDataTable'
import { draftInventoryPresentation } from '../../../../facades/finance-drafts/inventory-presentation'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { Icon } from '../../../primitives/icons'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { FinanceDraftState } from './FinanceDraftState'
import { FinanceDraftClientFilter } from './FinanceDraftClientFilter'

export const FinanceDraftInventory = ({ views, invoiceList = false }: { views?: ReactNode; invoiceList?: boolean }) => {
  const { t, i18n } = useTranslation('finance')
  const [params, setParams] = useSearchParams()
  const capabilities = useFinanceDraftCapabilities()
  const admission = useFinancePageAdmission()
  const { activeEntityId, entitySelectionInvalid } = useActiveFinanceEntity()
  const open = useOpenRoute()
  const trail = (params.get('trail') ?? '').split(',').filter(Boolean)
  const parsed = FinanceDraftInventoryQuerySchema.safeParse(Object.fromEntries([...params].filter(([key]) => key !== 'trail' && key !== 'entityId' && !(invoiceList && key === 'tab'))))
  const validTrail = trail.every(cursor => /^[0-9a-f-]{36}$/i.test(cursor))
    && (!trail.length || (parsed.success && parsed.data.afterId === trail.at(-1)))
  const query = useFinanceDraftInventory(parsed.success ? parsed.data : { limit: 25 },
    parsed.success && validTrail && Boolean(capabilities.data))
  const filtered = parsed.success && Boolean(parsed.data.authorityBindingId)
  const reference = parsed.success && parsed.data.authorityBindingId
    && parsed.data.nativeObjectId && parsed.data.nativeRecordId
    && admission.organizationId && admission.teamId ? { provider: 'deepcrm' as const,
      organizationId: admission.organizationId, teamId: admission.teamId,
      authorityBindingId: parsed.data.authorityBindingId,
      nativeObjectId: parsed.data.nativeObjectId, nativeRecordId: parsed.data.nativeRecordId } : null
  const newInvoice = useNewInvoice(capabilities, reference)
  const state = !admission.enabled ? 'denied' : !parsed.success || !validTrail || entitySelectionInvalid ? 'invalidRoute'
    : capabilities.isError ? draftFailure(capabilities.error) : !capabilities.data ? 'pending'
      : query.isError ? draftFailure(query.error) : !query.data ? 'pending' : null
  const page = query.data
  const model = draftInventoryPresentation({
    page, state, filter: filtered, invalid: !parsed.success || !validTrail, active: capabilities.canUse(),
    canCreate: Boolean(capabilities.data?.actions.create), pageIndex: trail.length,
    hasPrevious: Boolean(parsed.success && parsed.data.afterId),
  }, i18n.language, t)
  const inventory = model.inventory
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-drafts>
    <FinanceClientFilterHeader available={admission.enabled} applied={filtered || !parsed.success || !validTrail}
      context={reference && <FinanceDraftClientFilter reference={reference} />}
      onChoose={client => { void open(withFinanceEntityParam(draftFilterPath(client), activeEntityId, entitySelectionInvalid), { replace: true }) }}
      onClear={() => { void open(withFinanceEntityParam(invoiceList ? '/finance/live/invoices?tab=drafts' : '/finance/live/drafts', activeEntityId, entitySelectionInvalid), { replace: true }) }}
      title={invoiceList ? t('menu.invoices') : model.title} leading={<Icon name="fileText" size="lg" />} wrapTitle
      onBack={() => { void open(withFinanceEntityParam(model.back.path, activeEntityId, entitySelectionInvalid)) }} actions={model.create && newInvoice.action
        ? [{ ...newInvoice.action, label: invoiceList ? newInvoice.action.label : model.create.label }] : []} />
    <PageBody className="[overflow-wrap:anywhere]">
      {views}
      <div className="grid min-w-0 gap-4" {...(views ? invoicePanel('drafts') : {})}>
        <p>{model.intro}</p>
        {newInvoice.storageFailed ? <FinanceDraftState state="storage" /> : null}
        {model.state ? <FinanceDraftState state={model.state} retry={model.retry ? capabilities.refetch : undefined} />
          : inventory ? <div data-nessie-private><FinanceDataTable model={inventory.table} onOpen={id => {
            const row = inventory.rows.find(row => row.id === id)
            if (row && query.canUse() && capabilities.canUse()) void open(withFinanceEntityParam(row.open.path, activeEntityId, entitySelectionInvalid))
          }} /></div> : null}
      </div>
    </PageBody>
    {inventory && page ? <PageFooter><PaginationFooter {...inventory.pagination}
      label="" showPageSize={false} onPageSizeChange={() => undefined} onPageChange={next => {
        if (!query.canUse()) return
        setParams(current => { const result = new URLSearchParams(current)
          const nextTrail = next < trail.length ? trail.slice(0, -1)
            : page.nextAfterId ? [...trail, page.nextAfterId] : trail
          if (nextTrail.length) { result.set('afterId', nextTrail.at(-1)!); result.set('trail', nextTrail.join(',')) }
          else { result.delete('afterId'); result.delete('trail') }
          return result
        })
      }} /></PageFooter> : null}
  </div>
}
