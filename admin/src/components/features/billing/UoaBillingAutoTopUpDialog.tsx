import { useState } from 'react'
import type { BillingCreditsManagerV1 } from '@unlikeotherai/billing-statement-protocol'
import { useTranslation } from 'react-i18next'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import { reloadOptionTerms } from '../../../facades/billing/credit-offers'
import {
  useUoaBillingAutoTopUpDisable,
  useUoaBillingAutoTopUpRecover,
  useUoaBillingAutoTopUpSelect,
  useUoaBillingAutoTopUpSetup,
} from '../../../facades/billing/hooks'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { Dialog } from '../../shared/Dialog'
import { KeyValueList } from '../../shared/KeyValueList'

/** UOA owns the choices, consent terms and actions; one selection has one primary action. */
export const UoaBillingAutoTopUpDialog = ({ credits, onClose, open }: {
  credits: BillingCreditsManagerV1
  onClose: () => void
  open: boolean
}) => {
  const { t } = useTranslation('billing')
  const automatic = credits.automatic_top_up
  const setup = useUoaBillingAutoTopUpSetup()
  const select = useUoaBillingAutoTopUpSelect()
  const disable = useUoaBillingAutoTopUpDisable()
  const recover = useUoaBillingAutoTopUpRecover()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selected = automatic.options.find((option) => option.setup_action.request.body.option_id === selectedId)
    ?? automatic.options.find((option) => option.selected) ?? automatic.options[0]
  const action = selected && (selected.setup_action.enabled || !selected.update_action.enabled
    ? selected.setup_action : selected.update_action)
  // A UK or Europe organisation reloads in its region's currency at today's rate, in UOA's words.
  const terms = selected && reloadOptionTerms(selected, (key, values) => t(key, values))
  const pending = setup.isPending || select.isPending || disable.isPending || recover.isPending
  const error = [setup.error, select.error, disable.error, recover.error]
    .find((value): value is Error => value instanceof Error)

  return (
    <Dialog description={automatic.description} dismissDisabled={pending}
      onClose={onClose} open={open} title={t('autoTopUp.title')}>
      <p className="text-sm font-semibold text-[color:var(--tx)]">{automatic.display_status}</p>
      <KeyValueList className="mt-4" items={[
        { label: t('autoTopUp.paymentMethod'), value: automatic.payment_method.display },
        ...(automatic.monthly_cap ? [
          { label: t('autoTopUp.chargedThisMonth'), value: automatic.charged_this_month.display },
          { label: t('autoTopUp.capRemaining'), value: automatic.remaining_monthly_cap?.display ?? t('autoTopUp.notSet') },
        ] : []),
      ]} layout="grid" />

      <div className="mt-5 space-y-4">
        <ChoiceGroup label={t('autoTopUp.options')} onChange={setSelectedId}
          options={automatic.options.map((option) => ({
            value: option.setup_action.request.body.option_id,
            label: option.label,
            description: option.description,
            disabled: pending,
          }))}
          value={selected?.setup_action.request.body.option_id ?? ''} variant="card" />
        {selected && terms && (
          <>
            <KeyValueList items={[
              { label: t('autoTopUp.threshold'), value: terms.threshold },
              { label: t('autoTopUp.refillPrice'), value: selected.refill_payment_amount.display },
              { label: t('autoTopUp.refillCredits'), value: terms.credits },
              { label: t('autoTopUp.monthlyCap'), value: selected.monthly_cap.display },
            ]} layout="grid" />
            {terms.rate && <p className="text-xs text-[color:var(--tx3)]">{terms.rate}</p>}
          </>
        )}
        {action && (
          <>
            <p className="text-sm text-[color:var(--tx2)]">{action.description}</p>
            {!action.enabled && action.disabled_reason && (
              <p className="text-sm text-[color:var(--tx2)]">{action.disabled_reason}</p>
            )}
            <button className="admin-button admin-button-primary w-full" disabled={!action.enabled || pending}
              onClick={() => {
                if (!selected) return
                const optionId = selected.setup_action.request.body.option_id
                if (action === selected.setup_action) setup.mutate(optionId, { onSuccess: onClose })
                else select.mutate(optionId)
              }} type="button">{action.label}</button>
          </>
        )}
      </div>

      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {automatic.recover_action && (
          <button className="admin-button admin-button-secondary admin-button-compact"
            disabled={!automatic.recover_action.enabled || pending}
            onClick={() => recover.mutate(undefined, { onSuccess: onClose })} type="button">
            {automatic.recover_action.label}
          </button>
        )}
        {automatic.disable_action && (
          <button className="admin-button admin-button-secondary admin-button-compact"
            disabled={!automatic.disable_action.enabled || pending}
            onClick={() => disable.mutate()} type="button">{automatic.disable_action.label}</button>
        )}
      </div>
      {error && (
        <p className="mt-3 text-sm text-[color:var(--danger-text)]" role="alert">
          {billingActionErrorMessage(error)}
        </p>
      )}
    </Dialog>
  )
}
