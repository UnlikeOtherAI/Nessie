import type { TableCellValue } from '@nessie/schemas'
import { Icon } from '../../../primitives/icons'
import { Pill } from '../../../primitives/Pill'
import { formatCell, linkHref } from './cell-format'
import { columnType, isNumericType, type GridColumn } from './column-types'

type GridCellViewProps = {
  column: GridColumn
  value: TableCellValue | undefined
  locale: string
  yesNo: { yes: string; no: string }
}

/**
 * A cell's value in its type's form: a tick for Yes, a pill for a Choice, a
 * link for a Link or an Email, figures on the right with the column's unit
 * and decimal places, dates as the admin writes them. An empty cell is empty.
 */
export const GridCellView = ({ column, locale, value, yesNo }: GridCellViewProps) => {
  const type = columnType(column)
  if (value === null || value === undefined || value === '') return null
  const text = formatCell(column, value, locale, yesNo)
  if (type === 'boolean') {
    return value === true ? (
      <span className="inline-flex text-[color:var(--accent)]" title={text}>
        <Icon name="check" size="sm" title={text} />
      </span>
    ) : (
      <span aria-label={text} className="inline-block h-3.5 w-3.5 rounded-[var(--radius-sm)] border
        border-[color:var(--border-strong)]" role="img" />
    )
  }
  if (type === 'enum') return <Pill radius="chip" size="sm" tone="muted">{text}</Pill>
  if (type === 'email' || type === 'url') {
    const href = type === 'email' ? `mailto:${String(value)}` : linkHref(String(value))
    return (
      <a className="truncate text-[color:var(--lnk)] underline-offset-2 hover:underline" href={href}
        onClick={(event) => event.stopPropagation()} rel="noreferrer" target={type === 'url' ? '_blank' : undefined}>
        {text}
      </a>
    )
  }
  const firstLine = type === 'multiline' ? text.split('\n')[0] ?? '' : text
  return (
    <span className={`block truncate ${isNumericType(type) ? 'text-right tabular-nums' : ''}`} title={text}>
      {firstLine}
    </span>
  )
}
