import { useDroppable } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import type { ReactNode } from 'react'

type KanbanColumnProps = {
  columnId: string
  label: string
  dot: string
  count: number
  children: ReactNode
  headerAction?: ReactNode
  /** A read-only line under the header — "Agent workflow: CTO" — for everyone. */
  headerBadge?: ReactNode
  // Ordered task ids in this column — the SortableContext items for reordering.
  itemIds: string[]
  /** One-line tickets sit closer together than full cards. */
  dense?: boolean
  /**
   * Whether a dragged card may be dropped here. The Archived column is drawn
   * by the board but is not one of its columns — there is nothing behind it to
   * place a ticket in — so it reads as a column and refuses the drop.
   */
  droppable?: boolean
  previewSorting?: boolean
  invalidTarget?: boolean
  invalidTargetLabel?: string
}

export const KanbanColumn = ({
  columnId,
  label,
  dot,
  count,
  children,
  headerAction,
  headerBadge,
  itemIds,
  dense = false,
  droppable = true,
  previewSorting = true,
  invalidTarget = false,
  invalidTargetLabel,
}: KanbanColumnProps) => {
  // The column is itself a drop target so cards can be dropped into an empty
  // column or below the last card. It is also the scroll container for its own
  // cards: the board viewport pages horizontally and clips vertically, so a
  // column taller than the board scrolls here rather than being cut off.
  // dnd-kit auto-scrolls this element while a card is dragged near its edge.
  const { setNodeRef, isOver } = useDroppable({ disabled: !droppable, id: columnId })

  return (
    <div
      className={`flex min-h-0 min-w-[300px] flex-1 flex-col ${invalidTarget ? 'opacity-40' : ''}`}
      data-kanban-column={columnId}
      data-kanban-invalid-target={invalidTarget ? '' : undefined}
      aria-disabled={invalidTarget || undefined}
      aria-label={invalidTarget ? `${label}: ${invalidTargetLabel}` : undefined}
    >
      {/* As tall as a header action (44px), so a column with a menu and one
          without start their tracks on the same line. */}
      <div className="mb-2 flex min-h-11 shrink-0 items-center gap-2 px-1">
        <span className="h-2 w-2 rounded-full" style={{ background: dot }} />
        <span className="truncate text-xs font-semibold uppercase tracking-[0.16em] text-[color:var(--tx2)]">
          {label}
        </span>
        <span className="text-xs text-[color:var(--tx3)]">{count}</span>
        {headerAction ? <div className="ml-auto flex items-center gap-1">{headerAction}</div> : null}
      </div>
      <div
        ref={setNodeRef}
        className={[
          'flex min-h-[120px] flex-1 flex-col overflow-y-auto overscroll-y-contain',
          dense ? 'gap-1' : 'gap-2',
          // Only the top corners round: the track runs to the window's
          // bottom edge, and a rounded bottom would read as a panel floating
          // above a dead band rather than a track leaving the screen.
          'kanban-track rounded-t-lg p-2 transition-colors',
          isOver ? 'bg-[color:var(--overlay)]' : 'bg-[color:var(--sb)]',
        ].join(' ')}
        data-kanban-scroll={columnId}
        data-drop-over={isOver ? '' : undefined}
        data-kanban-dropzone={droppable ? columnId : undefined}
      >
        {/* At the head of the track rather than above it, so a column with the
            badge starts its track on the same line as its neighbours. */}
        {headerBadge ? <div className="shrink-0">{headerBadge}</div> : null}
        {invalidTarget ? <p className="text-xs text-[color:var(--tx2)]">{invalidTargetLabel}</p> : null}
        <SortableContext items={itemIds} strategy={previewSorting ? verticalListSortingStrategy : () => null}>
          {children}
        </SortableContext>
      </div>
    </div>
  )
}
