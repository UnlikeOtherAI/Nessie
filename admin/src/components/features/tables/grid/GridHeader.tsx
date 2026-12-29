import { useRef, useState, type DragEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../../../primitives/icons'
import { ColumnEdgeResizer } from '../../../shared/ColumnEdgeResizer'
import { COLUMN_TYPE_ICONS, columnType, MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH, type GridColumn } from './column-types'
import { GRID_LAYERS, GUTTER_WIDTH, HEADER_HEIGHT, stickyStyle } from './grid-geometry'

type HeaderCellProps = {
  column: GridColumn
  width: number
  first: boolean
  /** The cursor is in this column: its header is lit, as a spreadsheet's is. */
  active: boolean
  canEdit: boolean
  onRename: (column: GridColumn, name: string) => void
  onMenu: (column: GridColumn, anchor: RefObject<HTMLElement | null>) => void
  onDropOn: (targetId: string, draggedId: string) => void
  onResize: (column: GridColumn, width: number, commit: boolean) => void
}

const DRAG_TYPE = 'application/x-nessie-table-column'

/** One header: the type's icon, the name (click to rename) and the caret's menu; drag to reorder, edge to resize. */
const HeaderCell = ({
  active, canEdit, column, first, onDropOn, onMenu, onRename, onResize, width,
}: HeaderCellProps) => {
  const { t } = useTranslation('tablesGrid')
  const caret = useRef<HTMLButtonElement>(null)
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState(column.name)
  const [dropping, setDropping] = useState(false)

  const finish = (save: boolean) => {
    setRenaming(false)
    const name = draft.trim()
    if (save && name && name !== column.name) onRename(column, name)
    else setDraft(column.name)
  }

  const onDragStart = (event: DragEvent<HTMLDivElement>) => {
    event.dataTransfer.setData(DRAG_TYPE, column.id)
    event.dataTransfer.effectAllowed = 'move'
  }
  const accepts = (event: DragEvent<HTMLDivElement>) => event.dataTransfer.types.includes(DRAG_TYPE)

  return (
    <div
      className={`group relative flex shrink-0 items-center gap-1.5 border-b border-r px-2.5 text-[13px]
        font-semibold ${first ? 'border-r-[color:var(--sheet-header-edge)]' : 'border-r-[color:var(--sheet-gridline)]'}
        ${active ? 'border-b-[color:var(--sheet-cursor)] bg-[color:var(--sheet-header-active)]'
          + ' text-[color:var(--sheet-header-active-ink)] shadow-[inset_0_-1px_0_var(--sheet-cursor)]'
          : 'border-b-[color:var(--sheet-header-edge)] bg-[color:var(--sheet-header-bg)]'
          + ' text-[color:var(--sheet-header-ink)]'}
        ${dropping ? 'shadow-[inset_2px_0_0_var(--sheet-cursor)]' : ''}`}
      data-column-key={column.key}
      draggable={canEdit && !renaming}
      onDragLeave={() => setDropping(false)}
      onDragOver={(event) => { if (accepts(event)) { event.preventDefault(); setDropping(true) } }}
      onDragStart={onDragStart}
      onDrop={(event) => {
        setDropping(false)
        const dragged = event.dataTransfer.getData(DRAG_TYPE)
        if (dragged && dragged !== column.id) onDropOn(column.id, dragged)
      }}
      role="columnheader"
      style={{ width, height: HEADER_HEIGHT, ...(first ? stickyStyle(GUTTER_WIDTH, 'header') : {}) }}
    >
      <span className="shrink-0 text-[color:var(--sheet-ink-muted)]">
        <Icon name={COLUMN_TYPE_ICONS[columnType(column)]} size="sm" />
      </span>
      {renaming ? (
        <input aria-label={t('header.rename', { name: column.name })} autoFocus
          className="h-7 min-w-0 flex-1 rounded-[var(--radius-sm)] border border-[color:var(--sheet-cursor)]
            bg-[color:var(--sheet-bg)] px-1.5 text-[13px] font-normal text-[color:var(--sheet-ink)] outline-none"
          maxLength={200} onBlur={() => finish(true)} onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') { event.preventDefault(); finish(true) }
            if (event.key === 'Escape') { event.preventDefault(); finish(false) }
          }}
          value={draft} />
      ) : (
        <button className="min-w-0 flex-1 truncate text-left" disabled={!canEdit}
          onClick={() => { setDraft(column.name); setRenaming(true) }} title={column.name} type="button">
          {column.name}
        </button>
      )}
      <button aria-haspopup="menu" aria-label={t('header.menu', { name: column.name })}
        className="-mr-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--radius-sm)]
          text-[color:var(--sheet-ink-muted)] opacity-70 hover:bg-[color:var(--sheet-header-hover)]
          hover:text-[color:var(--sheet-ink)] hover:opacity-100 group-hover:opacity-100"
        onClick={() => onMenu(column, caret)} ref={caret} type="button">
        <Icon name="chevronDown" size="xs" />
      </button>
      <ColumnEdgeResizer edge="end" label={t('header.resize', { name: column.name })} max={MAX_COLUMN_WIDTH}
        min={MIN_COLUMN_WIDTH} onResize={(next, commit) => onResize(column, next, commit)} width={width} />
    </div>
  )
}

