import { useTranslation } from 'react-i18next'
import { Checkbox } from '../../../../primitives/Checkbox'
import { Select } from '../../../../shared/FormControls'
import { hasValueEditor, newCondition, opsFor, withOp, type Condition, type ConditionOp } from '../conditions'
import { pickableFields, type QueryField } from '../fields'
import { RemoveButton } from '../controls'
import { ConditionValue } from './ConditionValue'

type ConditionRowProps = {
  condition: Condition
  fields: ReadonlyMap<string, QueryField>
  onChange: (condition: Condition) => void
  onRemove: () => void
  tableId: string
}

/** Operators whose text is compared, so Match capitals means something. */
const CAPITALS: ReadonlySet<ConditionOp> = new Set(['is', 'isNot', 'contains', 'startsWith', 'inTable', 'notInTable'])

/**
 * One condition: a column, an operator in words for its type, and a value in
 * that type's editor; Match capitals for text.
 */
export const ConditionRow = ({ condition, fields, onChange, onRemove, tableId }: ConditionRowProps) => {
  const { t } = useTranslation('tablesQuery')
  const field = fields.get(condition.field)
  const choices = pickableFields(fields)
  const offered = field && field.reserved ? [field, ...choices] : choices
  if (!field) return null
  const valued = hasValueEditor(condition.op, field)
  return (
    <div className="flex flex-wrap items-start gap-2" data-testid="filter-condition">
      <Select aria-label={t('filter.column')} className="w-full min-w-0 sm:w-40" onChange={(event) => {
        const next = fields.get(event.target.value)
        if (next) onChange({ ...newCondition(next), id: condition.id })
      }} value={condition.field}>
        {offered.map((candidate) => <option key={candidate.key} value={candidate.key}>{candidate.name}</option>)}
      </Select>
      {/* With nothing to compare with ("is yes"), the operator shares its line with the remove button. The width
          sits on a wrapper because the shared select always fills its container. */}
      <div className={valued ? 'w-full min-w-0 sm:w-44' : 'min-w-0 flex-1'}>
        <Select aria-label={t('filter.operator')} className="w-full min-w-0"
          onChange={(event) => onChange(withOp(condition, event.target.value as ConditionOp))} value={condition.op}>
          {opsFor(field).map((op) => <option key={op} value={op}>{t(`filter.op.${op}`)}</option>)}
        </Select>
      </div>
      {valued ? (
        <div className="min-w-0 flex-1 basis-48">
          <ConditionValue condition={condition} field={field} onChange={onChange} tableId={tableId} />
        </div>
      ) : null}
      <RemoveButton label={t('filter.remove')} onPress={onRemove} />
      {field.kind === 'text' && CAPITALS.has(condition.op) ? (
        <div className="w-full">
          <Checkbox checked={condition.matchCapitals} label={t('filter.matchCapitals')}
            onChange={(matchCapitals) => onChange({ ...condition, matchCapitals })} target="touch" />
        </div>
      ) : null}
    </div>
  )
}
