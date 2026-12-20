import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DndContext,
  MeasuringStrategy,
  MouseSensor,
  TouchSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  type KeyboardCoordinateGetter,
} from '@dnd-kit/core'
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import type { BoardCardDisplayRecord } from '@nessie/schemas'
import type { BoardTicketWorkRecord } from '../../../../facades/ticket-work/hooks'
import { ColumnStartsWorkBadge } from '../../ticket-work/ColumnStartsWork'
import type { BoardView } from './board-view'
import { ArchivedTaskCard, KanbanCard } from './KanbanCard'
import { KanbanColumn } from './KanbanColumn'
import { type BoardColumnView, CATEGORY_DOT } from './kanban-config'
import { projectBoardColumnName } from '../../../../facades/boards/board-name-presentation'
import { useBoardEpics } from './board-epics'
import { buildBoardListTree } from './board-list-tree'
import { KanbanEpicGroup } from './KanbanEpicGroup'
import { KanbanRootDropIndicator } from './KanbanRootDropIndicator'
import { KanbanDragPreview } from './KanbanDragPreview'
import { useKanbanDrag, type KanbanMove } from './useKanbanDrag'
import { kanbanDragContainers, kanbanDropSlot, projectKanbanGroups, type KanbanGroupNode } from './kanban-groups'
import { useCollapsedEpics } from './useCollapsedEpics'
import { canMoveToBoardColumn, kanbanTargetColumn } from './managed-board-moves'
import { useKanbanSiteAgent } from './useKanbanSiteAgent'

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
  boardId?: string
  managedSourceId?: string | null
  filterKey?: string | null
  columns: BoardColumnView[]
  // Already placed by the server: `columnId` is the column this board shows
  // the task in, and null means the Archived strip.
  tasks: BoardCardDisplayRecord[]
  showProject: boolean
  projectNameById: Record<string, string>
  // Persist a drag: move the task to `columnId` at `position` (index in that
  // column). Reordering within a column uses the same call (same columnId).
  onMoveTask: KanbanMove
  orderedTasks?: BoardCardDisplayRecord[]
  // The project host owns task detail navigation and its one shared dialog.
  onOpenTask: (task: { id: string }) => void
  /**
   * Draw cancelled and failed work as a last column. Off by default, and set
   * from the header's Configure menu — it used to be a drawer under the board
   * that every reader paid for in height whether or not they wanted it.
   */
  showArchived?: boolean
  /**
   * Agents' ticket work on this board: which columns start it (a badge for
   * everyone) and which cards it is on (a dot). Workflow setup lives in Board Settings.
   */
  ticketWork?: BoardTicketWorkRecord
  view?: BoardView
}

