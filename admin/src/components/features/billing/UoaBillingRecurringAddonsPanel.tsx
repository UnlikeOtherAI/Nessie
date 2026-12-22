import { Skeleton } from '../../primitives/Skeleton'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BillingOrganisationFinancialScopeV1 } from '@unlikeotherai/billing-statement-protocol'
import type {
  OrganisationAddonCancellationConfirmation,
  OrganisationAddonCancellationPreview,
} from '../../../facades/billing/organisation-types'

import {
  useUoaBillingCapability,
  useUoaBillingRecurringAddonCancellationConfirm,
  useUoaBillingRecurringAddonCancellationPreview,
  useUoaBillingRecurringAddonCheckout,
  useUoaBillingRecurringAddons,
} from '../../../facades/billing/hooks'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import { isAppStoreApp } from '../../../lib/app-store-app'
import { Dialog } from '../../shared/Dialog'
import { KeyValueList } from '../../shared/KeyValueList'
import { Row } from '../../shared/RowList'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { teamsFromMe } from '../../../lib/teams'

export function useRecurringAddons(financialScope: BillingOrganisationFinancialScopeV1) {
  const { t } = useTranslation('billing')
  const me = useOptionalAuthSession()?.me
  // Every billing read waits for the capability grant. When that read fails
  // the add-ons query never runs, so this list says why it is empty instead of
  // sitting under its heading with nothing in it.
  const capability = useUoaBillingCapability()
  const addons = useUoaBillingRecurringAddons(financialScope)
  const checkout = useUoaBillingRecurringAddonCheckout()
  const cancellationPreview = useUoaBillingRecurringAddonCancellationPreview()
  const cancellationConfirm = useUoaBillingRecurringAddonCancellationConfirm()
  const [preview, setPreview] =
    useState<OrganisationAddonCancellationPreview | null>(null)
  const [confirmation, setConfirmation] =
    useState<OrganisationAddonCancellationConfirmation | null>(null)
  const data = addons.data
  const targetTeam = data?.subject.team_id
    ? teamsFromMe(me ?? null).find((team) => team.teamId === data.subject.team_id) : undefined
  // An App Store app sells nothing: it lists only the add-ons the team already
  // has, with cancelling as their one action, and no heading when there are none.
  const sells = !isAppStoreApp()
  const offers = (sells ? data?.offers : data?.offers.filter((offer) => offer.subscription !== null)) ?? []
  const actionPending = checkout.isPending
    || cancellationPreview.isPending
    || cancellationConfirm.isPending
  const actionError = [
    checkout.error,
    cancellationPreview.error,
    cancellationConfirm.error,
  ].find((value): value is Error => value instanceof Error)

  type Offer = (typeof offers)[number]
  const run = (offer: Offer, action: Offer['actions'][number]) => {
    if (data?.viewer.role !== 'billing_manager' || !action.enabled || actionPending) return
    if (action.id === 'subscribe') {
      if (sells) checkout.mutate({ offerId: offer.id, billing_context: action.request.body.billing_context })
      return
    }
    cancellationPreview.mutate({ subscriptionId: action.request.body.subscription_id,
      billing_context: action.request.body.billing_context }, {
      onSuccess: result => { setConfirmation(null); setPreview(result) },
    })
  }
  const close = () => {
    if (cancellationConfirm.isPending) return
    setPreview(null)
    setConfirmation(null)
    cancellationConfirm.reset()
  }
  const confirm = () => {
    if (!preview || cancellationConfirm.isPending || confirmation) return
    cancellationConfirm.mutate({
      choice: 'cancel_addon',
      idempotency_key: preview.idempotency_key,
      preview_token: preview.preview_token,
    }, { onSuccess: setConfirmation })
  }
  return { t, capability, addons, cancellationConfirm, preview, confirmation, data, targetTeam, sells, offers,
    actionPending, actionError, run, close, confirm }
}

