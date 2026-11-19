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

/** The box a Yes/No cell is drawn as. */
const BOX = 'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm'

/**
 * A cell's value in its type's form: a box for Yes/No — ticked for Yes, empty
 * for No and for a cell never set, so the column always shows what to press —
 * a pill for a Choice, a link for a Link or an Email, figures on the right
 * with the column's unit and decimal places, dates as the admin writes them.
 * Any other empty cell is empty.
 */
export const GridCellView = ({ column, locale, value, yesNo }: GridCellViewProps) => {
  const type = columnType(column)
  if (type === 'boolean') {
    // A ticked or empty box, as a spreadsheet's checkbox column draws it.
    if (value === true) {
      return (
        <span className={`${BOX} bg-[color:var(--sheet-cursor)] text-[color:var(--on-accent)]`}
          data-testid="yes-no-box" title={yesNo.yes}>
          <Icon name="check" size="xs" title={yesNo.yes} />
        </span>
      )
    }
    const set = value === false
    return (
      <span aria-hidden={set ? undefined : true} aria-label={set ? yesNo.no : undefined}
        className={`${BOX} border-[1.5px] border-[color:var(--sheet-header-edge)] bg-[color:var(--sheet-bg)]`}
        data-testid="yes-no-box" role={set ? 'img' : undefined} title={set ? yesNo.no : undefined} />
    )
  }
  if (value === null || value === undefined || value === '') return null
  const text = formatCell(column, value, locale, yesNo)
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
