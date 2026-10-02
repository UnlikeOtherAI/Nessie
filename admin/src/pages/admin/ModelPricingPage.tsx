import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { PricingDialog } from '../../components/features/usage/PricingDialog'
import { Notice } from '../../components/primitives/Notice'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { DataTable, type DataTableColumn } from '../../components/shared/DataTable'
import { FormError } from '../../components/shared/FormActions'
import { OrganizationAdminGate } from '../../components/shared/OrganizationAdminGate'
import { PageBody, PageFooter } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { useDeletePricingProfile, usePricingProfiles, useRepricePastUsage, useSyncModelServicePricing } from '../../facades/usage/hooks'
import type { PricingProfile } from '../../facades/usage/types'

const rate = (value: number | null): string => (value == null ? '—' : `$${value}`)

const modelName = (profile: PricingProfile, everyModel: string) => (
  <span className="break-words font-mono text-xs">
    {profile.provider} · {profile.modelPattern === '*' ? everyModel : profile.modelPattern}
  </span>
)

type DialogState = { open: boolean; replacing: PricingProfile | null; serial: number }

/**
 * Advanced › Model pricing (`/admin/advanced/pricing`): the prices every local
 * estimate is made at. The model service's published prices are the default,
 * so an estimate is never $0.00 for want of a typed rate; an owner's own price
 * wins over the published one for the models it names. Owner-only.
 */
