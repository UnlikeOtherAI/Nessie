import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DndContext,
  MeasuringStrategy,
  MouseSensor,
  TouchSensor,
  closestCorners,
  pointerWithin,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import { arrayMove } from '@dnd-kit/sortable'
import type { BoardTaskRecord } from '../../../../facades/boards/hooks'
import type { BoardTicketWorkRecord } from '../../../../facades/ticket-work/hooks'
import { ColumnStartsWorkBadge, ColumnWorkMenu } from '../../ticket-work/ColumnStartsWork'
import type { TaskRecord } from '../../../../facades/tasks/hooks'
import { ArchiveDoneMenu } from './ArchiveDoneMenu'
import type { BoardView } from './board-view'
import { ArchivedTaskCard, KanbanCard } from './KanbanCard'
import { KanbanColumn } from './KanbanColumn'
import { type BoardColumnView, CATEGORY_DOT } from './kanban-config'
import { projectBoardColumnName } from '../board-name-presentation'

// Columns fill the viewport but never shrink below this. The board fits as many
// columns as will sit at >= MIN_COLUMN_PX (plus the gap between them) into one
// page; the rest move to additional pages. Paging is a native horizontal
// scroll-snap, so the OS handles momentum / Magic-Mouse / trackpad / touch
// swipes, and dnd-kit's auto-scroll handles dragging a card to a column on
// another page.
const MIN_COLUMN_PX = 300
const COLUMN_GAP_PX = 12 // gap-3
const DND_MEASURING = { droppable: { strategy: MeasuringStrategy.Always } }
// Touch drag is long-press activated so a short touch swipe scrolls/pages instead
// of grabbing a card; mouse drag stays distance activated.
const MOUSE_ACTIVATION = { activationConstraint: { distance: 8 } }
const TOUCH_ACTIVATION = { activationConstraint: { delay: 250, tolerance: 8 } }

type ItemMap = Record<string, string[]>

// Not a `BoardColumn.id`: there is no such row, and the prefix keeps it from
// ever colliding with a uuid one.
const ARCHIVED_COLUMN_ID = '__archived'
const ARCHIVED_DOT = 'var(--tx3)'

/** A column as the board draws it — a real one, or the Archived strip. */
type DrawnColumn = {
  archived: boolean
  dot: string
  id: string
  name: string
}

type KanbanBoardProps = {
  readOnly?: boolean
  /** The board being drawn; its Done column archives its own tickets only. */
  boardId?: string
  columns: BoardColumnView[]
  projectId?: string
  // Already placed by the server: `columnId` is the column this board shows
  // the task in, and null means the Archived strip.
  tasks: BoardTaskRecord[]
  showProject: boolean
  projectNameById: Record<string, string>
  // Persist a drag: move the task to `columnId` at `position` (index in that
  // column). Reordering within a column uses the same call (same columnId).
  onMoveTask: (taskId: string, columnId: string, position: number) => void
  // The project host owns task detail navigation and its one shared dialog.
  onOpenTask: (task: BoardTaskRecord) => void
  /**
   * Draw cancelled and failed work as a last column. Off by default, and set
   * from the header's Configure menu — it used to be a drawer under the board
   * that every reader paid for in height whether or not they wanted it.
   */
  showArchived?: boolean
  /**
   * Agents' ticket work on this board: which columns start it (a badge for
   * everyone), which cards it is on (a dot), and whether the viewer may add a
   * start-work column from the column menu.
   */
  ticketWork?: BoardTicketWorkRecord
  onStartWork?: (column: BoardColumnView) => void
  view?: BoardView
}

