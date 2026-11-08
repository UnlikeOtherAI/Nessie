import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FinanceDraftInventoryQuerySchema } from '@nessie/schemas'
import { useFinanceDraftCapabilities, useFinanceDraftInventory, draftFailure } from '../../../../facades/finance-drafts/reads'
import { emptyBuffer, draftPath } from '../../../../facades/finance-drafts/model'
import { financeDraftStorageKey } from '../../../../facades/finance-drafts/useDraftEditor'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { writeStored } from '../../../../lib/draft-storage'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { DataTable } from '../../../shared/DataTable'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { Icon } from '../../../primitives/icons'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { FinanceDraftState } from './FinanceDraftState'
import { FinanceDraftClientFilter } from './FinanceDraftClientFilter'

export const FinanceDraftInventory = () => {
  const { t, i18n } = useTranslation('finance')
  const [params, setParams] = useSearchParams()
  const [storageFailed, setStorageFailed] = useState(false)
  const capabilities = useFinanceDraftCapabilities()
  const admission = useFinancePageAdmission()
  const open = useOpenRoute()
  const trail = (params.get('trail') ?? '').split(',').filter(Boolean)
  const parsed = FinanceDraftInventoryQuerySchema.safeParse(Object.fromEntries([...params].filter(([key]) => key !== 'trail')))
  const validTrail = trail.every(cursor => /^[0-9a-f-]{36}$/i.test(cursor))
    && (!trail.length || (parsed.success && parsed.data.afterId === trail.at(-1)))
  const query = useFinanceDraftInventory(parsed.success ? parsed.data : { limit: 25 },
    parsed.success && validTrail && Boolean(capabilities.data))
  const newDraft = () => {
    if (!capabilities.canUse() || !capabilities.data?.actions.create) return
    const id = crypto.randomUUID(); const key = financeDraftStorageKey(id)
    const initial = emptyBuffer(id, true)
    if (parsed.success && parsed.data.authorityBindingId && parsed.data.nativeObjectId && parsed.data.nativeRecordId
      && admission.organizationId && admission.teamId) initial.clientIntent = { provider: 'deepcrm',
        organizationId: admission.organizationId, teamId: admission.teamId,
        authorityBindingId: parsed.data.authorityBindingId, nativeObjectId: parsed.data.nativeObjectId,
        nativeRecordId: parsed.data.nativeRecordId }
    if (!key || !writeStored(key, initial)) { setStorageFailed(true); return }
    void open(draftPath(id))
  }
  const filtered = parsed.success && Boolean(parsed.data.authorityBindingId)
  const reference = parsed.success && parsed.data.authorityBindingId
    && parsed.data.nativeObjectId && parsed.data.nativeRecordId
    && admission.organizationId && admission.teamId ? { provider: 'deepcrm' as const,
      organizationId: admission.organizationId, teamId: admission.teamId,
      authorityBindingId: parsed.data.authorityBindingId,
      nativeObjectId: parsed.data.nativeObjectId, nativeRecordId: parsed.data.nativeRecordId } : null
  const state = !admission.enabled ? 'denied' : !parsed.success || !validTrail ? 'invalidRoute'
    : capabilities.isError ? draftFailure(capabilities.error) : !capabilities.data ? 'pending'
      : query.isError ? draftFailure(query.error) : !query.data ? 'pending' : null
  const page = query.data
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-drafts>
    <ScreenHeader title={t('drafts.title')} leading={<Icon name="fileText" size="lg" />} wrapTitle
      onBack={() => { void open('/finance') }} actions={parsed.success && validTrail && capabilities.data?.actions.create && capabilities.canUse()
        ? [{ id: 'new-finance-draft', label: t('drafts.new'), priority: 100, primary: true, onSelect: newDraft }] : []} />
    <PageBody className="[overflow-wrap:anywhere]">
      <p>{t('drafts.inventoryIntro')}</p>
      {reference ? <FinanceDraftClientFilter reference={reference} /> : null}
      {filtered || !parsed.success || !validTrail ? <div className="flex min-w-0 flex-wrap gap-3">
        <button className="admin-button admin-button-secondary admin-button-wrap min-h-11" type="button"
          onClick={() => { void open('/finance/live/drafts', { replace: true }) }}>{t('drafts.all')}</button>
        <button className="admin-button admin-button-secondary admin-button-wrap min-h-11" type="button"
          onClick={() => { void open('/finance/live/clients') }}>{t('live.chooseAgain')}</button>
      </div> : null}
      {storageFailed ? <FinanceDraftState state="storage" /> : null}
      {state ? <FinanceDraftState state={state} retry={state === 'invalidRoute' ? undefined : capabilities.refetch} />
        : <div data-nessie-private><DataTable expandable={false} label={t('drafts.title')} stackBelowSm layout="fixed"
          rows={page?.drafts ?? []} rowKey={row => row.id}
          empty={t(filtered ? 'drafts.emptyFiltered' : capabilities.data?.actions.create ? 'drafts.empty' : 'drafts.emptyReadOnly')}
          onRowClick={row => { if (query.canUse() && capabilities.canUse()) void open(draftPath(row.id)) }}
          rowActionLabel={() => t('drafts.resume')} columns={[
            { key: 'document', header: t('drafts.billTo'), render: row => <span className="break-words">
              {row.billTo.commercial.legalName?.value ?? t('drafts.unnamed')}</span> },
            { key: 'status', header: t('drafts.status'), render: () => t('drafts.intent') },
            { key: 'saved', header: t('drafts.savedAt'), render: row =>
              new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(row.savedAt)) },
          ]} /></div>}
    </PageBody>
    {!state && page ? <PageFooter><PaginationFooter canNext={Boolean(page.nextAfterId)}
      canPrevious={Boolean(parsed.success && parsed.data.afterId)} label="" positionLabel={t('live.pageLabel', { page: trail.length + 1 })}
      page={trail.length} pageCount={trail.length + (page.nextAfterId ? 2 : 1)}
      pageSize={25} showPageSize={false} onPageSizeChange={() => undefined} onPageChange={next => {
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
