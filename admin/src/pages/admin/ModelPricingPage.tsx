import { useState } from 'react'
import { faPlus } from '@fortawesome/free-solid-svg-icons'
import { PricingDialog } from '../../components/features/usage/PricingDialog'
import { Notice } from '../../components/primitives/Notice'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { DataTable, type DataTableColumn } from '../../components/shared/DataTable'
import { FormError } from '../../components/shared/FormActions'
import { OwnerGate } from '../../components/shared/OwnerGate'
import { PageBody, Section } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { Row, RowList } from '../../components/shared/RowList'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useIsOwner } from '../../facades/auth/hooks'
import { formErrorMessage } from '../../facades/forms/form-errors'
import {
  useDeletePricingProfile,
  usePricingProfiles,
  useRepricePastUsage,
  useSyncModelServicePricing,
} from '../../facades/usage/hooks'
import type { PricingProfile } from '../../facades/usage/types'

const rate = (value: number | null): string => (value == null ? '—' : `$${value}`)

const describeRates = (profile: PricingProfile): string =>
  [
    `Input ${rate(profile.inputPerMillion)}`,
    `output ${rate(profile.outputPerMillion)}`,
    `cached input ${rate(profile.cacheReadPerMillion ?? profile.cachedInputPerMillion)}`,
  ].join(', ') + ' per million tokens'

const modelName = (profile: PricingProfile) => (
  <span className="break-words font-mono text-xs">
    {profile.provider} · {profile.modelPattern === '*' ? 'every model' : profile.modelPattern}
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
  const isOwner = useIsOwner()
  const profiles = usePricingProfiles(isOwner)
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

  const actions: PageHeaderAction[] = isOwner
    ? [
      { icon: faPlus, id: 'add-price', label: 'Add a price', onSelect: () => openDialog(null), primary: true, priority: 100 },
      {
        disabled: sync.isPending,
        id: 'update-published',
        label: sync.isPending ? 'Updating…' : 'Update from the model service',
        onSelect: () => sync.mutate(),
        priority: 80,
      },
      {
        disabled: reprice.isPending,
        id: 'reprice',
        label: reprice.isPending ? 'Valuing…' : 'Value past usage',
        onSelect: () => reprice.mutate(),
        priority: 60,
        title: 'Estimate the usage recorded before its model had a price',
      },
    ]
    : []

  const publishedColumns: DataTableColumn<PricingProfile>[] = [
    {
      header: 'Model',
      key: 'model',
      render: (row) => (
        <>
          {modelName(row)}
          {/* Input and Output are dropped on a phone; their rates move here. */}
          <span className="mt-0.5 block text-xs text-[color:var(--tx3)] sm:hidden">
            Input {rate(row.inputPerMillion)}, output {rate(row.outputPerMillion)}
          </span>
        </>
      ),
    },
    { align: 'right', header: 'Input', key: 'input', render: (row) => rate(row.inputPerMillion), secondary: true, width: '7rem' },
    { align: 'right', header: 'Output', key: 'output', render: (row) => rate(row.outputPerMillion), secondary: true, width: '7rem' },
    {
      align: 'right',
      header: 'Cached input',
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
          Set your own
        </button>
      ),
      width: '10rem',
    },
  ]

  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader actions={actions} eyebrow="Advanced" title="Model pricing" />
      <OwnerGate>
        <PageBody>
          {sync.isSuccess ? (
            <Notice role="status" tone="info">
              The model service publishes prices for {sync.data.publishedModels} models: {sync.data.added} new,
              {' '}{sync.data.updated} changed, {sync.data.ownerPriced} priced by you. {sync.data.repricedEvents} past
              uses now have an estimate.
            </Notice>
          ) : null}
          {reprice.isSuccess ? (
            <Notice role="status" tone="info">
              {reprice.data.updatedEvents} past uses now have an estimate
              {reprice.data.unpricedPairs > 0 ? `; ${reprice.data.unpricedPairs} models still have no price` : ''}.
            </Notice>
          ) : null}
          <FormError>
            {sync.isError
              ? formErrorMessage(sync.error, 'The model service could not be reached. Try again.')
              : reprice.isError
                ? formErrorMessage(reprice.error, 'Past usage could not be valued. Try again.')
                : null}
          </FormError>

          <QueryState errorLabel="Prices could not be loaded." loadingLabel="Loading prices…" query={profiles}>
            {() => (
              <>
                <Section
                  description="Your own prices win over the model service’s for the models they name. A price for every model from a provider covers the ones you have not priced exactly."
                  title="Your prices"
                >
                  {own.length === 0 ? (
                    <p className="text-sm text-[color:var(--tx3)]">
                      No prices of your own. The model service’s published prices below apply.
                    </p>
                  ) : (
                    <RowList label="Your prices">
                      {own.map((profile) => (
                        <Row
                          key={profile.profileId}
                          title={modelName(profile)}
                          trailing={(
                            <button
                              className="admin-button admin-button-secondary admin-button-compact"
                              disabled={remove.isPending}
                              onClick={() => setPendingDelete(profile)}
                              type="button"
                            >
                              Delete
                            </button>
                          )}
                        >
                          <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">{describeRates(profile)}</span>
                        </Row>
                      ))}
                    </RowList>
                  )}
                </Section>
                <Section
                  description="The prices the model service publishes for the models your organisation can use, in US dollars per million tokens. They are the default estimate; set your own to replace one."
                  title="Published by the model service"
                >
                  <DataTable
                    columns={publishedColumns}
                    empty="The model service has not published prices for your models yet."
                    expandable={false}
                    label="Published prices"
                    layout="fixed"
                    rowKey={(row) => row.profileId}
                    rows={published}
                  />
                </Section>
              </>
            )}
          </QueryState>
          {remove.isError
            ? <FormError>{formErrorMessage(remove.error, 'The price could not be deleted.')}</FormError>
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
            ? 'Usage from now on is estimated at the model service’s price again, when it publishes one.'
            : undefined}
          confirmLabel="Delete price"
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
          title="Delete your price?"
        />
      </OwnerGate>
    </section>
  )
}