export const KanbanBoard = ({
  readOnly = false,
  boardId,
  columns,
  projectId,
  tasks,
  showProject,
  projectNameById,
  onMoveTask,
  onOpenTask,
  showArchived = false,
  ticketWork,
  onStartWork,
  view = 'cards',
}: KanbanBoardProps) => {
  const { t } = useTranslation('projects')
  const [isDraggingCard, setIsDraggingCard] = useState(false)
  // Card to pulse after it lands in a column from a drag.
  const [pulseId, setPulseId] = useState<string | null>(null)
  const [viewportWidth, setViewportWidth] = useState(0)
  const [page, setPage] = useState(0)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const draggingRef = useRef(false)

  const sensors = useSensors(
    useSensor(MouseSensor, MOUSE_ACTIVATION),
    useSensor(TouchSensor, TOUCH_ACTIVATION),
  )

  // What the board draws. The Archived column is one of these and none of the
  // others: it is not in `columns`, so it is never a drop target, never part
  // of `items`, and cannot be reached by a drag — dragging a card there would
  // ask the server to place it in a column that does not exist. It pages with
  // the rest, as the last column.
  const drawnColumns = useMemo<DrawnColumn[]>(() => {
    const drawn: DrawnColumn[] = columns.map((column) => ({
      archived: false,
      dot: CATEGORY_DOT[column.category],
      id: column.id,
      name: projectBoardColumnName(column, t),
    }))
    if (showArchived) {
      drawn.push({
        archived: true,
        dot: ARCHIVED_DOT,
        id: ARCHIVED_COLUMN_ID,
        name: t('boardView.archivedColumn'),
      })
    }
    return drawn
  }, [columns, showArchived, t])

  // How many columns fit at >= MIN_COLUMN_PX, and how that splits into pages.
  const columnCount = Math.max(drawnColumns.length, 1)
  const perPage = Math.min(
    columnCount,
    Math.max(1, Math.floor((viewportWidth + COLUMN_GAP_PX) / (MIN_COLUMN_PX + COLUMN_GAP_PX))),
  )
  const pageCount = Math.max(1, Math.ceil(drawnColumns.length / perPage))
  const paginated = pageCount > 1

  // Grouping only — the server decided placement and order.
  const { byColumn, archived } = useMemo(() => {
    const grouped: Record<string, BoardTaskRecord[]> = Object.fromEntries(
      columns.map((c) => [c.id, []]),
    )
    const archivedTasks: BoardTaskRecord[] = []
    for (const task of tasks) {
      const column = task.columnId ? grouped[task.columnId] : undefined
      if (column) column.push(task)
      else archivedTasks.push(task)
    }
    return { byColumn: grouped, archived: archivedTasks }
  }, [tasks, columns])

  // Which drawn columns get the Done column's archive doorway. Read from
  // `columns`, because `drawnColumns` deliberately carries no category.
  const doneColumnIds = useMemo(
    () => new Set(columns.filter((column) => column.category === 'done').map((c) => c.id)),
    [columns],
  )

  const { pickupsByColumn, workByTask } = useMemo(() => {
    const byColumn = new Map<string, NonNullable<typeof ticketWork>['pickups']>()
    for (const pickup of ticketWork?.pickups ?? []) {
      byColumn.set(pickup.columnId, [...(byColumn.get(pickup.columnId) ?? []), pickup])
    }
    return {
      pickupsByColumn: byColumn,
      workByTask: new Map((ticketWork?.cards ?? []).map((card) => [card.taskId as string, card])),
    }
  }, [ticketWork])
  // Offered on every column but Done, whose menu archives: a to-do column can
  // start work too, and the editor explains why an end column cannot.
  const canStartWorkIn = (column: BoardColumnView): boolean =>
    Boolean(onStartWork && ticketWork?.viewerCanCreateTriggers) && column.category !== 'done'

  const taskById = useMemo(() => {
    const map = new Map<string, BoardTaskRecord>()
    for (const task of tasks) map.set(task.id, task)
    return map
  }, [tasks])

  // Server-derived order (tasks arrive position-sorted). `items` mirrors this
  // when idle and is mutated live during a drag so columns animate room.
  const baseItems = useMemo<ItemMap>(() => {
    const map: ItemMap = {}
    for (const column of columns) map[column.id] = (byColumn[column.id] ?? []).map((t) => t.id)
    return map
  }, [columns, byColumn])
  const [items, setItems] = useState<ItemMap>(baseItems)
  useEffect(() => {
    if (!draggingRef.current) setItems(baseItems)
  }, [baseItems])

  // Columns chunked into pages; each page is one viewport-wide scroll-snap panel.
  const pageGroups = useMemo(() => {
    const groups: DrawnColumn[][] = []
    for (let i = 0; i < drawnColumns.length; i += perPage) {
      groups.push(drawnColumns.slice(i, i + perPage))
    }
    return groups
  }, [drawnColumns, perPage])

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const measure = () => setViewportWidth(viewport.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [])

  const showPage = useCallback((next: number) => {
    const viewport = viewportRef.current
    if (!viewport) return
    const clamped = Math.min(Math.max(next, 0), Math.max(pageCount - 1, 0))
    viewport.scrollTo({ left: clamped * viewport.clientWidth, behavior: 'smooth' })
  }, [pageCount])

  const handleScroll = useCallback(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const width = viewport.clientWidth
    if (width > 0) setPage(Math.round(viewport.scrollLeft / width))
  }, [])

  useEffect(() => {
    if (page > pageCount - 1) showPage(pageCount - 1)
  }, [page, pageCount, showPage])

  // Turning the column on should show it. It is the last column, so on a board
  // wide enough to page it arrives on a page the reader is not looking at, and
  // a menu row that appears to do nothing reads as broken. Only on the change:
  // paging away from Archived afterwards is the reader's to do.
  const archivedWasShown = useRef(showArchived)
  useEffect(() => {
    if (showArchived && !archivedWasShown.current) showPage(pageCount - 1)
    archivedWasShown.current = showArchived
  }, [pageCount, showArchived, showPage])

  const settleNearestPage = useCallback(() => {
    const viewport = viewportRef.current
    if (!viewport || !viewport.clientWidth) return
    showPage(Math.round(viewport.scrollLeft / viewport.clientWidth))
  }, [showPage])

  // Find which column (key of `items`) holds an id — or the id itself if it is a
  // column (dropped on the column's empty area).
  const findColumn = useCallback(
    (id: string, map: ItemMap): string | undefined => {
      if (map[id]) return id
      return columns.find((column) => map[column.id]?.includes(id))?.id
    },
    [columns],
  )

  // Pointer-based detection: a column (or the card under the cursor) becomes the
  // target the moment the cursor enters it — not when the dragged card's body
  // overlaps it. Fall back to closest-corners when the pointer is between things.
  const collisionDetection = useCallback<CollisionDetection>((args) => {
    const pointerHits = pointerWithin(args)
    return pointerHits.length > 0 ? pointerHits : closestCorners(args)
  }, [])

  const handleDragStart = () => {
    draggingRef.current = true
    setIsDraggingCard(true)
    setItems(baseItems)
  }

  // Live-relocate the dragged card's placeholder to wherever the cursor hovers —
  // within the same column (reorder) or into another column — so the drop slot
  // (dashed placeholder) tracks the cursor and the column animates room for it.
  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event
    if (!over) return
    const activeId = String(active.id)
    const overId = String(over.id)
    if (activeId === overId) return
    setItems((prev) => {
      const fromColumn = findColumn(activeId, prev)
      const toColumn = findColumn(overId, prev)
      if (!fromColumn || !toColumn) return prev
      const fromItems = prev[fromColumn]
      const toItems = prev[toColumn]
      if (!fromItems || !toItems) return prev
      const activeIndex = fromItems.indexOf(activeId)
      const overIndex = overId === toColumn ? toItems.length : toItems.indexOf(overId)
      if (fromColumn === toColumn) {
        if (activeIndex < 0 || overIndex < 0 || activeIndex === overIndex) return prev
        return { ...prev, [toColumn]: arrayMove(fromItems, activeIndex, overIndex) }
      }
      const insertAt = overIndex < 0 ? toItems.length : overIndex
      return {
        ...prev,
        [fromColumn]: fromItems.filter((id) => id !== activeId),
        [toColumn]: [...toItems.slice(0, insertAt), activeId, ...toItems.slice(insertAt)],
      }
    })
  }

  const handleDragCancel = () => {
    draggingRef.current = false
    setIsDraggingCard(false)
    setItems(baseItems)
    settleNearestPage()
  }

  const handleDragEnd = (event: DragEndEvent) => {
    draggingRef.current = false
    setIsDraggingCard(false)
    const { active, over } = event
    const activeId = String(active.id)

    if (!over) {
      setItems(baseItems)
      settleNearestPage()
      return
    }

    // onDragOver already placed the card in its destination column at the hovered
    // index, so read the final spot straight from `items`.
    const destColumn = findColumn(activeId, items)
    if (!destColumn) {
      setItems(baseItems)
      settleNearestPage()
      return
    }
    const finalIndex = (items[destColumn] ?? []).indexOf(activeId)
    const columnIndex = columns.findIndex((column) => column.id === destColumn)
    showPage(columnIndex >= 0 ? Math.floor(columnIndex / perPage) : page)

    // Persist only when the column or index actually changed.
    const task = taskById.get(activeId)
    const originalColumn = task?.columnId ?? null
    const originalIndex = originalColumn ? baseItems[originalColumn]?.indexOf(activeId) ?? -1 : -1
    if (finalIndex < 0 || (destColumn === originalColumn && finalIndex === originalIndex)) return
    onMoveTask(activeId, destColumn, finalIndex)
    setPulseId(activeId)
  }

  const cardProps = (task: BoardTaskRecord) => ({
    readOnly,
    onOpen: (openedTask: TaskRecord) => onOpenTask({
      ...openedTask,
      columnId: task.columnId,
      position: task.position,
    }),
    onPulseEnd: () => setPulseId((current) => (current === task.id ? null : current)),
    projectName: task.projectId ? projectNameById[task.projectId] ?? null : null,
    pulse: pulseId === task.id,
    showProject,
    task,
    view,
    work: workByTask.get(task.id) ?? null,
  })

  return (
    <div className="flex h-full min-h-0 flex-col">
      <DndContext
        collisionDetection={collisionDetection}
        measuring={DND_MEASURING}
        sensors={sensors}
        onDragCancel={handleDragCancel}
        onDragEnd={handleDragEnd}
        onDragOver={handleDragOver}
        onDragStart={handleDragStart}
      >
        <div className="flex min-h-0 flex-1 flex-col">
          {paginated ? (
            <div aria-label={t('board.pages')} className="mb-2 flex shrink-0 items-center justify-center gap-2">
              {Array.from({ length: pageCount }, (_, index) => (
                <button
                  aria-current={index === page ? 'page' : undefined}
                  aria-label={t('board.showPage', { page: index + 1 })}
                  className="flex h-11 w-11 items-center justify-center rounded-full"
                  key={index}
                  onClick={() => showPage(index)}
                  type="button"
                >
                  <span
                    className={[
                      'h-2.5 rounded-full transition-all',
                      index === page
                        ? 'w-6 bg-[color:var(--tx)]'
                        : 'w-2.5 bg-[color:var(--overlay-strong)]',
                    ].join(' ')}
                  />
                </button>
              ))}
            </div>
          ) : null}
          <div
            ref={viewportRef}
            className="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            data-kanban-board-viewport
            data-kanban-dragging={isDraggingCard ? 'true' : undefined}
            onScroll={handleScroll}
            style={{ scrollSnapType: isDraggingCard ? 'none' : undefined }}
          >
            {pageGroups.map((group, groupIndex) => (
              <div className="flex h-full w-full shrink-0 snap-start gap-3" key={groupIndex}>
                {group.map((column) => {
                  if (column.archived) {
                    return (
                      <KanbanColumn
                        key={column.id}
                        columnId={column.id}
                        count={archived.length}
                        dense={view === 'lines'}
                        dot={column.dot}
                        // Nothing is dragged into or out of here: a ticket is
                        // archived by being cancelled or failing, not by being
                        // moved, and there is no column behind this to place it
                        // in.
                        droppable={false}
                        itemIds={[]}
                        label={column.name}
                      >
                        {archived.length === 0 ? (
                          <div className="px-1 text-xs text-[color:var(--tx3)]">
                            {t('board.noCancelledOrFailedWork')}
                          </div>
                        ) : (
                          archived.map((task) => (
                            <ArchivedTaskCard
                              key={task.id}
                              onOpen={(openedTask) => onOpenTask({
                                ...openedTask,
                                columnId: task.columnId,
                                position: task.position,
                              })}
                              projectName={
                                task.projectId ? projectNameById[task.projectId] ?? null : null
                              }
                              showProject={showProject}
                              task={task}
                              view={view}
                            />
                          ))
                        )}
                      </KanbanColumn>
                    )
                  }
                  const ids = items[column.id] ?? []
                  const drawn = columns.find((candidate) => candidate.id === column.id)
                  const pickups = pickupsByColumn.get(column.id) ?? []
                  return (
                    <KanbanColumn
                      key={column.id}
                      columnId={column.id}
                      count={ids.length}
                      dense={view === 'lines'}
                      dot={column.dot}
                      droppable={!readOnly}
                      headerAction={readOnly ? undefined :
                        doneColumnIds.has(column.id) && projectId && boardId ? (
                          <ArchiveDoneMenu boardId={boardId} projectId={projectId} />
                        ) : drawn && canStartWorkIn(drawn) ? (
                          <ColumnWorkMenu
                            columnId={column.id}
                            columnName={projectBoardColumnName(drawn, t)}
                            onStartWork={() => onStartWork?.(drawn)}
                          />
                        ) : undefined
                      }
                      headerBadge={pickups.length > 0 ? <ColumnStartsWorkBadge pickups={pickups} /> : undefined}
                      itemIds={ids}
                      label={column.name}
                    >
                      {ids
                        .map((id) => taskById.get(id))
                        .filter((task): task is BoardTaskRecord => Boolean(task))
                        .map((task) => (
                          <KanbanCard key={task.id} {...cardProps(task)} />
                        ))}
                    </KanbanColumn>
                  )
                })}
              </div>
            ))}
          </div>
        </div>
      </DndContext>
    </div>
  )
}
