import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { usePriceForm } from './usePriceForm'
import type { PricingProfile } from '../../../facades/usage/types'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { Input } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'

type PricingDialogProps = {
  onClose: () => void
  open: boolean
  /** A published price to replace with the owner's own, or null for a blank one. */
  replacing: PricingProfile | null
  serial: number
}

const PricingForm = ({ onClose, replacing }: Omit<PricingDialogProps, 'open' | 'serial'>) => {
  const { t, save, submit, provider, setProvider, modelPattern, setModelPattern, input, setInput, output, setOutput,
    cacheRead, setCacheRead, cacheWrite, setCacheWrite, providerError, setProviderError, modelPatternError,
    setModelPatternError, rateErrors, setRateErrors } = usePriceForm(replacing, onClose)
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <p className="text-sm text-[color:var(--tx2)]">
        {t('pricing.dialogDescription')}
      </p>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <FormField error={providerError} help={t('pricing.providerHelp')} label={t('pricing.provider')} required>
          <Input mono onChange={(event) => {
            setProvider(event.target.value)
            setProviderError(undefined)
          }} value={provider} />
        </FormField>
        <FormField error={modelPatternError} help={t('pricing.modelHelp')} label={t('pricing.modelPattern')} required>
          <Input mono onChange={(event) => {
            setModelPattern(event.target.value)
            setModelPatternError(undefined)
          }} value={modelPattern} />
        </FormField>
      </div>
      <p className="text-sm text-[color:var(--tx3)]">{t('pricing.currencyTokens')}</p>
      <div className="grid gap-3 sm:grid-cols-4">
        <FormField error={rateErrors.input} label={t('pricing.inputRate')}>
          <Input inputMode="decimal" onChange={(event) => {
            setInput(event.target.value)
            setRateErrors((current) => ({ ...current, input: undefined }))
          }} value={input} />
        </FormField>
        <FormField error={rateErrors.output} label={t('pricing.outputRate')}>
          <Input inputMode="decimal" onChange={(event) => {
            setOutput(event.target.value)
            setRateErrors((current) => ({ ...current, output: undefined }))
          }} value={output} />
        </FormField>
        <FormField error={rateErrors.cacheRead} label={t('pricing.cacheReadRate')}>
          <Input inputMode="decimal" onChange={(event) => {
            setCacheRead(event.target.value)
            setRateErrors((current) => ({ ...current, cacheRead: undefined }))
          }} placeholder={t('pricing.inputRate')} value={cacheRead} />
        </FormField>
        <FormField error={rateErrors.cacheWrite} label={t('pricing.cacheWriteRate')}>
          <Input inputMode="decimal" onChange={(event) => {
            setCacheWrite(event.target.value)
            setRateErrors((current) => ({ ...current, cacheWrite: undefined }))
          }} placeholder={t('pricing.inputRate')} value={cacheWrite} />
        </FormField>
      </div>
      <FormError>
          {save.isError ? formErrorMessage(save.error, t('pricing.saveFailed')) : null}
      </FormError>
      <FormActions>
        <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
          {t('pricing.cancel')}
        </button>
        <button className="admin-button admin-button-primary" disabled={save.isPending} type="submit">
          {save.isPending ? t('pricing.saving') : t('pricing.save')}
        </button>
      </FormActions>
    </form>
  )
}

/** Advanced › Model pricing's Add a price, and a published price's Set your own. */
export const PricingDialog = ({ onClose, open, replacing, serial }: PricingDialogProps) => {
  const { t } = useTranslation('opsBudget')
  return (
    <Dialog onClose={onClose} open={open} size="lg" title={replacing ? t('pricing.setYourOwn') : t('pricing.addPrice')}>
      <PricingForm key={serial} onClose={onClose} replacing={replacing} />
    </Dialog>
  )
}
