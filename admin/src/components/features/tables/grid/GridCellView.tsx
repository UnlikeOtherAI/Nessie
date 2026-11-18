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
    // A ticked or empty box, as a spreadsheet's checkbox column draws it.
    return value === true ? (
      <span className="inline-flex h-4 w-4 items-center justify-center rounded-sm bg-[color:var(--sheet-cursor)]
        text-[color:var(--on-accent)]" title={text}>
        <Icon name="check" size="xs" title={text} />
      </span>
    ) : (
      <span aria-label={text} className="inline-block h-4 w-4 rounded-sm border-[1.5px]
        border-[color:var(--sheet-header-edge)] bg-[color:var(--sheet-bg)]" role="img" title={text} />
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