type GridHeaderProps = {
  columns: readonly GridColumn[]
  widthOf: (column: GridColumn) => number
  canEdit: boolean
  /** The column the cursor is in, whose header is lit. */
  activeCol: number | null
  /** The gutter's tick: every row showing, none, or some. */
  allSelected: boolean | 'mixed'
  canSelect: boolean
  onSelectAll: (checked: boolean) => void
  onRename: (column: GridColumn, name: string) => void
  onMenu: (column: GridColumn, anchor: RefObject<HTMLElement | null>) => void
  onReorder: (targetId: string, draggedId: string) => void
  onResize: (column: GridColumn, width: number, commit: boolean) => void
  onAddColumn: () => void
}

/**
 * The header that stays at the top: the gutter's tick for every row, one
 * header per column, then **+** to add a column.
 * docs/plans/2026-11-17-team-databases/interface.md → "The grid"
 */
export const GridHeader = (props: GridHeaderProps) => {
  const { t } = useTranslation('tablesGrid')
  const { activeCol, allSelected, canEdit, columns, onAddColumn, onSelectAll, widthOf } = props
  return (
    <div className="sticky top-0 flex w-max min-w-full" role="row" style={{ zIndex: GRID_LAYERS.header }}>
      <div className="flex shrink-0 items-center justify-center border-b border-r
        border-[color:var(--sheet-header-edge)] bg-[color:var(--sheet-header-bg)]"
        style={{ width: GUTTER_WIDTH, height: HEADER_HEIGHT, ...stickyStyle(0, 'header') }}>
        {canEdit ? (
          <input aria-checked={allSelected === 'mixed' ? 'mixed' : allSelected} aria-label={t('selection.all')}
            checked={allSelected === true} className="h-4 w-4 accent-[var(--accent)]" disabled={!props.canSelect}
            onChange={(event) => onSelectAll(event.target.checked)}
            ref={(element) => { if (element) element.indeterminate = allSelected === 'mixed' }} type="checkbox" />
        ) : null}
      </div>
      {columns.map((column, index) => (
        <HeaderCell active={activeCol === index} canEdit={canEdit} column={column} first={index === 0} key={column.id}
          onDropOn={props.onReorder}
          onMenu={props.onMenu} onRename={props.onRename} onResize={props.onResize} width={widthOf(column)} />
      ))}
      {canEdit ? (
        <div className="flex shrink-0 items-center border-b border-r border-b-[color:var(--sheet-header-edge)]
          border-r-[color:var(--sheet-gridline)] bg-[color:var(--sheet-header-bg)] px-1"
          style={{ height: HEADER_HEIGHT }}>
          <button aria-label={t('header.addColumn')} className="inline-flex h-7 w-7 items-center justify-center
            rounded-[var(--radius-sm)] text-[color:var(--sheet-ink-muted)] hover:bg-[color:var(--sheet-header-hover)]
            hover:text-[color:var(--sheet-ink)]" onClick={onAddColumn}
            title={t('header.addColumn')} type="button">
            <Icon name="plus" size="sm" />
          </button>
        </div>
      ) : null}
      <div className="flex-1 border-b border-[color:var(--sheet-header-edge)] bg-[color:var(--sheet-header-bg)]" />
    </div>
  )
}
