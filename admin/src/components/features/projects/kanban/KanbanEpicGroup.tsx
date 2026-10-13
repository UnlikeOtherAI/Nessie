import { CSS } from '@dnd-kit/utilities'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { ReactNode } from 'react'
import type { EpicSummary } from '@nessie/schemas'
import { TaskTypeMark } from '../../../shared/TaskTypeMark'
import { Icon } from '../../../primitives/icons'
import { EpicProgressCount } from './board-epics'
import { useTicketLink } from './useTicketLink'
import { KanbanDragHandle } from './KanbanDragHandle'

/** A column's view of one epic; repeated headers open the same ticket. */
export const KanbanEpicGroup = ({
  instanceId, epic, projectId, ids, children, disabled, ready, expanded, onToggle, pulse, onOpen, onPulseEnd, dropEdge,
}: {
  instanceId: string; epic: EpicSummary; projectId: string | null; ids: string[]; children: ReactNode
  onOpen?: () => void
  onPulseEnd?: () => void
  dropEdge?: 'before' | 'after' | null
  disabled: boolean; ready: boolean; expanded: boolean; onToggle: () => void; pulse: boolean
}) => {
  const { t } = useTranslation('projects')
  const link = useTicketLink(projectId)
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } =
    useSortable({ id: instanceId, disabled })
  const title = epic.title ?? t('task.untitled')
  const open = expanded || ready
  const headerClass = 'flex min-h-9 min-w-0 flex-1 items-center gap-2 text-left text-sm font-semibold text-[color:var(--tx)]'
  const header = <>
    <TaskTypeMark type={epic.type} />
    <span className="min-w-0 flex-1 truncate">{title}</span>
    <EpicProgressCount progress={epic.progress} />
  </>
  return (
    <div
      className={`admin-card relative grid gap-1 p-2 transition-all ${ready ? 'ring-2 ring-[color:var(--accent)]' : ''} ${pulse ? 'admin-attention-pulse' : ''} ${dropEdge === 'before' ? 'border-t-2 border-t-[color:var(--accent)]' : ''} ${dropEdge === 'after' ? 'border-b-2 border-b-[color:var(--accent)]' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition: ready ? 'none' : transition,
        opacity: isDragging ? .45 : undefined }}
      onAnimationEnd={(event) => { if (event.target === event.currentTarget) onPulseEnd?.() }}
      data-kanban-epic={epic.id} data-kanban-group={instanceId}
      data-kanban-group-ready={ready ? 'true' : undefined} ref={setNodeRef}
    >
      <div className={`relative flex min-w-0 items-center gap-1 ${disabled ? '' : 'pr-12'}`}>
        <button
          aria-expanded={open} aria-label={t(open ? 'boardList.collapseNamed' : 'boardList.expandNamed', { title })}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md hover:bg-[color:var(--overlay)]"
          data-kanban-group-toggle onClick={onToggle} type="button"
        >
          <span className={`transition-transform ${open ? 'rotate-90' : ''}`}><Icon name="chevronRight" size="sm" /></span>
        </button>
        {onOpen ? (
          <button data-kanban-group-open className={headerClass} onClick={onOpen} type="button">{header}</button>
        ) : <Link data-kanban-group-open className={headerClass} {...link(epic.id)}>{header}</Link>}
        {!disabled ? <KanbanDragHandle
          attributes={attributes} listeners={listeners} setActivatorNodeRef={setActivatorNodeRef}
          label={t('ticketGrouping.reorderNamed', { title })} title={t('board.dragTask')} centered epic
        /> : null}
      </div>
      <div className="px-2 text-xs text-[color:var(--tx3)]">{t('ticketGrouping.ticketCount', { count: ids.length })}</div>
      <div className={`grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
        <div className="min-h-0 overflow-hidden" inert={!open}>
          {open ? <SortableContext items={ids} strategy={verticalListSortingStrategy}>
            <div className="mt-2 grid divide-y divide-[color:var(--sep)] border-t border-[color:var(--sep)]">{children}</div>
          </SortableContext> : null}
        </div>
      </div>
      {ready || (open && ids.length === 0) ? (
        <div className="px-2 py-1 text-xs text-[color:var(--tx3)]">{t('ticketGrouping.dropHere')}</div>
      ) : null}
    </div>
  )
}
