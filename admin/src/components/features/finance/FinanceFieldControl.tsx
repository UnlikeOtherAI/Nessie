import { FinanceInput } from './FinanceDateInput'
import type { FinanceField } from '../../../facades/finance-presentation'
import { FormField } from '../../shared/FormField'
import { Select, Textarea } from '../../shared/FormControls'

export function FinanceFieldControl<Id extends string>({ field, change, id, className, minHeight }: {
  field: FinanceField<Id>; change: (id: Id, value: string) => void; id?: string; className?: string; minHeight?: boolean
}) {
  const props = { className: minHeight ? 'min-h-11' : undefined, value: field.value, disabled: field.disabled }
  return <FormField label={field.label} id={id} error={field.error} help={field.hint}
    className={className} required={field.required}>
    {field.control === 'choice' ? <Select {...props} onChange={event => change(field.id, event.target.value)}>
      {field.options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
    </Select> : field.input === 'multiline' ? <Textarea {...props} onChange={event => change(field.id, event.target.value)} />
      : <FinanceInput {...props} type={field.input ?? (field.control === 'calendar' ? 'date' : 'text')} maxLength={field.maxLength}
        inputMode={field.control === 'decimal' ? 'decimal'
          : field.control === 'integer' ? 'numeric' : undefined}
        onChange={event => change(field.id, event.target.value)} />}
  </FormField>
}
