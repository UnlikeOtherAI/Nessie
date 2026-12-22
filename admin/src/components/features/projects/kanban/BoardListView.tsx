import { LiveVerificationPill } from '../../ticket-work/LiveVerificationPill'
import './board-list.css'
import type { InactiveAssignmentRule } from '@nessie/schemas'
import { InactiveAssignmentRules } from '../../ticket-work/InactiveAssignmentRules'
import { useId, useMemo } from 'react'
import type { BoardCardDisplayRecord } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import type { BoardTicketWorkRecord, BoardEpicDisplayRecord, TicketWorkCardRecord, DelegatedTicketCard } from '@nessie/schemas'

import type { BoardColumnRecord } from '../../../../facades/boards/hooks'
import { Icon } from '../../../primitives/icons'
import { Pill } from '../../../primitives/Pill'
import { TaskTypeMark } from '../../../shared/TaskTypeMark'
import { TicketWorkCardDot } from '../../ticket-work/TicketWorkCardDot'
import { projectBoardColumnName } from '../../../../facades/boards/board-name-presentation'
import { PROVIDER_LABEL } from '../../../../facades/board-sources/hooks'
import { EpicProgressCount, useEpicTitle } from './board-epics'
import { buildBoardListTree, epicIdsWithTickets, type BoardListNode } from './board-list-tree'
import { statusLabel } from './kanban-config'
import { TicketAssigneePill, TicketDuePill, TicketKey, TicketPriorityGlyph, TicketWaitingCount } from './ticket-meta'
import { useCollapsedEpics } from './useCollapsedEpics'

type Node = BoardListNode<BoardCardDisplayRecord>

type BoardListViewProps = {
  board: { id: string; columns: readonly BoardColumnRecord[] }
  /** The board read's epics: the rows name them, and a context row is drawn from one. */
  epics: readonly BoardEpicDisplayRecord[]
  /** The filter in force, or null. While one narrows the board every group opens. */
  filterKey: string | null
  /** *Add a ticket to "…"* — the create dialog with the epic preset; absent where nobody may add. */
  onAddToEpic?: (epicId: string) => void
  onOpenTask: (task: { id: string }) => void
  showArchived: boolean
  /** The cards to draw, already narrowed by the board's filters. */
  tasks: readonly BoardCardDisplayRecord[]
  ticketWork?: BoardTicketWorkRecord | undefined
}

type RowContext = {
  columnName: (columnId: string | null) => string | null
  onAddToEpic: ((epicId: string) => void) | undefined
  onOpenTask: (task: { id: string }) => void
  toggle: (epicId: string) => void
  inactiveAssignmentsByTask: ReadonlyMap<string, readonly InactiveAssignmentRule[]>
  workByTask: ReadonlyMap<string, TicketWorkCardRecord | DelegatedTicketCard>
}

const isOpen = (epic: BoardEpicDisplayRecord): boolean =>
  !epic.archivedAt && epic.status !== 'failed' && epic.status !== 'cancelled'

/**
 * The board's List view (docs/standards/ticket-types-and-epics.md → "The List
 * view"): every ticket of the board in one list, each epic's tickets indented
 * under it — the one view where the tree reads, because on the columns an
 * epic's tickets sit in other columns than the epic. Nested lists, not nested
 * frames: one surface, depth drawn by indent and a `--sep` guide line. A row
 * opens its ticket; there is no drag here — a column or an epic changes in
 * the dialog or on the board.
 */
export const BoardListView = ({
  board,
  epics,
  filterKey,
  onAddToEpic,
  onOpenTask,
  showArchived,
  tasks,
  ticketWork,
}: BoardListViewProps) => {
  const { t } = useTranslation('projects')
  const { collapsed, setAll, toggle } = useCollapsedEpics(board.id, filterKey)
  const tree = useMemo(
    () => buildBoardListTree({ tasks, epics, columns: board.columns, showArchived, collapsed }),
    [board.columns, collapsed, epics, showArchived, tasks],
  )
  const names = useMemo(
    () => new Map<string, string>(board.columns.map((column) => [column.id, projectBoardColumnName(column, t)])),
    [board.columns, t],
  )
  const workByTask = useMemo(
    () => new Map<string, TicketWorkCardRecord | DelegatedTicketCard>(
      [...(ticketWork?.cards ?? []), ...(ticketWork?.delegatedCards ?? [])]
        .map((card) => [card.taskId as string, card]),
    ),
    [ticketWork],
  )
  const inactiveAssignmentsByTask = useMemo(
    () => new Map((ticketWork?.inactiveAssignments ?? []).map(({ taskId, rules }) => [taskId, rules] as const)),
    [ticketWork],
  )
  const folded = epicIdsWithTickets(tree)
  const allCollapsed = folded.length > 0 && folded.every((id) => collapsed.has(id))
  const context: RowContext = {
    columnName: (columnId) => (columnId ? names.get(columnId) ?? null : null),
    onAddToEpic,
    onOpenTask,
    toggle,
    inactiveAssignmentsByTask,
    workByTask,
  }

  return (
    <section aria-label={t('boardList.label')} className="board-list" data-board-list>
      {tree.hasEpicWithTickets ? (
        <div className="board-list-head">
          <button
            className="admin-button board-list-fold-all"
            data-board-list-fold-all
            onClick={() => setAll(folded, !allCollapsed)}
            type="button"
          >
            {allCollapsed ? t('boardList.expandAll') : t('boardList.collapseAll')}
          </button>
        </div>
      ) : null}
      {tree.nodes.length === 0 ? (
        <p className="board-list-empty">{t('boardList.empty')}</p>
      ) : (
        <ul className="board-list-tree">
          {tree.nodes.map((node) => <BoardListItem context={context} key={node.id} node={node} />)}
        </ul>
      )}
    </section>
  )
}