export const KanbanBoard = ({
  readOnly = false,
  boardId,
  managedSourceId,
  filterKey = null,
  columns,
  tasks,
  showProject,
  projectNameById,
  onMoveTask,
  orderedTasks = tasks,
  onOpenTask,
  showArchived = false,
  ticketWork,
  view = 'cards',
}: KanbanBoardProps) => {
  const { t } = useTranslation('projects')
  const [viewportWidth, setViewportWidth] = useState(0)
  const [page, setPage] = useState(0)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const epics = useBoardEpics()
  const { collapsed, toggle } = useCollapsedEpics(boardId, filterKey)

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

  const tree = useMemo(() => buildBoardListTree({
    tasks, columns: columns.map((column, position) => ({ id: column.id, position })),
    epics: [...epics.values()], showArchived, collapsed: new Set<string>(),
  }), [tasks, columns, epics, showArchived])
  const visibleChildrenByEpicId = useMemo(
    () => new Map(tree.nodes.map((node) => [node.id, node.children.length])),
    [tree.nodes],
  )
  const filtered = Boolean(filterKey)
  const byColumn = useMemo(() => Object.fromEntries(drawnColumns.map((column) => [column.id,
    projectKanbanGroups(tree.nodes, column.archived ? null : column.id, ARCHIVED_COLUMN_ID, orderedTasks),
  ])), [drawnColumns, tree, orderedTasks])
  const nodeById = useMemo(
    () => new Map(Object.values(byColumn).flat().map((node) => [node.instanceId, node])), [byColumn],
  )

  const { pickupsByColumn, workByTask, inactiveAssignmentsByTask } = useMemo(() => {
    const byColumn = new Map<string, NonNullable<typeof ticketWork>['pickups']>()
    for (const pickup of ticketWork?.pickups ?? []) {
      byColumn.set(pickup.columnId, [...(byColumn.get(pickup.columnId) ?? []), pickup])
    }
    return {
      pickupsByColumn: byColumn,
      inactiveAssignmentsByTask: new Map((ticketWork?.inactiveAssignments ?? [])
        .map(({ taskId, rules }) => [taskId, rules] as const)),
      workByTask: new Map([...(ticketWork?.cards ?? []), ...(ticketWork?.delegatedCards ?? [])]
        .map((card) => [card.taskId as string, card] as const)),
    }
  }, [ticketWork])

  const taskById = useMemo(() => {
    const map = new Map<string, BoardCardDisplayRecord>()
    for (const task of tasks) map.set(task.id, task)
    return map
  }, [tasks])

  const items = useMemo(() => kanbanDragContainers(columns, byColumn), [columns, byColumn])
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

  const canDrop = (taskId: string, targetId: string) => {
      const task = taskById.get(taskId)
      const columnId = kanbanTargetColumn(targetId, items)
      const column = columns.find(candidate => candidate.id === columnId)
      return Boolean(task && column && !task.archivedAt
        && (!managedSourceId || canMoveToBoardColumn(task, column, managedSourceId)))
  }
  const keyboardCoordinates: KeyboardCoordinateGetter = (event, args) => sortableKeyboardCoordinates(event,
    managedSourceId && taskById.has(String(args.active)) ? {
      ...args, context: { ...args.context, droppableRects: new Map([...args.context.droppableRects]
        .filter(([id]) => canDrop(String(args.active), String(id)))) },
    } : args)
  const sensors = useSensors(
    useSensor(MouseSensor, MOUSE_ACTIVATION),
    useSensor(TouchSensor, TOUCH_ACTIVATION),
    useSensor(KeyboardSensor, { coordinateGetter: keyboardCoordinates }),
  )
  const drag = useKanbanDrag({
    tasks: taskById, orderedTasks, containers: items, onMoveTask,
    onSettled: settleNearestPage, canDrop, disabled: readOnly,
  })
  useKanbanSiteAgent(rootRef, { readOnly, tasks: taskById, columns: drawnColumns,
    open: onOpenTask, drop: drag.performDrop })
  const isDraggingCard = Boolean(drag.activeId)
  const detachedDrop = drag.activeId && taskById.get(drag.activeId)?.parentTaskId && drag.intent?.kind === 'edge'
    ? kanbanDropSlot(items, drag.activeId, drag.intent) : null

  const cardProps = (task: BoardCardDisplayRecord) => ({
    readOnly: readOnly || drag.busy,
    groupReady: drag.intent?.kind === 'group' && drag.intent.id === task.id,
    dropEdge: drag.intent?.kind === 'edge' && drag.intent.id === task.id
      ? drag.intent.after ? 'after' as const : 'before' as const : null,
    onOpen: () => onOpenTask({ id: task.id }),
    onPulseEnd: () => drag.setPulseId((current) => (current === task.id ? null : current)),
    projectName: task.projectId ? projectNameById[task.projectId] ?? null : null,
    pulse: drag.pulseId === task.id,
    showProject,
    task,
    view,
    work: workByTask.get(task.id) ?? null,
    inactiveAssignmentRules: inactiveAssignmentsByTask.get(task.id),
  })

  const renderGroup = (node: KanbanGroupNode) => {
    const epic = node.epic
    if (!epic) return null
    const archived = node.columnId === ARCHIVED_COLUMN_ID
    const ids = node.children.map((child) => child.id)
    return (
      <KanbanEpicGroup
        disabled={readOnly || drag.busy || archived} epic={epic} filtered={filtered} ids={ids}
        instanceId={node.instanceId} key={node.instanceId}
        visibleAcrossBoard={visibleChildrenByEpicId.get(epic.id) ?? ids.length}
        expanded={!collapsed.has(node.instanceId)} onToggle={() => toggle(node.instanceId)}
        onOpen={node.row.kind === 'ticket' ? () => {
          if (node.row.kind === 'ticket') onOpenTask(node.row.task)
        } : undefined}
        projectId={tasks[0]?.projectId ?? null} pulse={drag.pulseId === node.id}
        onPulseEnd={() => drag.setPulseId((current) => current === node.id ? null : current)}
        ready={drag.intent?.kind === 'group' && drag.intent.id === node.instanceId}
        dropEdge={drag.intent?.kind === 'edge' && drag.intent.id === node.instanceId
          ? drag.intent.after ? 'after' : 'before' : null}
      >
        {ids.map((id) => {
          const task = taskById.get(id)
          return task ? archived
            ? <ArchivedTaskCard key={id} {...cardProps(task)} view="lines" />
            : <KanbanCard key={id} {...cardProps(task)} nested /> : null
        })}
      </KanbanEpicGroup>
    )
  }

  const countIn = (id: string) => (byColumn[id] ?? []).reduce((count, node) => count + (node.children.length || 1), 0)

  return (
    <div className="flex h-full min-h-0 flex-col" ref={rootRef}>
      {drag.error ? <p className="mb-2 text-sm text-[color:var(--danger-text)]" role="alert">{drag.error}</p> : null}
      {drag.intent?.kind === 'group' ? (
        <p className="sr-only" role="status">{t('ticketGrouping.ready')}</p>
      ) : null}
      <DndContext
        collisionDetection={drag.collisionDetection}
        measuring={DND_MEASURING}
        sensors={sensors}
        onDragCancel={drag.onDragCancel}
        onDragEnd={drag.onDragEnd}
        onDragMove={drag.onDragMove}
        onDragStart={drag.onDragStart}
      >
        <div className="flex min-h-0 flex-1 flex-col">
          {paginated ? (
            <div aria-label={t('board.pages')} className="mb-1 flex shrink-0 items-center justify-center gap-1.5">
              {Array.from({ length: pageCount }, (_, index) => (
                <button
                  aria-current={index === page ? 'page' : undefined}
                  aria-label={t('board.showPage', { page: index + 1 })}
                  className="flex h-7 w-9 items-center justify-center rounded-full"
                  key={index}
                  onClick={() => showPage(index)}
                  type="button"
                >
                  <span
                    className={[
                      'h-2 rounded-full transition-all',
                      index === page
                        ? 'w-5 bg-[color:var(--tx)]'
                        : 'w-2 bg-[color:var(--overlay-strong)]',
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
            aria-busy={drag.busy}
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
                        count={countIn(column.id)}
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
                        {(byColumn[column.id] ?? []).length === 0 ? (
                          <div className="px-1 text-xs text-[color:var(--tx3)]">{t('board.noCancelledOrFailedWork')}</div>
                        ) : (byColumn[column.id] ?? []).map((node) => node.instanceId.startsWith('group:')
                          ? renderGroup(node)
                          : node.row.kind === 'ticket' ? <ArchivedTaskCard key={node.id} {...cardProps(node.row.task)} /> : null)}
                      </KanbanColumn>
                    )
                  }
                  const ids = items[column.id] ?? []
                  const pickups = pickupsByColumn.get(column.id) ?? []
                  const activeTask = drag.activeId ? taskById.get(drag.activeId) : null
                  const targetColumn = columns.find(candidate => candidate.id === column.id)
                  const invalidTarget = Boolean(activeTask && targetColumn
                    && !canMoveToBoardColumn(activeTask, targetColumn, managedSourceId))
                  return (
                    <KanbanColumn
                      key={column.id}
                      columnId={column.id}
                      count={countIn(column.id)}
                      dense={view === 'lines'}
                      dot={column.dot}
                      droppable={!readOnly && !drag.busy && !invalidTarget}
                      invalidTarget={invalidTarget}
                      invalidTargetLabel={t('linearBoards.invalidMove')}
                      previewSorting={drag.intent?.kind === 'edge' && !detachedDrop}
                      headerBadge={pickups.length > 0 ? <ColumnStartsWorkBadge pickups={pickups} /> : undefined}
                      itemIds={ids}
                      label={column.name}
                    >
                      {ids.length === 0 && detachedDrop?.containerId === column.id ? (
                        <KanbanRootDropIndicator columnId={column.id} edge="empty" dense={view === 'lines'} />
                      ) : null}
                      {ids.map((id, index) => {
                        const node = nodeById.get(id)
                        if (!node) return null
                        const landing = detachedDrop?.containerId === column.id
                        return <div className="relative shrink-0" key={id}>
                          {landing && detachedDrop.beforeId === id ? (
                            <KanbanRootDropIndicator columnId={column.id} edge="before" dense={view === 'lines'} />
                          ) : null}
                          {node.instanceId.startsWith('group:') ? renderGroup(node)
                            : node.row.kind === 'ticket' ? <KanbanCard {...cardProps(node.row.task)} /> : null}
                          {landing && detachedDrop.beforeId === null && index === ids.length - 1 ? (
                            <KanbanRootDropIndicator columnId={column.id} edge="after" dense={view === 'lines'} />
                          ) : null}
                        </div>
                      })}
                    </KanbanColumn>
                  )
                })}
              </div>
            ))}
          </div>
        </div>
        <KanbanDragPreview
          task={drag.activeId ? taskById.get(drag.activeId) : undefined}
          group={drag.activeId?.startsWith('group:') ? nodeById.get(drag.activeId) : undefined}
          filtered={filtered}
          visibleAcrossBoard={
            drag.activeId?.startsWith('group:')
              ? visibleChildrenByEpicId.get(nodeById.get(drag.activeId)?.id ?? '')
              : undefined
          }
          expanded={Boolean(drag.activeId && !collapsed.has(drag.activeId))}
          appearance={cardProps}
        />
      </DndContext>
    </div>
  )
}
