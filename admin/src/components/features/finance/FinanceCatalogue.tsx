import { FinanceInput } from './FinanceDateInput'
import type { FinanceFactGroup, FinanceFormField } from '../../../lib/interface/catalogue.generated'
import { FormField } from '../../shared/FormField'
import { Select, Textarea } from '../../shared/FormControls'

/** Shared web renderers for translated values and basic catalogue controls. */
export function FinanceFacts({ group }: { group: FinanceFactGroup }) {
  return <dl className="grid min-w-0 gap-3 sm:grid-cols-2">
    {group.facts.map(({ label, value }) => <div className="min-w-0" key={label}>
      <dt className="text-sm text-[color:var(--tx2)]">{label}</dt>
      <dd className="whitespace-pre-wrap break-words">{value}</dd>
    </div>)}
  </dl>
}

export function FinanceCatalogueField({ field, disabled, choose, maxLength, onChange }: {
  field: FinanceFormField; disabled?: boolean; choose?: string; maxLength?: number; onChange: (value: string) => void;
}) {
  const props = { className: 'min-h-11', disabled, required: field.required, value: field.value,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      onChange(event.target.value) }
  return <FormField label={field.label} help={field.hint} required={field.required}>
    {field.control === 'choice' ? <Select {...props}>
      {choose ? <option value="">{choose}</option> : null}
      {field.options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
    </Select> : field.control === 'statement' ? <Textarea {...props} rows={4} maxLength={maxLength} />
      : <FinanceInput {...props} type={field.control === 'calendar' ? 'date' : field.control === 'integer' ? 'number' : 'text'}
        inputMode={field.control === 'decimal' ? 'decimal' : undefined} maxLength={maxLength} />}
  </FormField>
}
