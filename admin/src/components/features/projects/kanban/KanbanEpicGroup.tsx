import { CSS } from '@dnd-kit/utilities'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { ReactNode } from 'react'
import type { BoardEpicDisplayRecord } from '@nessie/schemas'
import { TaskTypeMark } from '../../../shared/TaskTypeMark'
import { Icon } from '../../../primitives/icons'
import { EpicProgressCount, useEpicTitle } from './board-epics'
import { epicGroupCountSummary } from './kanban-groups'
import { useTicketLink } from './useTicketLink'
import { KanbanDragGrip, KanbanDragHandle } from './KanbanDragHandle'

const HEADER_CLASS = 'flex min-h-9 min-w-0 flex-1 items-center gap-2 text-left text-sm font-semibold text-[color:var(--tx)]'

const EpicHeading = ({ epic }: { epic: BoardEpicDisplayRecord }) => {
  const title = useEpicTitle()(epic)
  return <>
    <TaskTypeMark type={epic.type} />
    <span className="min-w-0 flex-1 truncate">{title}</span>
    <EpicProgressCount progress={epic.progress} />
  </>
}

const EpicContents = ({
  header,
  toggle,
  grip,
  count,
  totalChildren,
  visibleAcrossBoard,
  filtered,
  open,
  children,
}: {
  header: ReactNode
  toggle: ReactNode
  grip?: ReactNode
  count: number
  totalChildren: number
  visibleAcrossBoard: number
  filtered: boolean
  open: boolean
  children: ReactNode
}) => {
  const { t } = useTranslation('projects')
  const summary = epicGroupCountSummary({
    visibleCount: count,
    totalChildren,
    visibleAcrossBoard,
    filtered,
  })
  const subtitle = summary.kind === 'hiddenByFilter'
    ? t('ticketGrouping.hiddenByFilter', { count: summary.hidden })
    : summary.kind === 'matchingAndHidden'
      ? `${t('ticketGrouping.matchingTicketCount', { count: summary.visible })} · ${t('ticketGrouping.hiddenByFilter', { count: summary.hidden })}`
      : t('ticketGrouping.ticketCount', { count: summary.count })
  return <>
    <div className={`relative flex min-w-0 items-center gap-1 ${grip ? 'pr-12' : ''}`}>
      {toggle}{header}{grip}
    </div>
    <div className="px-2 text-xs text-[color:var(--tx3)]">{subtitle}</div>
    <div className={`grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
      <div className="min-h-0 overflow-hidden" inert={!open}>
        {open ? <div className="mt-2 grid divide-y divide-[color:var(--sep)] border-t border-[color:var(--sep)]">{children}</div> : null}
      </div>
    </div>
    {open && summary.showDropHint ? <div className="px-2 py-1 text-xs text-[color:var(--tx3)]">{t('ticketGrouping.dropHere')}</div> : null}
  </>
}

/** A moving epic keeps its header and visible children, without sortable registrations. */
export const KanbanEpicPreview = ({
  epic,
  count,
  visibleAcrossBoard = count,
  filtered = false,
  open,
  children,
  headerAsButton,
}: {
  epic: BoardEpicDisplayRecord
  count: number
  visibleAcrossBoard?: number
  filtered?: boolean
  open: boolean
  children: ReactNode
  headerAsButton: boolean
}) => (
  <div aria-hidden inert className="admin-card relative grid gap-1 p-2 shadow-lg" data-kanban-drag-preview={epic.id}>
    <EpicContents
      count={count}
      filtered={filtered}
      open={open}
      totalChildren={epic.progress.total}
      visibleAcrossBoard={visibleAcrossBoard}
      header={headerAsButton
        ? <button className={HEADER_CLASS} tabIndex={-1} type="button"><EpicHeading epic={epic} /></button>
        : <span className={HEADER_CLASS}><EpicHeading epic={epic} /></span>}
      toggle={<span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md">
        <span className={open ? 'rotate-90' : ''}><Icon name="chevronRight" size="sm" /></span>
      </span>}
      grip={<KanbanDragGrip centered />}
    >{children}</EpicContents>
  </div>
)

/** A column's view of one epic; repeated headers open the same ticket. */
export const KanbanEpicGroup = ({
  instanceId,
  epic,
  projectId,
  ids,
  visibleAcrossBoard = ids.length,
  filtered = false,
  children,
  disabled,
  ready,
  expanded,
  onToggle,
  pulse,
  onOpen,
  onPulseEnd,
  dropEdge,
}: {
  instanceId: string
  epic: BoardEpicDisplayRecord
  projectId: string | null
  ids: string[]
  visibleAcrossBoard?: number
  filtered?: boolean
  children: ReactNode
  onOpen?: () => void
  onPulseEnd?: () => void
  dropEdge?: 'before' | 'after' | null
  disabled: boolean
  ready: boolean
  expanded: boolean
  onToggle: () => void
  pulse: boolean
}) => {
  const { t } = useTranslation('projects')
  const link = useTicketLink(projectId)
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } =
    useSortable({ id: instanceId, disabled })
  const title = useEpicTitle()(epic)
  const open = expanded || ready
  const header = <EpicHeading epic={epic} />
  return (
    <div
      className={`admin-card relative grid gap-1 p-2 transition-all ${ready ? 'ring-2 ring-[color:var(--accent)]' : ''} ${pulse ? 'admin-attention-pulse' : ''} ${dropEdge === 'before' ? 'border-t-2 border-t-[color:var(--accent)]' : ''} ${dropEdge === 'after' ? 'border-b-2 border-b-[color:var(--accent)]' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition: ready ? 'none' : transition,
        opacity: isDragging ? .45 : undefined }}
      onAnimationEnd={(event) => { if (event.target === event.currentTarget) onPulseEnd?.() }}
      data-kanban-epic={epic.id} data-kanban-group={instanceId}
      data-kanban-group-ready={ready ? 'true' : undefined} ref={setNodeRef}
    >
      <EpicContents
        count={ids.length}
        filtered={filtered}
        open={open}
        totalChildren={epic.progress.total}
        visibleAcrossBoard={visibleAcrossBoard}
        toggle={<button
          aria-expanded={open} aria-label={t(open ? 'boardList.collapseNamed' : 'boardList.expandNamed', { title })}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md hover:bg-[color:var(--overlay)]"
          data-kanban-group-toggle onClick={onToggle} type="button"
        >
          <span className={`transition-transform ${open ? 'rotate-90' : ''}`}><Icon name="chevronRight" size="sm" /></span>
        </button>}
        header={onOpen ? (
          <button data-kanban-group-open className={HEADER_CLASS} onClick={onOpen} type="button">{header}</button>
        ) : <Link data-kanban-group-open className={HEADER_CLASS} {...link(epic.id)}>{header}</Link>}
        grip={!disabled ? <KanbanDragHandle
          attributes={attributes} listeners={listeners} setActivatorNodeRef={setActivatorNodeRef}
          label={t('ticketGrouping.reorderNamed', { title })} title={t('board.dragTask')} centered epic
        /> : null}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>{children}</SortableContext>
      </EpicContents>
    </div>
  )
}
