import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { faPlus } from '@fortawesome/free-solid-svg-icons'
import { PricingDialog } from '../../components/features/usage/PricingDialog'
import { Notice } from '../../components/primitives/Notice'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { DataTable, type DataTableColumn } from '../../components/shared/DataTable'
import { FormError } from '../../components/shared/FormActions'
import { OrganizationAdminGate } from '../../components/shared/OrganizationAdminGate'
import { PageBody, Section } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { Row, RowList } from '../../components/shared/RowList'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { formErrorMessage } from '../../facades/forms/form-errors'
import {
  useDeletePricingProfile,
  usePricingProfiles,
  useRepricePastUsage,
  useSyncModelServicePricing,
} from '../../facades/usage/hooks'
import type { PricingProfile } from '../../facades/usage/types'

const rate = (value: number | null): string => (value == null ? '—' : `$${value}`)

const describeRates = (
  profile: PricingProfile,
  translate: (key: string, options?: Record<string, string>) => string,
): string =>
  translate('pricing.rateSummary', {
    input: rate(profile.inputPerMillion),
    output: rate(profile.outputPerMillion),
    cache: rate(profile.cacheReadPerMillion ?? profile.cachedInputPerMillion),
  })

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

  const all = profiles.data ?? []
  const own = all.filter((profile) => profile.source !== 'provider_default')
  const published = all
    .filter((profile) => profile.source === 'provider_default')
    .sort((left, right) =>
      left.provider.localeCompare(right.provider) || left.modelPattern.localeCompare(right.modelPattern))

  const actions: PageHeaderAction[] = isOrganizationAdmin
    ? [
      { icon: faPlus, id: 'add-price', label: t('pricing.addPrice'), onSelect: () => openDialog(null), primary: true, priority: 100 },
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
          {/* Input and Output are dropped on a phone; their rates move here. */}
          <span className="mt-0.5 block text-xs text-[color:var(--tx3)] sm:hidden">
            {t('pricing.inputOutputRates', { input: rate(row.inputPerMillion), output: rate(row.outputPerMillion) })}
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
      render: (row) => rate(row.cacheReadPerMillion),
      secondary: true,
      width: '9rem',
    },
    {
      align: 'right',
      header: '',
      key: 'action',
      render: (row) => (
        <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => openDialog(row)} type="button">
          {t('pricing.setYourOwn')}
        </button>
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

          <QueryState errorLabel={t('pricing.loadFailed')} loadingLabel={t('pricing.loading')} query={profiles}>
            {() => (
              <>
                <Section
                  description={t('pricing.ownDescription')}
                  title={t('pricing.ownPrices')}
                >
                  {own.length === 0 ? (
                    <p className="text-sm text-[color:var(--tx3)]">
                      {t('pricing.noOwnPrices')}
                    </p>
                  ) : (
                    <RowList label={t('pricing.ownPrices')}>
                      {own.map((profile) => (
                        <Row
                          key={profile.profileId}
                          title={modelName(profile, t('pricing.everyModel'))}
                          trailing={(
                            <button
                              className="admin-button admin-button-secondary admin-button-compact"
                              disabled={remove.isPending}
                              onClick={() => setPendingDelete(profile)}
                              type="button"
                            >
                              {t('delete')}
                            </button>
                          )}
                        >
                          <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">{describeRates(profile, t)}</span>
                        </Row>
                      ))}
                    </RowList>
                  )}
                </Section>
                <Section
                  description={t('pricing.publishedDescription')}
                  title={t('pricing.publishedTitle')}
                >
                  <DataTable
                    columns={publishedColumns}
                    empty={t('pricing.noPublishedPrices')}
                    expandable={false}
                    label={t('pricing.publishedPrices')}
                    layout="fixed"
                    rowKey={(row) => row.profileId}
                    rows={published}
                  />
                </Section>
              </>
            )}
          </QueryState>
          {remove.isError
            ? <FormError>{formErrorMessage(remove.error, t('pricing.deleteFailed'))}</FormError>
            : null}
        </PageBody>

        <PricingDialog
          onClose={() => setDialog((current) => ({ ...current, open: false }))}
          open={dialog.open}
          replacing={dialog.replacing}
          serial={dialog.serial}
        />
        <ConfirmDialog
          body={pendingDelete
            ? t('pricing.deleteBody')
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
              onSuccess: () => sync.mutate(),
              onSettled: () => setPendingDelete(null),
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
