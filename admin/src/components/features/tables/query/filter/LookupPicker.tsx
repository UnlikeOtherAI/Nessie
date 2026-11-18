import { Trans, useTranslation } from 'react-i18next'
import { Select } from '../../../../shared/FormControls'
import { useTable } from '../../api'
import { liveColumns } from '../../grid/column-types'
import type { Condition } from '../conditions'
import type { QueryField } from '../fields'
import { useOtherTables } from '../useOtherTables'

type LookupPickerProps = {
  condition: Condition
  field: QueryField
  onChange: (condition: Condition) => void
  tableId: string
}

/**
 * "is in another table's column": which table, and which of its columns of
 * the same type. Once chosen it reads "Email in Protected accounts".
 */
export const LookupPicker = ({ condition, field, onChange, tableId }: LookupPickerProps) => {
  const { t } = useTranslation('tablesQuery')
  const tables = useOtherTables(tableId)
  const chosen = tables.find((table) => table.key === condition.lookup?.table) ?? null
  const other = useTable(chosen?.id)
  const columns = other.data ? liveColumns(other.data.columns).filter((column) => column.kind === field.kind) : []

  const pickTable = (key: string) => {
    if (!key) { onChange({ ...condition, lookup: null }); return }
    // The same column name in the other table is the usual pairing; otherwise the person picks.
    onChange({ ...condition, lookup: { table: key, column: field.key } })
  }

  if (tables.length === 0) return <p className="py-2 text-sm text-[color:var(--tx3)]">{t('filter.noOtherTables')}</p>
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        <Select aria-label={t('filter.otherTable')} className="min-w-0 flex-1 basis-36"
          onChange={(event) => pickTable(event.target.value)} value={condition.lookup?.table ?? ''}>
          <option value="">{t('filter.chooseTable')}</option>
          {tables.map((table) => <option key={table.id} value={table.key}>{table.name}</option>)}
        </Select>
        {chosen && condition.lookup ? (
          <Select aria-label={t('filter.otherColumn')} className="min-w-0 flex-1 basis-36"
            onChange={(event) => condition.lookup && onChange({ ...condition,
              lookup: { table: condition.lookup.table, column: event.target.value } })}
            value={condition.lookup.column}>
            {columns.some((column) => column.key === condition.lookup?.column) ? null
              : <option disabled value={condition.lookup.column}>{t('filter.chooseColumn')}</option>}
            {columns.map((column) => <option key={column.id} value={column.key}>{column.name}</option>)}
          </Select>
        ) : null}
      </div>
      {chosen ? (
        <p className="text-sm text-[color:var(--tx2)]" data-testid="filter-lookup-reads">
          <Trans components={{ strong: <strong className="text-[color:var(--tx)]" /> }} i18nKey="filter.lookupReads"
            ns="tablesQuery" values={{ table: chosen.name,
              column: columns.find((column) => column.key === condition.lookup?.column)?.name ?? field.name }} />
        </p>
      ) : null}
    </div>
  )
}
