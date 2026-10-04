import type { BillingCreditsManagerV1 } from '@unlikeotherai/billing-statement-protocol'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'

import {
  useUoaBillingAutoTopUpDisable,
  useUoaBillingAutoTopUpRecover,
  useUoaBillingAutoTopUpSelect,
  useUoaBillingAutoTopUpSetup,
} from '../../../facades/billing/hooks'
import { Pill } from '../../primitives/Pill'
import { Dialog } from '../../shared/Dialog'
import { KeyValueList } from '../../shared/KeyValueList'
import { Row, RowList } from '../../shared/RowList'

/**
 * The prototype's "Automatic top-up" modal. The real capability is
 * option-based (pick one of `automatic_top_up.options`, each with its own
 * baked-in threshold/refill/cap) rather than freeform threshold/cap fields,
 * so the modal presents those real option cards instead of fabricating text
 * inputs no mutation backs.
 */
export const UoaBillingAutoTopUpDialog = ({
  credits,
  onClose,
  open,
}: {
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

  const pending = setup.isPending || select.isPending || disable.isPending || recover.isPending
  const error = [setup.error, select.error, disable.error, recover.error]
    .find((value): value is Error => value instanceof Error)

  return (
    <Dialog
      description={automatic.description}
      dismissDisabled={pending}
      onClose={onClose}
      open={open}
      title={t('autoTopUp.title')}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm font-semibold text-[color:var(--tx)]">
          {automatic.display_status}
        </div>
        <Pill tone="outline">{automatic.state}</Pill>
      </div>

      <KeyValueList
        className="mt-4"
        items={[
          { label: t('autoTopUp.threshold'), value: automatic.threshold?.display ?? t('autoTopUp.notSet') },
          { label: t('autoTopUp.monthlyCap'), value: automatic.monthly_cap?.display ?? t('autoTopUp.notSet') },
          { label: t('autoTopUp.chargedThisMonth'), value: automatic.charged_this_month.display },
          { label: t('autoTopUp.capRemaining'), value: automatic.remaining_monthly_cap?.display ?? t('autoTopUp.notSet') },
          { label: t('autoTopUp.paymentMethod'), value: automatic.payment_method.display },
        ]}
        layout="grid"
      />

      <div className="mt-5">
        <RowList label={t('autoTopUp.options')}>
          {automatic.options.map((option) => {
            const optionId = option.setup_action.request.body.option_id
            return (
              <Row
                key={optionId}
                title={option.label}
                trailing={option.selected ? <Pill tone="outline">{t('autoTopUp.selected')}</Pill> : undefined}
              >
                <div className="mt-2 space-y-3">
                  <p className="whitespace-normal text-xs text-[color:var(--tx3)]">
                    {option.description}
                  </p>
                  <KeyValueList
                    items={[
                      { label: t('autoTopUp.threshold'), value: option.threshold.display },
                      { label: t('autoTopUp.refillPrice'), value: option.refill_payment_amount.display },
                      { label: t('autoTopUp.refillCredits'), value: option.refill_credits_received.display },
                      { label: t('autoTopUp.monthlyCap'), value: option.monthly_cap.display },
                    ]}
                    layout="grid"
                  />
                  <p className="whitespace-normal text-xs text-[color:var(--tx3)]">
                    {option.setup_action.description}
                  </p>
                  <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                    <button
                      className="admin-button admin-button-primary admin-button-compact w-full sm:w-auto"
                      disabled={!option.setup_action.enabled || pending}
                      onClick={() => {
                        setup.mutate(optionId, {
                          onSuccess: (result) => {
                            window.location.assign(result.redirect_url)
                          },
                        })
                      }}
                      type="button"
                    >
                      {option.setup_action.label}
                    </button>
                    <button
                      className="admin-button admin-button-secondary admin-button-compact w-full sm:w-auto"
                      disabled={!option.update_action.enabled || pending}
                      onClick={() => {
                        select.mutate(optionId)
                      }}
                      type="button"
                    >
                      {option.update_action.label}
                    </button>
                  </div>
                  {!option.setup_action.enabled && option.setup_action.disabled_reason && (
                    <p className="whitespace-normal text-xs text-[color:var(--tx2)]">
                      {option.setup_action.disabled_reason}
                    </p>
                  )}
                  {!option.update_action.enabled && option.update_action.disabled_reason && (
                    <p className="whitespace-normal text-xs text-[color:var(--tx2)]">
                      {option.update_action.disabled_reason}
                    </p>
                  )}
                </div>
              </Row>
            )
          })}
        </RowList>
      </div>

      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {automatic.disable_action && (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={!automatic.disable_action.enabled || pending}
            onClick={() => {
              disable.mutate()
            }}
            type="button"
          >
            {automatic.disable_action.label}
          </button>
        )}
        {automatic.recover_action && (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={!automatic.recover_action.enabled || pending}
            onClick={() => {
              recover.mutate(undefined, {
                onSuccess: (result) => {
                  window.location.assign(result.redirect_url)
                },
              })
            }}
            type="button"
          >
            {automatic.recover_action.label}
          </button>
        )}
      </div>

      {error && (
        <div className="mt-3 text-xs text-[color:var(--danger-text)]">
          {formErrorMessage(error, t('statement.actionError'))}
        </div>
      )}
    </Dialog>
  )
}
