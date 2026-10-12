import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import { useUoaBillingCapability } from '../../../facades/billing/hooks'
import {
  BILLING_REGIONS, billingRegionState, useBillingRegion, useDetectedBillingRegion, useSetBillingRegion,
  type BillingRegionV1,
} from '../../../facades/billing/region'

type OrganisationProps = {
  /** Called once the region is set, so a waiting step can read its prices again. */
  onSet?: () => void
  /** The heading of the section the choice stands in, on a page that gives it one. */
  title?: string
  /** Shown above the choice while the region is unset, when the page has something to say about why. */
  unsetNotice?: ReactNode
}

type Props =
  /** An organisation that exists: UOA's view of it, chosen here once by an owner or admin. */
  | ({ context?: 'organisation' } & OrganisationProps)
  /** An organisation still being created: a field of its form, set once UOA has created it. */
  | { context: 'creation'; value: BillingRegionV1; onChange: (region: BillingRegionV1) => void; disabled?: boolean }

const currencyOf = (region: BillingRegionV1) => BILLING_REGIONS.find((row) => row.region === region)!.currency

const RegionOptions = ({ value, onChange, disabled = false, labelHidden }: {
  value: BillingRegionV1; onChange: (region: BillingRegionV1) => void; disabled?: boolean; labelHidden: boolean
}) => {
  const { t } = useTranslation('billing')
  return <ChoiceGroup variant="card" label={t('region.title')} labelHidden={labelHidden} value={value}
    onChange={onChange} options={BILLING_REGIONS.map((row) => ({ value: row.region, disabled,
      label: `${t(`region.names.${row.region}`)} · ${row.currency}` }))} />
}

/**
 * The organisation's billing region, chosen once and never changed. One choice wherever it is asked: the form
 * that creates an organisation, Credits and billing, and the Add number step whose price waits for it. Each
 * prefills the region detected for the person (`detectBillingRegion`).
 */
export const BillingRegionChoice = (props: Props) => {
  const { t } = useTranslation('billing')
  if (props.context !== 'creation') {
    return <OrganisationRegion onSet={props.onSet} title={props.title} unsetNotice={props.unsetNotice} />
  }
  return <div className="grid gap-1.5">
    <RegionOptions value={props.value} onChange={props.onChange} disabled={props.disabled} labelHidden={false} />
    <p className="text-xs text-[color:var(--tx3)]">{t('region.creationHelp', { currency: currencyOf(props.value) })}</p>
  </div>
}

/**
 * An existing organisation's region, from UOA's display model. With nothing to show (no billing session, or a
 * capability with no scope) it renders nothing, its section heading included.
 */
const OrganisationRegion = ({ onSet, title, unsetNotice }: OrganisationProps) => {
  const { t } = useTranslation('billing')
  const capability = useUoaBillingCapability()
  const region = useBillingRegion()
  const state = billingRegionState(capability, region)
  const save = useSetBillingRegion()
  const detected = useDetectedBillingRegion(region.data?.suggested_region)
  const [chosen, setChosen] = useState<BillingRegionV1 | null>(null)
  const [confirming, setConfirming] = useState(false)
  const label = (value: BillingRegionV1) => t(`region.names.${value}`)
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
    if (!view.can_set) return <>{unsetNotice}
      <p className="text-sm text-[color:var(--tx2)]">{t('region.managerChooses')}</p></>
    const selected = chosen ?? detected
    return <div className="grid gap-3">
      {unsetNotice}
      <p className="text-sm text-[color:var(--tx2)]">{t('region.explanation')}</p>
      <RegionOptions value={selected} labelHidden onChange={(value) => { save.reset(); setChosen(value) }} />
      {error && <p role="alert" className="text-sm text-[color:var(--danger-text)]">{error}</p>}
      <div><button type="button" className="admin-button admin-button-primary" disabled={save.isPending}
        onClick={() => setConfirming(true)}>{t('region.save')}</button></div>
      <ConfirmDialog open={confirming} title={t('region.confirmTitle')} pending={save.isPending}
        body={<p>{t('region.confirmBody', { currency: currencyOf(selected) })}</p>}
        confirmLabel={t('region.confirm', { region: label(selected) })} cancelLabel={t('region.cancel')}
        onCancel={() => setConfirming(false)}
        onConfirm={() => save.mutate(selected, { onSuccess: () => { setConfirming(false); onSet?.() },
          onError: () => setConfirming(false) })} />
    </div>
  }}</QueryState>
  return title ? <Section title={title}>{body}</Section> : body
}
