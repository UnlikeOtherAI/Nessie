import { useState } from 'react'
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
  const save = useSavePricingProfile()
  const [provider, setProvider] = useState(replacing?.provider ?? '')
  const [modelPattern, setModelPattern] = useState(replacing?.modelPattern ?? '')
  const [input, setInput] = useState(rateText(replacing?.inputPerMillion))
  const [output, setOutput] = useState(rateText(replacing?.outputPerMillion))
  const [cacheRead, setCacheRead] = useState(rateText(replacing?.cacheReadPerMillion))
  const [cacheWrite, setCacheWrite] = useState(rateText(replacing?.cacheWritePerMillion))
  const [error, setError] = useState<string | null>(null)

  const submit = () => {
    if (provider.trim() === '' || modelPattern.trim() === '') {
      setError('Name the provider and the model, or * for every model from that provider.')
      return
    }
    const rates = {
      cacheReadPerMillion: parseRate(cacheRead),
      cacheWritePerMillion: parseRate(cacheWrite),
      inputPerMillion: parseRate(input),
      outputPerMillion: parseRate(output),
    }
    if (Object.values(rates).some((rate) => rate === 'invalid')) {
      setError('Rates are US dollars per million tokens, zero or more. Leave one empty to skip it.')
      return
    }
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
        Your price wins over the one the model service publishes, from now on. Saving a price for
        the same model again replaces it.
      </p>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <FormField help="As the ledger records it, such as openai." label="Provider" required>
          <Input mono onChange={(event) => setProvider(event.target.value)} value={provider} />
        </FormField>
        <FormField help="The exact model, or * for every model from this provider." label="Model" required>
          <Input mono onChange={(event) => setModelPattern(event.target.value)} value={modelPattern} />
        </FormField>
      </div>
      <p className="text-sm text-[color:var(--tx3)]">US dollars per million tokens.</p>
      <div className="grid gap-3 sm:grid-cols-4">
        <FormField label="Input">
          <Input inputMode="decimal" onChange={(event) => setInput(event.target.value)} value={input} />
        </FormField>
        <FormField label="Output">
          <Input inputMode="decimal" onChange={(event) => setOutput(event.target.value)} value={output} />
        </FormField>
        <FormField label="Cached input">
          <Input inputMode="decimal" onChange={(event) => setCacheRead(event.target.value)} placeholder="Input rate" value={cacheRead} />
        </FormField>
        <FormField label="Cache write">
          <Input inputMode="decimal" onChange={(event) => setCacheWrite(event.target.value)} placeholder="Input rate" value={cacheWrite} />
        </FormField>
      </div>
      <FormError>
        {error ?? (save.isError ? formErrorMessage(save.error, 'The price could not be saved.') : null)}
      </FormError>
      <FormActions>
        <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
          Cancel
        </button>
        <button className="admin-button admin-button-primary" disabled={save.isPending} type="submit">
          {save.isPending ? 'Saving…' : 'Save price'}
        </button>
      </FormActions>
    </form>
  )
}

/** Advanced › Model pricing's Add a price, and a published price's Set your own. */
export const PricingDialog = ({ onClose, open, replacing, serial }: PricingDialogProps) => (
  <Dialog onClose={onClose} open={open} size="lg" title={replacing ? 'Set your own price' : 'Add a price'}>
    <PricingForm key={serial} onClose={onClose} replacing={replacing} />
  </Dialog>
)