const BoardListItem = ({ context, node }: { context: RowContext; node: Node }) => {
  const { t } = useTranslation('projects')
  const groupId = useId()
  const describedId = useId()
  const epicTitle = useEpicTitle()
  const row = node.row
  const title = row.kind === 'context'
    ? epicTitle(row.epic)
    : row.task.title ?? row.task.purpose ?? t('task.untitled')
  const type = row.kind === 'context' ? row.epic.type : row.task.type
  const columnId = row.kind === 'context' ? row.epic.columnId : row.task.columnId
  const status = row.kind === 'context' ? row.epic.status : row.task.status
  const hasChildren = node.children.length > 0
  const canAdd = context.onAddToEpic && node.epic && isOpen(node.epic)
  const work = row.kind === 'ticket' ? context.workByTask.get(row.task.id) : undefined
  const inactiveRules = row.kind === 'ticket' ? context.inactiveAssignmentsByTask.get(row.task.id) : undefined

  return (
    <li className="board-list-item" data-board-list-item={node.id}>
      <div
        className={[
          'board-list-row',
          row.kind === 'context' ? 'board-list-row-context' : '',
          node.archived ? 'board-list-row-archived' : '',
        ].filter(Boolean).join(' ')}
      >
        {hasChildren ? (
          <button
            aria-controls={groupId}
            aria-expanded={node.expanded}
            aria-label={t(node.expanded ? 'boardList.collapseNamed' : 'boardList.expandNamed', { title })}
            className="board-list-chevron"
            data-board-list-chevron
            onClick={() => context.toggle(node.id)}
            type="button"
          >
            <Icon name="chevronRight" size="sm" />
          </button>
        ) : <span aria-hidden className="board-list-chevron-space" />}
        <button
          aria-describedby={row.kind === 'context' ? describedId : undefined}
          className="board-list-open"
          data-board-list-open
          onClick={() => context.onOpenTask({ id: node.id })}
          type="button"
        >
          {type ? <TaskTypeMark type={type} /> : null}
          {row.kind === 'ticket' ? <TicketKey ticketKey={row.task.key} /> : null}
          {row.kind === 'ticket' ? <LiveVerificationPill state={row.task.liveVerificationState} /> : null}
          {row.kind === 'ticket' && row.task.externalLink ? (
            <Pill className="board-list-key" size="sm" tone="outline" uppercase={false}>
              {PROVIDER_LABEL[row.task.externalLink.provider]} {row.task.externalLink.externalKey}
            </Pill>
          ) : null}
          <span className="board-list-title" title={title}>{title}</span>
          {node.epic ? <EpicProgressCount progress={node.epic.progress} /> : null}
          {node.archived ? (
            <Pill size="sm">{statusLabel(status, t)}</Pill>
          ) : (
            <span className="board-list-column">{context.columnName(columnId)}</span>
          )}
          {row.kind === 'ticket' ? (
            <span className="board-list-meta">
              <TicketWaitingCount task={row.task} />
              <TicketAssigneePill interactive={false} task={row.task} />
              <TicketPriorityGlyph evals={row.task.evalProgress} priority={row.task.priority} />
              {row.task.dueDate ? <TicketDuePill dueDate={row.task.dueDate} /> : null}
              {work ? <TicketWorkCardDot interactive={false} work={work} /> : null}
            </span>
          ) : null}
          {inactiveRules?.length ? (
            <span className="flex max-w-[40%] shrink-0 flex-col gap-1">
              <InactiveAssignmentRules rules={inactiveRules} />
            </span>
          ) : null}
        </button>
        {row.kind === 'context' ? (
          <span className="sr-only" id={describedId}>{t('boardList.contextRow')}</span>
        ) : null}
        {canAdd ? (
          <button
            aria-label={t('boardList.addToEpic', { title })}
            className="board-list-add"
            data-board-list-add
            onClick={() => context.onAddToEpic?.(node.id)}
            title={t('boardList.addToEpic', { title })}
            type="button"
          >
            <Icon name="plus" size="sm" />
          </button>
        ) : null}
      </div>
      {hasChildren ? (
        <ul className="board-list-children" hidden={!node.expanded} id={groupId} role="group">
          {node.children.map((child) => <BoardListItem context={context} key={child.id} node={child} />)}
        </ul>
      ) : null}
    </li>
  )
}