export const UoaBillingRecurringAddonsPanel = ({ financialScope }: {
  financialScope: BillingOrganisationFinancialScopeV1
}) => {
  const { t, capability, addons, cancellationConfirm, preview, confirmation, data, targetTeam, sells, offers,
    actionPending, actionError, run, close, confirm } = useRecurringAddons(financialScope)
  if (!sells && data && offers.length === 0) return null
  if (addons.isSuccess && offers.length === 0) return null

  return (
    <section data-testid="uoa-billing-recurring-addons">
      <h2 className="admin-section-heading mb-3">
        {targetTeam ? t('addons.forTeam', { name: targetTeam.label }) : t('addons.title')}
      </h2>
      {data?.description && <p className="mb-3 text-sm text-[color:var(--tx2)]">{data.description}</p>}
      <ul className="record-list-frame divide-y divide-[color:var(--sep)]" aria-label={t('addons.title')}>
        {capability.isError ? (
          <li className="px-5 py-4 text-sm text-[color:var(--tx3)]">
            {t('addons.capabilityUnavailable')}{' '}
            <button className="underline" onClick={() => void capability.refetch()} type="button">
              {t('addons.retry')}
            </button>
          </li>
        ) : addons.isLoading ? (
          <li className="px-5 py-4">
            <Skeleton label={t('addons.loading')} variant="list" />
          </li>
        ) : addons.isError ? (
          <li className="px-5 py-4 text-sm text-[color:var(--danger-text)]">
            {t('addons.unavailable')}{' '}
            <button className="underline" onClick={() => void addons.refetch()} type="button">
              {t('addons.retry')}
            </button>
          </li>
        ) : data && offers.map((offer) => (
          <Row
            key={offer.id}
            subtitle={offer.description}
            title={offer.name}
            trailing={
              <span className="hidden text-[color:var(--tx2)] sm:inline">
                {offer.monthly_price.display}
              </span>
            }
          >
            <p className="mt-1 text-sm text-[color:var(--tx2)] sm:hidden">{offer.monthly_price.display}</p>
            <p className="mt-1 text-xs text-[color:var(--tx2)]">
              {offer.entitlement.display_status} · {offer.entitlement.description}
            </p>
            {offer.benefits.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-[color:var(--tx2)]">
                {offer.benefits.map((benefit) => (
                  <li key={benefit}>{benefit}</li>
                ))}
              </ul>
            )}
            {data.viewer.role === 'billing_manager' && (
              <div className="mt-3 flex flex-wrap gap-2">
                {offer.actions.filter((action) => (sells || action.id === 'cancel')
                  && (action.id !== 'subscribe' || !offer.subscription || action.enabled)).map((action) => (
                  <button
                    className={`admin-button max-w-full whitespace-normal ${action.id === 'subscribe'
                      ? 'admin-button-primary' : 'admin-button-secondary'}`}
                    disabled={!action.enabled || actionPending}
                    key={action.id}
                    onClick={() => run(offer, action)}
                    title={action.disabled_reason ?? action.description}
                    type="button"
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            )}
          </Row>
        ))}
      </ul>
      {actionError && !preview && (
        <div className="mt-4 text-sm text-[color:var(--danger-text)]">
          {billingActionErrorMessage(actionError)}
        </div>
      )}
      {preview && (
        <AddonCancellationDialog
          confirmation={confirmation}
          error={billingActionErrorMessage(actionError)}
          onClose={close}
          onConfirm={confirm}
          pending={cancellationConfirm.isPending}
          preview={preview}
        />
      )}
    </section>
  )
}

const AddonCancellationDialog = ({
  confirmation,
  error,
  onClose,
  onConfirm,
  pending,
  preview,
}: {
  confirmation: OrganisationAddonCancellationConfirmation | null
  error: string | null
  onClose: () => void
  onConfirm: () => void
  pending: boolean
  preview: OrganisationAddonCancellationPreview
}) => {
  const { t, i18n } = useTranslation('billing')
  return (
  <Dialog
    dismissDisabled={pending}
    onClose={onClose}
    open
    title={confirmation?.title ?? preview.title}
  >
    <p className="text-sm text-[color:var(--tx2)]">
      {confirmation?.description ?? preview.description}
    </p>
    {!confirmation && (
      <KeyValueList
        className="mt-4"
        items={[
          { label: t('addons.offer'), value: preview.subscription.offer_name },
          { label: t('addons.status'), value: preview.subscription.display_status },
          {
            label: t('addons.ends'),
            value: preview.subscription.cancellation_effective_at
              ? new Date(preview.subscription.cancellation_effective_at)
                .toLocaleString(i18n.resolvedLanguage ?? i18n.language)
              : t('addons.periodBoundary'),
          },
        ]}
      />
    )}
    {error && (
      <div className="mt-3 text-sm text-[color:var(--danger-text)]">
        {error}
      </div>
    )}
    <div className="mt-5 flex justify-end gap-2">
      <button
        className="admin-button admin-button-secondary"
        disabled={pending}
        onClick={onClose}
        type="button"
      >
        {confirmation ? t('addons.close') : t('addons.keep')}
      </button>
      {!confirmation && (
        <button
          className="admin-button admin-button-primary"
          disabled={pending}
          onClick={onConfirm}
          type="button"
        >
          {pending ? t('addons.confirming') : t('addons.confirmCancellation')}
        </button>
      )}
    </div>
  </Dialog>
  )
}
