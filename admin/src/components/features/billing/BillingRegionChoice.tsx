import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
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

/**
 * The organisation's billing region, chosen once and never changed. One choice wherever it is asked: the form
 * that creates an organisation, Credits and billing, and the Add number step whose price waits for it. Each
 * starts from the region detected for the person (`detectBillingRegion`): chosen already in the form, the
 * primary button elsewhere.
 */
export const BillingRegionChoice = (props: Props) => {
  const { t } = useTranslation('billing')
  if (props.context !== 'creation') {
    return <OrganisationRegion onSet={props.onSet} title={props.title} unsetNotice={props.unsetNotice} />
  }
  return <div className="grid gap-1.5">
    <ChoiceGroup variant="card" label={t('region.title')} value={props.value} onChange={props.onChange}
      options={BILLING_REGIONS.map((row) => ({ value: row.region, disabled: props.disabled,
        label: `${t(`region.names.${row.region}`)} · ${row.currency}` }))} />
    <p className="text-xs text-[color:var(--tx3)]">{t('region.creationHelp', { currency: currencyOf(props.value) })}</p>
  </div>
}

/**
 * An existing organisation's region, from UOA's display model. With nothing to show (no billing session, or a
 * capability with no scope) it renders nothing, its section heading included, and once the region is set it is
 * gone too: the billing page names the region and currency above the overview instead. Unset, it is one button per region, each
 * choosing it at once, under the one thing to know before pressing.
 */
export const useOrganisationRegion = () => {
  const { t } = useTranslation('billing')
  const capability = useUoaBillingCapability()
  const region = useBillingRegion()
  const state = billingRegionState(capability, region)
  const save = useSetBillingRegion()
  const detected = useDetectedBillingRegion(region.data)
  const error = billingActionErrorMessage(save.error)
  return { t, capability, region, state, save, detected, error }
}

const OrganisationRegion = ({ onSet, title, unsetNotice }: OrganisationProps) => {
  const { t, capability, region, state, save, detected, error } = useOrganisationRegion()
  if (state.kind === 'none' || (state.kind === 'view' && state.view.region)) return null
  const source = { isLoading: state.kind === 'loading', isError: state.kind === 'error',
    refetch: () => state.kind === 'error' && state.failed === 'capability' ? capability.refetch() : region.refetch() }
  const body = <QueryState query={source} errorLabel={t('region.loadFailed')} loadingLabel={t('region.loading')}>{() => {
    if (state.kind !== 'view') return null
    if (!state.view.can_set) return <>{unsetNotice}
      <p className="text-sm text-[color:var(--tx2)]">{t('region.managerChooses')}</p></>
    return <div className="grid gap-3">
      {unsetNotice}
      <div className="grid gap-1">
        <p className="text-sm text-[color:var(--tx2)]">{t('region.explanation')}</p>
        <p className="text-sm font-medium text-[color:var(--tx)]">{t('region.permanent')}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {BILLING_REGIONS.map((row) => <button key={row.region} type="button" disabled={save.isPending}
          className={`admin-button ${row.region === detected ? 'admin-button-primary' : 'admin-button-secondary'}`}
          onClick={() => { save.reset(); save.mutate(row.region, { onSuccess: () => onSet?.() }) }}>
          {t(`region.billIn.${row.region}`)}</button>)}
      </div>
      {error && <p role="alert" className="text-sm text-[color:var(--danger-text)]">{error}</p>}
    </div>
  }}</QueryState>
  return title ? <Section title={title}>{body}</Section> : body
}
