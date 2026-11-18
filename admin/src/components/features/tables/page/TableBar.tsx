import { useRef, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableDetailResponse } from '@nessie/schemas'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import { Icon, type IconName } from '../../../primitives/icons'
import { ContextMenu } from '../../../overlays/ContextMenu'
import { Popover } from '../../../overlays/Popover'
import type { ContextMenuAnchor } from '../../../overlays/useContextMenu'
import { CatalogueSearchInput } from '../../../shared/catalogue/CatalogueSearchInput'
import { formatCount } from '../present'
import { TableBarPopoverSlot } from '../query/TableBarPopoverSlot'
import type { TableBarPopover, TableQueryState } from '../useTableQueryState'

type TableBarProps = {
  detail: TableDetailResponse
  state: TableQueryState
  /** Export these rows, beside the count while a filter, search, sort or summary is on. */
  onExport: () => void
}

type BarButtonProps = {
  buttonRef: RefObject<HTMLButtonElement | null>
  children: ReactNode
  icon: IconName
  onPress: () => void
  pressed: boolean
}

const BarButton = ({ buttonRef, children, icon, onPress, pressed }: BarButtonProps) => (
  <button aria-expanded={pressed} aria-haspopup="dialog"
    className="admin-button admin-button-secondary inline-flex items-center gap-1.5"
    onClick={onPress} ref={buttonRef} type="button">
    <Icon name={icon} size="sm" />
    {children}
  </button>
)

/** "312 of 4,340 rows", "4,340 rows", or "14 groups" while a summary shows. */
export const useTableCount = (detail: TableDetailResponse, state: TableQueryState): string => {
  const { t } = useTranslation('tables')
  const total = detail.table.rowCount
  if (state.parts.summary) {
    const groups = state.result?.mode === 'aggregate' ? state.result.total : null
    return groups === null ? '' : t('bar.groups', { count: groups, formatted: formatCount(groups) })
  }
  if (state.narrowed && state.result?.mode === 'records') {
    return t('bar.rowsOf', { count: total, formatted: formatCount(total), shown: formatCount(state.result.total) })
  }
  return t('bar.rows', { count: total, formatted: formatCount(total) })
}

/** Search this table: as the person types, rows where any text column contains it, combined with the filter. */
export const TableSearchField = ({ className = '', state }: { className?: string; state: TableQueryState }) => {
  const { t } = useTranslation('tables')
  return (
    <div className={className}>
      <CatalogueSearchInput ariaLabel={t('bar.search')} clearLabel={t('bar.clearSearch')} onChange={state.setSearch}
        placeholder={t('bar.search')} testIdPrefix="table" value={state.parts.search} />
    </div>
  )
}

/**
 * Filter, Sort, Columns and Summarise, each opening a popover anchored to its
 * own button; Save as a view while something is set; then the search and the
 * count. On a phone Columns and Summarise sit behind one ⋯ and the search is
 * drawn above the bar, beside Ask a question.
 * docs/plans/2026-11-17-team-databases/interface.md → "3. A table" and "Phones"
 */
export const TableBar = ({ detail, onExport, state }: TableBarProps) => {
  const { t } = useTranslation('tables')
  const { t: transfer } = useTranslation('tablesTransfer')
  const phone = useNavigationLayout() === 'single'
  const anchors = {
    filter: useRef<HTMLButtonElement>(null),
    sort: useRef<HTMLButtonElement>(null),
    columns: useRef<HTMLButtonElement>(null),
    summarise: useRef<HTMLButtonElement>(null),
    saveView: useRef<HTMLButtonElement>(null),
  }
  const moreRef = useRef<HTMLButtonElement>(null)
  const [more, setMore] = useState<ContextMenuAnchor | null>(null)
  // A popover opened from the phone's ⋯ hangs off the ⋯, which is the button on screen there.
  const [fromMore, setFromMore] = useState(false)
  const count = useTableCount(detail, state)
  const open = state.openPopover
  const toggle = (popover: TableBarPopover) => {
    setFromMore(false)
    state.setOpenPopover(open === popover ? null : popover)
  }
  const anchor = open && fromMore ? moreRef : open ? anchors[open] : moreRef

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2" data-testid="table-bar">
      <BarButton buttonRef={anchors.filter} icon="filter" onPress={() => toggle('filter')} pressed={open === 'filter'}>
        {state.conditionCount > 0 ? t('bar.filterCount', { count: state.conditionCount }) : t('bar.filter')}
      </BarButton>
      <BarButton buttonRef={anchors.sort} icon="arrowDownWideNarrow" onPress={() => toggle('sort')}
        pressed={open === 'sort'}>
        {t('bar.sort')}
      </BarButton>
      {/* `.admin-button` sets its own display outside Tailwind's layers, so a phone's bar is chosen here, not by
          a `hidden` class the button would override. */}
      {phone ? (
        <button aria-label={t('bar.more')} className="admin-button admin-button-secondary inline-flex items-center"
          onClick={() => setMore({ kind: 'element', ref: moreRef })} ref={moreRef} type="button">
          <Icon name="ellipsis" size="sm" />
        </button>
      ) : (
        <>
          <BarButton buttonRef={anchors.columns} icon="columns" onPress={() => toggle('columns')}
            pressed={open === 'columns'}>
            {t('bar.columns')}
          </BarButton>
          <BarButton buttonRef={anchors.summarise} icon="pieChart" onPress={() => toggle('summarise')}
            pressed={open === 'summarise'}>
            {t('bar.summarise')}
          </BarButton>
        </>
      )}
      {state.refined ? (
        <button aria-expanded={open === 'saveView'} className="admin-button admin-button-tinted inline-flex items-center
          gap-1.5" onClick={() => toggle('saveView')} ref={anchors.saveView} type="button">
          <Icon name="bookmark" size="sm" />
          {t('bar.saveView')}
        </button>
      ) : null}
      <div className="ml-auto flex min-w-0 items-center gap-3">
        {phone ? null : <TableSearchField className="w-56" state={state} />}
        <span aria-live="polite" className="whitespace-nowrap text-sm tabular-nums text-[color:var(--tx2)]"
          data-testid="table-count">
          {count}
        </span>
        {state.refined || state.narrowed ? (
          <button className="admin-button admin-button-secondary inline-flex items-center gap-1.5" onClick={onExport}
            type="button">
            <Icon name="download" size="sm" />
            {transfer('export.theseRows')}
          </button>
        ) : null}
      </div>
      <ContextMenu
        anchor={more}
        items={[
          { iconName: 'columns', id: 'columns', kind: 'item', label: t('bar.columns'),
            onSelect: () => { setFromMore(true); state.setOpenPopover('columns') } },
          { iconName: 'pieChart', id: 'summarise', kind: 'item', label: t('bar.summarise'),
            onSelect: () => { setFromMore(true); state.setOpenPopover('summarise') } },
        ]}
        label={t('bar.more')}
        onClose={() => setMore(null)}
        returnFocusRef={moreRef}
      />
      <Popover anchorRef={anchor} label={open ? t(`bar.popover.${open}`) : t('bar.more')}
        onClose={() => state.setOpenPopover(null)} open={open !== null} placement="bottom-start">
        {open ? <TableBarPopoverSlot detail={detail} onClose={() => state.setOpenPopover(null)} popover={open}
          state={state} /> : null}
      </Popover>
    </div>
  )
}
