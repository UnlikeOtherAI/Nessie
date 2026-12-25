import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSavePricingProfile } from '../../../facades/usage/hooks'
import type { PricingProfile } from '../../../facades/usage/types'

const parseRate = (raw: string): number | null | 'invalid' => {
  const trimmed = raw.trim()
  if (trimmed === '') return null
  const value = Number(trimmed)
  if (!Number.isFinite(value) || value < 0) return 'invalid'
  return value
}

const rateText = (value: number | null | undefined): string => (value == null ? '' : String(value))

type PriceFields = {
  provider: string; modelPattern: string; input: string; output: string; cacheRead: string; cacheWrite: string
}

export function usePriceForm(replacing: PricingProfile | null, onClose: () => void) {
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

  const submit = (fields: PriceFields = { provider, modelPattern, input, output, cacheRead, cacheWrite }) => {
    if (save.isPending) return
    const { provider, modelPattern, input, output, cacheRead, cacheWrite } = fields
    const nextProviderError = provider.trim() === '' ? t('pricing.requiredFields') : undefined
    const nextModelPatternError = modelPattern.trim() === '' ? t('pricing.requiredFields') : undefined
    setProviderError(nextProviderError)
    setModelPatternError(nextModelPatternError)
    if (nextProviderError || nextModelPatternError) {
      setRateErrors({})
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
      return
    }
    setRateErrors({})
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

  return { t, save, submit, provider, setProvider, modelPattern, setModelPattern, input, setInput, output, setOutput,
    cacheRead, setCacheRead, cacheWrite, setCacheWrite, providerError, setProviderError, modelPatternError,
    setModelPatternError, rateErrors, setRateErrors }
}
