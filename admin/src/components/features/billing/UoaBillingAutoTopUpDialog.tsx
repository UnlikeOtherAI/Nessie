import { useState } from 'react'
import type { BillingOrganisationFundingV1 } from '@unlikeotherai/billing-statement-protocol'
import { useTranslation } from 'react-i18next'
import { billingActionErrorMessage, isBillingContextError } from '../../../facades/billing/action-errors'
import { reloadOptionSentence } from '../../../facades/billing/credit-offers'
import {
  useUoaBillingAutoTopUpDisable,
  useUoaBillingAutoTopUpRecover,
  useUoaBillingAutoTopUpSelect,
  useUoaBillingAutoTopUpSetup,
} from '../../../facades/billing/hooks'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { Dialog } from '../../shared/Dialog'

/**
 * UOA owns the choices, consent terms and actions. Each option is one sentence carrying its threshold, refill
 * charge, refill credits and monthly cap; one selection has one button. What has been charged this month shows
 * only once automatic top-up is on, and stopping it or reviewing a payment only when UOA offers it.
 */
type AutomaticTopUpProps = {
  credits: BillingOrganisationFundingV1
  onClose: () => void
  open: boolean
}

export const UoaBillingAutoTopUpDialog = (props: AutomaticTopUpProps) => props.open
  ? <AutomaticTopUpSession {...props} /> : null

export function useAutoTopUp({ credits: current, onClose }: Omit<AutomaticTopUpProps, 'open'>) {
  const [credits] = useState(() => structuredClone(current))
  const { t, i18n } = useTranslation('billing')
  const automatic = credits.automatic_top_up
  const setup = useUoaBillingAutoTopUpSetup()
  const select = useUoaBillingAutoTopUpSelect()
  const disable = useUoaBillingAutoTopUpDisable()
  const recover = useUoaBillingAutoTopUpRecover()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const on = automatic.state !== 'disabled'
  const selected = automatic.options.find((option) => option.setup_action.request.body.option_id === selectedId)
    ?? automatic.options.find((option) => option.selected) ?? automatic.options[0]
  const action = selected && (on && selected.update_action.enabled ? selected.update_action : selected.setup_action)
  const error = [setup.error, select.error, disable.error, recover.error]
    .find((value): value is Error => value instanceof Error)
  const stale = isBillingContextError(error)
  const pending = setup.isPending || select.isPending || disable.isPending || recover.isPending
  const blocked = pending || stale || !credits.capabilities.can_manage_automatic_top_up

  const apply = () => {
    if (!selected || blocked || !action?.enabled) return
    const selection = { optionId: selected.setup_action.request.body.option_id,
      billing_context: action.request.body.billing_context }
    if (action === selected.setup_action) setup.mutate(selection, { onSuccess: onClose })
    else select.mutate(selection, { onSuccess: onClose })
  }
  return { t, i18n, automatic, disable, recover, on, setSelectedId, selected, action, error, stale,
    pending, blocked, apply }
}

const AutomaticTopUpSession = ({ credits: current, onClose, open }: AutomaticTopUpProps) => {
  const { t, i18n, automatic, disable, recover, on, setSelectedId, selected, action, error, stale,
    pending, blocked, apply } = useAutoTopUp({ credits: current, onClose })
  return (
    <Dialog description={automatic.description} dismissDisabled={pending}
      onClose={onClose} open={open} title={t('autoTopUp.title')}>
      {on && (
        <p className="text-sm text-[color:var(--tx2)]" data-testid="auto-top-up-charged">
          {t('autoTopUp.chargedThisMonth', { amount: automatic.charged_this_month.display })}
        </p>
      )}
      <div className="mt-4 space-y-4">
        <ChoiceGroup label={t('autoTopUp.options')} labelHidden onChange={setSelectedId}
          options={automatic.options.map((option) => ({
            value: option.setup_action.request.body.option_id,
            label: reloadOptionSentence(option, (key, values) => t(key, values), i18n.resolvedLanguage),
            disabled: blocked,
          }))}
          value={selected?.setup_action.request.body.option_id ?? ''} variant="card" />
        {action && (
          <>
            {!action.enabled && action.disabled_reason && (
              <p className="text-sm text-[color:var(--tx2)]">{action.disabled_reason}</p>
            )}
            <button className="admin-button admin-button-primary w-full" disabled={!action.enabled || blocked}
              onClick={apply} type="button">{action.label}</button>
          </>
        )}
      </div>

      {(automatic.recover_action?.enabled || automatic.disable_action?.enabled) && (
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          {automatic.recover_action?.enabled && (
            <button className="admin-button admin-button-secondary admin-button-compact" disabled={blocked}
              onClick={() => recover.mutate({ billing_context: automatic.recover_action?.request.body.billing_context },
                { onSuccess: onClose })} type="button">
              {automatic.recover_action.label}
            </button>
          )}
          {automatic.disable_action?.enabled && (
            <button className="admin-button admin-button-secondary admin-button-compact" disabled={blocked}
              onClick={() => disable.mutate({
                billing_context: automatic.disable_action?.request.body.billing_context,
              }, { onSuccess: onClose })}
              type="button">{automatic.disable_action.label}</button>
          )}
        </div>
      )}
      {error && (
        <p className="mt-3 text-sm text-[color:var(--danger-text)]" role="alert">
          {billingActionErrorMessage(error)}
        </p>
      )}
      {stale && <button className="admin-button admin-button-secondary mt-3 w-full" type="button"
        onClick={onClose}>{t('credits.reviewUpdatedOptions')}</button>}
    </Dialog>
  )
}