export const ModelPricingPage = () => {
  const { t } = useTranslation('opsBudget')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const profiles = usePricingProfiles(isOrganizationAdmin)
  const sync = useSyncModelServicePricing()
  const reprice = useRepricePastUsage()
  const remove = useDeletePricingProfile()
  const [pendingDelete, setPendingDelete] = useState<PricingProfile | null>(null)
  const [dialog, setDialog] = useState<DialogState>({ open: false, replacing: null, serial: 0 })
  const openDialog = (replacing: PricingProfile | null) =>
    setDialog((current) => ({ open: true, replacing, serial: current.serial + 1 }))

  const actions: PageHeaderAction[] = isOrganizationAdmin
    ? [
      { icon: 'plus', id: 'add-price', label: t('pricing.addPrice'), onSelect: () => openDialog(null), primary: true, priority: 100 },
      {
        disabled: sync.isPending,
        id: 'update-published',
        label: sync.isPending ? t('pricing.updating') : t('pricing.updatePublished'),
        onSelect: () => sync.mutate(),
        priority: 80,
      },
      {
        disabled: reprice.isPending,
        id: 'reprice',
        label: reprice.isPending ? t('pricing.repricing') : t('pricing.reprice'),
        onSelect: () => reprice.mutate(),
        priority: 60,
        title: t('pricing.repriceTitle'),
      },
    ]
    : []

  const publishedColumns: DataTableColumn<PricingProfile>[] = [
    {
      header: t('pricing.model'),
      key: 'model',
      render: (row) => (
        <>
          {modelName(row, t('pricing.everyModel'))}
          <span className="mt-1 block text-xs text-[color:var(--tx3)]">
            {t(row.source === 'provider_default' ? 'pricing.publishedTitle' : 'pricing.ownPrices')}
          </span>
          {row.cachedOutputPerMillion != null && <span className="block text-xs text-[color:var(--tx3)]">
            {t('pricing.cachedOutputRate')}: {rate(row.cachedOutputPerMillion)}
          </span>}
          {row.cacheWritePerMillion != null && <span className="block text-xs text-[color:var(--tx3)]">
            {t('pricing.cacheWriteRate')}: {rate(row.cacheWritePerMillion)}
          </span>}
          {/* Input and Output are dropped on a phone; their rates move here. */}
          <span className="mt-0.5 block text-xs text-[color:var(--tx3)] sm:hidden">
            {t('pricing.rateSummary', { input: rate(row.inputPerMillion), output: rate(row.outputPerMillion), cache: rate(row.cacheReadPerMillion ?? row.cachedInputPerMillion) })}
          </span>
        </>
      ),
    },
    { align: 'right', header: t('pricing.inputRate'), key: 'input', render: (row) => rate(row.inputPerMillion), secondary: true, width: '7rem' },
    { align: 'right', header: t('pricing.outputRate'), key: 'output', render: (row) => rate(row.outputPerMillion), secondary: true, width: '7rem' },
    {
      align: 'right',
      header: t('pricing.cacheReadRate'),
      key: 'cached',
      render: (row) => rate(row.cacheReadPerMillion ?? row.cachedInputPerMillion),
      secondary: true,
      width: '9rem',
    },
    {
      align: 'right',
      header: '',
      key: 'action',
      render: (row) => row.source === 'provider_default' ? (
        <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => openDialog(row)} type="button">
          {t('pricing.setYourOwn')}
        </button>
      ) : (
        <button className="admin-button admin-button-secondary admin-button-compact" disabled={remove.isPending}
          onClick={() => { remove.reset(); setPendingDelete(row) }} type="button">{t('delete')}</button>
      ),
      width: '10rem',
    },
  ]

  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader actions={actions} eyebrow={t('pricing.advanced')} title={t('pricing.title')} />
      <OrganizationAdminGate>
        <PageBody>
          {sync.isSuccess ? (
            <Notice role="status" tone="info">
              {t('pricing.syncSuccess', { count: sync.data.publishedModels, added: sync.data.added, updated: sync.data.updated, ownerPriced: sync.data.ownerPriced, events: sync.data.repricedEvents })}
            </Notice>
          ) : null}
          {reprice.isSuccess ? (
            <Notice role="status" tone="info">
              {t('pricing.repriceSuccess', { events: reprice.data.updatedEvents })}
              {reprice.data.unpricedPairs > 0
                ? ` ${t('pricing.unpriced', { count: reprice.data.unpricedPairs })}`
                : ''}
            </Notice>
          ) : null}
          <FormError>
            {sync.isError
              ? formErrorMessage(sync.error, t('pricing.syncFailed'))
              : reprice.isError
                ? formErrorMessage(reprice.error, t('pricing.repriceFailed'))
                : null}
          </FormError>

          <QueryState errorLabel={t('pricing.loadFailed')} loadingLabel={t('pricing.loading')} query={profiles.query}>
            {() => <DataTable columns={publishedColumns} empty={t('pricing.noPrices')}
              expandable={false} label={t('pricing.title')} layout="fixed"
              rowKey={(row) => row.profileId} rows={profiles.items} />}
          </QueryState>
          {remove.isError
            ? <FormError>{formErrorMessage(remove.error, t('pricing.deleteFailed'))}</FormError>
            : null}
        </PageBody>
        <PageFooter><PaginationFooter {...profiles} /></PageFooter>

        <PricingDialog
          onClose={() => setDialog((current) => ({ ...current, open: false }))}
          open={dialog.open}
          replacing={dialog.replacing}
          serial={dialog.serial}
        />
        <ConfirmDialog
          body={pendingDelete
            ? <>{t('pricing.deleteBody')}<FormError>{remove.isError
              ? formErrorMessage(remove.error, t('pricing.deleteFailed')) : null}</FormError></>
            : undefined}
          confirmLabel={t('pricing.delete')}
          destructive
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => {
            if (!pendingDelete) return
            remove.mutate(pendingDelete.profileId, {
              // Saving the owner's exact price replaced the published one for
              // that model; reading the published prices again now brings it
              // back, rather than whenever unpriced usage next asks for it.
              onSuccess: () => { setPendingDelete(null); sync.mutate() },
            })
          }}
          open={pendingDelete !== null}
          pending={remove.isPending}
          title={t('pricing.deleteTitle')}
        />
      </OrganizationAdminGate>
    </section>
  )
}
