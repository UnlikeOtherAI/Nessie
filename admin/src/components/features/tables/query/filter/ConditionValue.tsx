import { useTranslation } from 'react-i18next'
import { Checkbox } from '../../../../primitives/Checkbox'
import { Input, Select } from '../../../../shared/FormControls'
import type { Condition } from '../conditions'
import type { QueryField } from '../fields'
import { LookupPicker } from './LookupPicker'

type ConditionValueProps = {
  condition: Condition
  field: QueryField
  onChange: (condition: Condition) => void
  tableId: string
}

/** The editor one typed value is entered in: the column type's own field. */
const ValueInput = ({ field, label, onChange, value }: {
  field: QueryField; label: string; onChange: (value: string) => void; value: string
}) => {
  const { t } = useTranslation('tablesQuery')
  if (field.kind === 'enum' && field.column.kind === 'enum') {
    return (
      <Select aria-label={label} className="w-full" onChange={(event) => onChange(event.target.value)} value={value}>
        <option disabled value="">{t('filter.choose')}</option>
        {field.column.options.choices.map((choice) => (
          <option key={choice.code} value={choice.code}>{choice.label}</option>
        ))}
      </Select>
    )
  }
  const type = field.kind === 'date' ? 'date' : field.kind === 'instant' ? 'datetime-local' : 'text'
  const numeric = field.kind === 'integer' || field.kind === 'decimal'
  return (
    <Input aria-label={label} autoComplete="off" className="w-full" inputMode={numeric ? 'decimal' : undefined}
      onChange={(event) => onChange(event.target.value)} type={type} value={value} />
  )
}

/**
 * What a condition compares with, in the editor its operator needs: one value,
 * two for "between", the choices for "is any of", a number of days, or
 * another table's column. Operators that need nothing show nothing.
 */
export const ConditionValue = ({ condition, field, onChange, tableId }: ConditionValueProps) => {
  const { t } = useTranslation('tablesQuery')
  switch (condition.op) {
    case 'between':
      return (
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1 basis-28">
            <ValueInput field={field} label={t('filter.from')} onChange={(value) => onChange({ ...condition, value })}
              value={condition.value} />
          </div>
          <span className="text-sm text-[color:var(--tx2)]">{t('filter.and')}</span>
          <div className="min-w-0 flex-1 basis-28">
            <ValueInput field={field} label={t('filter.to')} onChange={(to) => onChange({ ...condition, to })}
              value={condition.to} />
          </div>
        </div>
      )
    case 'is': case 'isNot': case 'contains': case 'startsWith':
    case 'moreThan': case 'atLeast': case 'lessThan': case 'atMost':
      return (
        <ValueInput field={field} label={t('filter.value')} onChange={(value) => onChange({ ...condition, value })}
          value={condition.value} />
      )
    case 'isAnyOf':
      return field.column.kind === 'enum' ? (
        <fieldset className="grid gap-0.5">
          <legend className="sr-only">{t('filter.value')}</legend>
          {field.column.options.choices.map((choice) => (
            <Checkbox checked={condition.values.includes(choice.code)} key={choice.code} label={choice.label}
              onChange={(checked) => onChange({ ...condition, values: checked
                ? [...condition.values, choice.code] : condition.values.filter((code) => code !== choice.code) })}
              target="touch" />
          ))}
        </fieldset>
      ) : null
    case 'inLast': {
      const amount = Number(condition.amount)
      return (
        <div className="flex items-center gap-2">
          <Input aria-label={t('filter.amount')} autoComplete="off" className="w-24" inputMode="numeric" min={1}
            onChange={(event) => onChange({ ...condition, amount: event.target.value })} type="number"
            value={condition.amount} />
          <span className="text-sm text-[color:var(--tx2)]">
            {t('filter.days', { count: Number.isFinite(amount) && amount > 0 ? amount : 2 })}
          </span>
        </div>
      )
    }
    case 'inTable': case 'notInTable':
      return <LookupPicker condition={condition} field={field} onChange={onChange} tableId={tableId} />
    default:
      return null
  }
}
