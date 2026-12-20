import type { TableCellValue } from '@nessie/schemas'
import { Icon } from '../../../primitives/icons'
import { Pill } from '../../../primitives/Pill'
import { formatCell, linkHref } from './cell-format'
import { columnType, isNumericType, type GridColumn } from './column-types'

type GridCellViewProps = {
  canEdit?: boolean
  column: GridColumn
  value: TableCellValue | undefined
  locale: string
  onToggleBoolean?: () => void
  yesNo: { yes: string; no: string }
}

/** The box a Yes/No cell is drawn as. */
const BOX = 'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm p-0'

/**
 * A cell's value in its type's form: a box for Yes/No — ticked for Yes, empty
 * for No and for a cell never set, so the column always shows what to press —
 * a pill for a Choice, a link for a Link or an Email, figures on the right
 * with the column's unit and decimal places, dates as the admin writes them.
 * Any other empty cell is empty.
 */
export const GridCellView = ({
  canEdit = false, column, locale, onToggleBoolean, value, yesNo,
}: GridCellViewProps) => {
  const type = columnType(column)
  if (type === 'boolean') {
    const checked = value === true
    const set = value === false
    const label = column.name || (checked ? yesNo.yes : yesNo.no)
    return (
      <button
        aria-checked={checked}
        aria-label={label}
        className={`${BOX} ${checked
          ? 'border-0 bg-[color:var(--sheet-cursor)] text-[color:var(--on-accent)]'
          : 'border-[1.5px] border-[color:var(--sheet-header-edge)] bg-[color:var(--sheet-bg)]'} ${
          canEdit ? 'cursor-pointer' : 'cursor-default'}`}
        data-testid="yes-no-box"
        disabled={!canEdit}
        onClick={(event) => {
          if (!canEdit || !onToggleBoolean || event.shiftKey) return
          event.stopPropagation()
          onToggleBoolean()
        }}
        onDoubleClick={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.preventDefault()}
        role="checkbox"
        tabIndex={-1}
        title={checked ? yesNo.yes : set ? yesNo.no : undefined}
        type="button"
      >
        {checked ? <Icon name="check" size="xs" /> : null}
      </button>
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
