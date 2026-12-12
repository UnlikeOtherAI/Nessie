import { FinanceInput } from '../FinanceDateInput'
import type { FormEvent, ReactNode } from 'react'
import type { FinanceFormModel } from '../../../../lib/interface/catalogue.generated'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'

export function ReportingForm({ model, onChange, onSubmit, blank, busy, locked = [], children }: {
  model: FinanceFormModel
  onChange: (id: string, value: string) => void
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void
  blank: string
  busy: boolean
  locked?: string[]
  children?: ReactNode
}) {
  return <form onSubmit={onSubmit} className="grid max-w-3xl gap-3">
    <fieldset disabled={busy || !onSubmit} className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
      <legend className="sr-only">{model.title}</legend>
      {model.fields.map(field => <FormField key={field.id} label={field.label} required={field.required}
        help={field.hint} className={field.id === 'source' ? 'sm:col-span-2' : undefined}>
        {field.control === 'choice' ? <Select value={field.value} required={field.required}
          disabled={locked.includes(field.id)} onChange={event => onChange(field.id, event.target.value)}>
          {!field.value && !field.options.some(option => !option.id) && <option value="">{blank}</option>}
          {field.options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
        </Select> : <FinanceInput value={field.value} onChange={event => onChange(field.id, event.target.value)}
          required={field.required} readOnly={locked.includes(field.id)} type={field.control === 'calendar' ? 'date' : 'text'}
          inputMode={field.control === 'decimal' ? 'decimal' : undefined}
          maxLength={field.id === 'source' ? 240 : field.id === 'rate' ? 23 : undefined} />}
      </FormField>)}
    </fieldset>
    {onSubmit && <button type="submit" disabled={busy} className="admin-button admin-button-primary justify-self-start">
      {model.submitLabel}
    </button>}
    {children}
  </form>
}
