import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useSavePricingProfile } from '../../../facades/usage/hooks'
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

const parseRate = (raw: string): number | null | 'invalid' => {
  const trimmed = raw.trim()
  if (trimmed === '') return null
  const value = Number(trimmed)
  if (!Number.isFinite(value) || value < 0) return 'invalid'
  return value
}

const rateText = (value: number | null | undefined): string => (value == null ? '' : String(value))

const PricingForm = ({ onClose, replacing }: Omit<PricingDialogProps, 'open' | 'serial'>) => {
  const { t } = useTranslation('opsBudget')
  const save = useSavePricingProfile()
  const [provider, setProvider] = useState(replacing?.provider ?? '')
  const [modelPattern, setModelPattern] = useState(replacing?.modelPattern ?? '')
  const [input, setInput] = useState(rateText(replacing?.inputPerMillion))
  const [output, setOutput] = useState(rateText(replacing?.outputPerMillion))
  const [cacheRead, setCacheRead] = useState(rateText(replacing?.cacheReadPerMillion))
  const [cacheWrite, setCacheWrite] = useState(rateText(replacing?.cacheWritePerMillion))
  const [providerError, setProviderError] = useState<string | undefined>()
  const [modelPatternError, setModelPatternError] = useState<string | undefined>()
  const [rateErrors, setRateErrors] = useState<Record<string, string | undefined>>({})
  const [error, setError] = useState<string | null>(null)

  const submit = () => {
    const nextProviderError = provider.trim() === '' ? t('pricing.requiredFields') : undefined
    const nextModelPatternError = modelPattern.trim() === '' ? t('pricing.requiredFields') : undefined
    setProviderError(nextProviderError)
    setModelPatternError(nextModelPatternError)
    if (nextProviderError || nextModelPatternError) {
      setRateErrors({})
      setError(null)
      return
    }
    const rates = {
      cacheReadPerMillion: parseRate(cacheRead),
      cacheWritePerMillion: parseRate(cacheWrite),
      inputPerMillion: parseRate(input),
      outputPerMillion: parseRate(output),
    }
    if (Object.values(rates).some((rate) => rate === 'invalid')) {
      setRateErrors({
        cacheRead: rates.cacheReadPerMillion === 'invalid' ? t('pricing.invalidRates') : undefined,
        cacheWrite: rates.cacheWritePerMillion === 'invalid' ? t('pricing.invalidRates') : undefined,
        input: rates.inputPerMillion === 'invalid' ? t('pricing.invalidRates') : undefined,
        output: rates.outputPerMillion === 'invalid' ? t('pricing.invalidRates') : undefined,
      })
      setError(null)
      return
    }
    setRateErrors({})
    setError(null)
    save.mutate(
      {
        cacheReadPerMillion: rates.cacheReadPerMillion as number | null,
        cacheWritePerMillion: rates.cacheWritePerMillion as number | null,
        inputPerMillion: rates.inputPerMillion as number | null,
        modelPattern: modelPattern.trim(),
        outputPerMillion: rates.outputPerMillion as number | null,
        provider: provider.trim(),
      },
      { onSuccess: onClose },
    )
  }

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
          {error ?? (save.isError ? formErrorMessage(save.error, t('pricing.saveFailed')) : null)}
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
