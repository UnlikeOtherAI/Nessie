import { useTranslation } from 'react-i18next'
import type { TableColumnKind, TableOrder } from '@nessie/schemas'
import { Select } from '../../../../shared/FormControls'
import { AddButton, RemoveButton } from '../controls'
import { sortWords } from '../sentence'

/** Something rows or groups can be sorted by: a column, or a summary's group or measure. */
export type SortOption = { key: string; name: string; kind: TableColumnKind }

export const MAX_SORTS = 3

type SortEditorProps = {
  options: readonly SortOption[]
  value: readonly TableOrder[]
  onChange: (order: TableOrder[]) => void
}

/**
 * Up to three sorts, each a column and its direction in words for its type:
 * A to Z, smallest first, oldest first.
 * docs/plans/2026-11-17-team-databases/interface.md → "Filter, Sort, Columns, Summarise"
 */
export const SortEditor = ({ onChange, options, value }: SortEditorProps) => {
  const { t } = useTranslation('tablesQuery')
  const unused = options.find((option) => !value.some((order) => order.by === option.key))
  const replace = (index: number, order: TableOrder | null) =>
    onChange(value.flatMap((current, at) => at === index ? (order ? [order] : []) : [current]))
  return (
    <div className="grid gap-2" data-testid="sort-editor">
      {value.length === 0 ? <p className="text-sm text-[color:var(--tx3)]">{t('sort.none')}</p> : null}
      {value.map((order, index) => {
        const option = options.find((candidate) => candidate.key === order.by)
        const words = sortWords(option?.kind)
        return (
          <div className="flex flex-wrap items-center gap-2" data-testid="sort-row" key={`${order.by}:${index}`}>
            <Select aria-label={t('sort.column')} className="min-w-0 flex-1 basis-40"
              onChange={(event) => replace(index, { ...order, by: event.target.value })} value={order.by}>
              {option ? null : <option value={order.by}>{order.by}</option>}
              {options.map((candidate) => <option key={candidate.key} value={candidate.key}>{candidate.name}</option>)}
            </Select>
            <Select aria-label={t('sort.direction')} className="min-w-0 flex-1 basis-36"
              onChange={(event) => replace(index, { ...order, dir: event.target.value === 'desc' ? 'desc' : 'asc' })}
              value={order.dir}>
              <option value="asc">{t(`sort.dir.${words}_asc`)}</option>
              <option value="desc">{t(`sort.dir.${words}_desc`)}</option>
            </Select>
            <RemoveButton label={t('sort.remove')} onPress={() => replace(index, null)} />
          </div>
        )
      })}
      {unused && value.length < MAX_SORTS ? (
        <div>
          <AddButton onPress={() => onChange([...value, { by: unused.key, dir: 'asc' }])}>{t('sort.add')}</AddButton>
        </div>
      ) : null}
    </div>
  )
}
