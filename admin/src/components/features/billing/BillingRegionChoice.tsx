import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import { useUoaBillingCapability } from '../../../facades/billing/hooks'
import {
  BILLING_REGIONS, billingRegionState, useBillingRegion, useSetBillingRegion, type BillingRegionV1,
} from '../../../facades/billing/region'

/**
 * The organisation's billing region, from UOA's display model: chosen once by an owner or admin, never changed.
 * The same choice serves Credits and billing and, when a number price waits for it, the Add number step.
 * With nothing to show (no billing session, or a capability with no scope) it renders nothing, its section
 * heading included.
 */
export const BillingRegionChoice = ({ onSet, title }: {
  /** Called once the region is set, so a waiting step can read its prices again. */
  onSet?: () => void
  /** The heading of the section the choice stands in, on a page that gives it one. */
  title?: string
}) => {
  const { t } = useTranslation('billing')
  const capability = useUoaBillingCapability()
  const region = useBillingRegion()
  const state = billingRegionState(capability, region)
  const save = useSetBillingRegion()
  const [chosen, setChosen] = useState<BillingRegionV1 | null>(null)
  const [confirming, setConfirming] = useState(false)
  const label = (value: BillingRegionV1) => t(`region.names.${value}`)
  const currency = (value: BillingRegionV1) => BILLING_REGIONS.find((row) => row.region === value)!.currency
  const error = billingActionErrorMessage(save.error)
  if (state.kind === 'none') return null
  const source = { isLoading: state.kind === 'loading', isError: state.kind === 'error',
    refetch: () => state.kind === 'error' && state.failed === 'capability' ? capability.refetch() : region.refetch() }
  const body = <QueryState query={source} errorLabel={t('region.loadFailed')} loadingLabel={t('region.loading')}>{() => {
    if (state.kind !== 'view') return null
    const view = state.view
    if (view.region) return <div className="grid gap-1">
      <p className="font-medium">{label(view.region)} · {view.currency}</p>
      <p className="text-sm text-[color:var(--tx2)]">{t('region.fixed')}</p>
    </div>
    if (!view.can_set) return <p className="text-sm text-[color:var(--tx2)]">{t('region.managerChooses')}</p>
    const selected = chosen ?? view.suggested_region
    return <div className="grid gap-3">
      <p className="text-sm text-[color:var(--tx2)]">{t('region.explanation')}</p>
      <ChoiceGroup variant="card" label={t('region.title')} labelHidden value={selected}
        onChange={(value) => { save.reset(); setChosen(value) }}
        options={BILLING_REGIONS.map((row) => ({ value: row.region,
          label: `${label(row.region)} · ${row.currency}` }))} />
      {error && <p role="alert" className="text-sm text-[color:var(--danger-text)]">{error}</p>}
      <div><button type="button" className="admin-button admin-button-primary" disabled={save.isPending}
        onClick={() => setConfirming(true)}>{t('region.save')}</button></div>
      <ConfirmDialog open={confirming} title={t('region.confirmTitle')} pending={save.isPending}
        body={<p>{t('region.confirmBody', { currency: currency(selected) })}</p>}
        confirmLabel={t('region.confirm', { region: label(selected) })} cancelLabel={t('region.cancel')}
        onCancel={() => setConfirming(false)}
        onConfirm={() => save.mutate(selected, { onSuccess: () => { setConfirming(false); onSet?.() },
          onError: () => setConfirming(false) })} />
    </div>
  }}</QueryState>
  return title ? <Section title={title}>{body}</Section> : body
}
