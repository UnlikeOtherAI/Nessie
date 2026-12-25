import { LiveVerificationPill } from '../../ticket-work/LiveVerificationPill'
import type { InactiveAssignmentRule } from '@nessie/schemas'
import { InactiveAssignmentRules } from '../../ticket-work/InactiveAssignmentRules'
import { useMemo, useRef, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { TicketWorkCardRecord, DelegatedTicketCard } from '@nessie/schemas'
import type { TaskCardDisplayRecord } from '@nessie/schemas'
import { TicketWorkCardDot } from '../../ticket-work/TicketWorkCardDot'
import { Icon } from '../../../primitives/icons'
import { Pill } from '../../../primitives/Pill'
import { TaskTypeMark } from '../../../shared/TaskTypeMark'
import { ExternalKeyPill } from './ExternalKeyPill'
import { TaskFieldChips } from './TaskFieldChips'
import { useTaskFields } from '../../../../facades/task-fields/hooks'
import { useTaskAssignees } from '../../../../facades/tasks/hooks'
import type { BoardView } from './board-view'
import { statusLabel } from './kanban-config'
import { TicketAssigneePill, TicketDuePill, TicketKey, TicketPriorityGlyph, TicketWaitingCount } from './ticket-meta'
import { EpicChip, EpicProgressCount, useBoardEpic } from './board-epics'
import { markdownToPlainText } from './markdown-excerpt'
import { userDisplayLabel } from '../../../../lib/user-display-label'
import { KanbanDragGrip, KanbanDragHandle } from './KanbanDragHandle'

type KanbanCardProps = {
  nested?: boolean
  groupReady?: boolean
  dropEdge?: 'before' | 'after' | null
  readOnly?: boolean
  task: TaskCardDisplayRecord
  showProject: boolean
  projectName: string | null
  onOpen: (task: TaskCardDisplayRecord) => void
  // Pulse the card briefly after it lands in a column from a drag.
  pulse?: boolean
  onPulseEnd?: () => void
  view?: BoardView
  /** An agent's live (or limit-stopped) work on this ticket, as the board read says it. */
  inactiveAssignmentRules?: readonly InactiveAssignmentRule[] | undefined
  work?: TicketWorkCardRecord | DelegatedTicketCard | null
}

const MAX_EXCERPT_CHARS = 180

export { markdownToPlainText } from './markdown-excerpt'

const buildCardExcerpt = (value: string | null | undefined): string | null => {
  const normalized = value ? markdownToPlainText(value).replace(/\s+/g, ' ').trim() : undefined
  if (!normalized) return null
  if (normalized.length <= MAX_EXCERPT_CHARS) return normalized
  return `${normalized.slice(0, MAX_EXCERPT_CHARS).trimEnd()}...`
}

export const KanbanCardContent = ({
  task,
  showProject,
  projectName,
  archived,
  work,
  inactiveAssignmentRules,
  onOpen,
}: Pick<KanbanCardProps, 'task' | 'showProject' | 'projectName' | 'work' | 'inactiveAssignmentRules'>
  & { archived?: boolean; onOpen?: (event: MouseEvent<HTMLButtonElement>) => void }) => {
  const { t } = useTranslation('projects')
  const title = task.title ?? task.purpose ?? t('task.untitled')
  const excerpt = buildCardExcerpt(task.title ? task.purpose : null)
    ?? buildCardExcerpt(task.detail)
  const { data: fieldDefinitions = [] } = useTaskFields(task.projectId ?? undefined)
  const { data: assignees = [] } = useTaskAssignees()
  const peopleById = useMemo(
    () => Object.fromEntries(assignees.map((person) => [person.id, userDisplayLabel(person.displayName)])),
    [assignees],
  )
  // The epic a child sits in, and an epic's own progress, from the board read.
  const parentEpic = useBoardEpic(task.parentTaskId)
  const ownEpic = useBoardEpic(task.type?.role === 'epic' ? task.id : null)

  const origin = task.externalLink ? (
    <ExternalKeyPill
      externalKey={task.externalLink.externalKey}
      externalUrl={task.externalLink.externalUrl}
      provider={task.externalLink.provider}
    />
  ) : showProject && projectName ? (
    <Pill className="justify-self-start" size="sm">
      {projectName}
    </Pill>
  ) : null

  return (
    <>
      {/* What the ticket is leads the card, before where it came from; a
          child names its epic after both. */}
      {task.type || task.key || parentEpic ? (
        <div className="flex min-w-0 items-center gap-1.5" data-card-top>
          {task.type ? <TaskTypeMark type={task.type} /> : null}
          <TicketKey ticketKey={task.key} />
          {origin}
          {parentEpic ? <EpicChip epic={parentEpic} /> : null}
        </div>
      ) : origin}

      {onOpen ? (
        <button
          aria-label={t('task.openNamed', { name: title })}
          className="min-w-0 cursor-pointer rounded-sm text-left text-[color:var(--tx)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--accent)]"
          data-kanban-card-open
          onClick={onOpen}
          type="button"
        >
          <span className="block break-words text-sm font-semibold leading-snug line-clamp-3">
            {title}
          </span>
        </button>
      ) : (
        <div className="break-words text-sm font-semibold leading-snug text-[color:var(--tx)] line-clamp-3">
          {title}
        </div>
      )}
      <LiveVerificationPill state={task.liveVerificationState} />
      {excerpt ? (
        <div className="break-words text-xs font-normal leading-snug text-[color:var(--tx2)] line-clamp-4">
          {excerpt}
        </div>
      ) : null}

      <TaskFieldChips
        definitions={fieldDefinitions}
        labels={task.labels ?? []}
        people={peopleById}
        values={task.fieldValues ?? {}}
      />

      <div className="flex flex-wrap items-center gap-1.5">
        <TicketPriorityGlyph evals={task.evalProgress} priority={task.priority} />
        <TicketAssigneePill task={task} />
        <TicketWaitingCount task={task} />
        {/* Discussion and material to read are a different decision from a
            bare card, which is what earns the glyphs — shown only when > 0. */}
        {task.commentCount > 0 ? (
          <span
            className="flex shrink-0 items-center gap-1 text-[10px] text-[color:var(--tx3)]"
            title={t('board.comments', { count: task.commentCount })}
          >
            <Icon name="message" size="xs" />
            {task.commentCount}
          </span>
        ) : null}
        {task.attachmentCount > 0 ? (
          <span
            className="flex shrink-0 items-center gap-1 text-[10px] text-[color:var(--tx3)]"
            title={t('board.files', { count: task.attachmentCount })}
          >
            <Icon name="paperclip" size="xs" />
            {task.attachmentCount}
          </span>
        ) : null}
        {ownEpic ? <EpicProgressCount progress={ownEpic.progress} /> : null}
        {work ? <TicketWorkCardDot work={work} /> : null}
        <InactiveAssignmentRules rules={inactiveAssignmentRules} />
        {task.dueDate || archived ? (
          <span className="ml-auto flex items-center gap-1.5">
            {task.dueDate ? <TicketDuePill dueDate={task.dueDate} /> : null}
            {archived ? <Pill size="sm">{statusLabel(task.status, t)}</Pill> : null}
          </span>
        ) : null}
      </div>
    </>
  )
}

// The `lines` view: the priority signal, the type's mark, the key and the title,
// nothing else — the mark is one glyph that says what the ticket is. The full
// title stays reachable as a tooltip because one line truncates it.
export const KanbanLineContent = ({ task, work, inactiveAssignmentRules, onOpen }: Pick<KanbanCardProps,
  'task' | 'work' | 'inactiveAssignmentRules'> & { onOpen?: (event: MouseEvent<HTMLButtonElement>) => void }) => {
  const { t } = useTranslation('projects')
  const title = task.title ?? task.purpose ?? t('task.untitled')
  return (
    <>
      <TicketPriorityGlyph evals={task.evalProgress} priority={task.priority} />
      {task.type ? <TaskTypeMark type={task.type} /> : null}
      <TicketKey ticketKey={task.key} />
      {onOpen ? (
        <button
          aria-label={t('task.openNamed', { name: title })}
          className="min-w-0 flex-1 cursor-pointer rounded-sm text-left text-[color:var(--tx)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--accent)]"
          data-kanban-card-open
          onClick={onOpen}
          title={title}
          type="button"
        >
          <span className="block truncate text-sm font-semibold">
            {title}
          </span>
        </button>
      ) : (
        <span
          className="min-w-0 flex-1 truncate text-sm font-semibold text-[color:var(--tx)]"
          title={title}
        >
          {title}
        </span>
      )}
      <TicketWaitingCount task={task} />
      <LiveVerificationPill state={task.liveVerificationState} />
      {work ? <TicketWorkCardDot work={work} /> : null}
      <InactiveAssignmentRules rules={inactiveAssignmentRules} />
    </>
  )
}

const LINE_CLASS = 'admin-card relative flex min-h-11 select-none items-center gap-2 py-1 pl-3'
const CARD_CLASS = 'admin-card relative grid select-none gap-2 p-3'
const cardClass = (view: BoardView, nested: boolean) => nested
  ? 'relative flex min-h-11 select-none items-center gap-2 rounded-md py-1 pl-1'
  : view === 'lines' ? LINE_CLASS : CARD_CLASS

/** The same ticket drawing, without registering another sortable with its id. */
export const KanbanCardPreview = ({
  task, showProject, projectName, work, inactiveAssignmentRules, view = 'cards', nested = false, floating = true,
}: Pick<KanbanCardProps,
  'task' | 'showProject' | 'projectName' | 'work' | 'inactiveAssignmentRules' | 'view' | 'nested'>
  & { floating?: boolean }) => (
  <div
    aria-hidden inert
    className={`${cardClass(view, nested)} pr-12 ${floating ? 'admin-card shadow-lg' : ''}`}
    data-kanban-drag-preview={floating ? task.id : undefined}
  >
    <KanbanDragGrip centered={view === 'lines' || nested} />
    {view === 'lines' || nested ? (
      <KanbanLineContent task={task} work={work} inactiveAssignmentRules={inactiveAssignmentRules} />
    ) : (
      <KanbanCardContent projectName={projectName} showProject={showProject}
        task={task} work={work} inactiveAssignmentRules={inactiveAssignmentRules} />
    )}
  </div>
)

// A board card: sortable within its column (vertical priority order) and
// draggable to another column via dnd-kit. Must live inside a SortableContext.
export const KanbanCard = ({
  readOnly = false,
  task,
  showProject,
  projectName,
  onOpen,
  pulse = false,
  onPulseEnd,
  view = 'cards',
  work,
  inactiveAssignmentRules,
  nested = false,
  groupReady = false,
  dropEdge,
}: KanbanCardProps) => {
  const { t } = useTranslation('projects')
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    disabled: readOnly,
    id: task.id,
  })

  // Distinguish a click (open the dialog) from a drag (move/reorder the card):
  // record the pointer-down position and only open if the pointer barely moved.
  // The dnd sensor activators come from `listeners` (mousedown / touchstart) —
  // touch drag is long-press activated, so a short touch swipe pages the board.
  const downAt = useRef<{ x: number; y: number } | null>(null)
  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    downAt.current = { x: event.clientX, y: event.clientY }
  }
  const isPointerDrag = (event: { clientX: number; clientY: number; detail?: number }) => {
    const start = downAt.current
    downAt.current = null
    if (event.detail === 0 || !start) return false
    return Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6
  }
  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    event.stopPropagation()
    if (isPointerDrag(event)) return
    onOpen(task)
  }
  const handleOpenClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (isPointerDrag(event)) return
    onOpen(task)
  }

  // The dashed source slot stays put during the drag. A separate root-track
  // insertion marker shows where a child will land when it leaves an epic.
  const style = isDragging
    ? {
        transition,
        border: '2px dashed var(--accent)',
        background: 'var(--overlay-weak)',
      }
    : { transform: CSS.Transform.toString(transform), transition }

  const taskLabel = task.title ?? task.purpose ?? t('task.untitled')

  return (
    <div
      ref={setNodeRef}
      data-kanban-card={task.id}
      data-kanban-group-ready={groupReady ? 'true' : undefined}
      data-kanban-child={nested ? task.id : undefined}
      data-kanban-placeholder={isDragging ? 'true' : undefined}
      data-kanban-view={view}
      className={[
        cardClass(view, nested),
        groupReady ? 'ring-2 ring-[color:var(--accent)] bg-[color:var(--overlay)]' : '',
        dropEdge === 'before' ? 'border-t-2 border-t-[color:var(--accent)]' : '',
        dropEdge === 'after' ? 'border-b-2 border-b-[color:var(--accent)]' : '',
        readOnly ? '' : 'pr-12',
        isDragging ? '[&>*]:invisible' : '',
        pulse ? 'admin-attention-pulse' : '',
      ].join(' ')}
      onAnimationEnd={pulse ? onPulseEnd : undefined}
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      style={style}
    >
      {/* A card's body is an ordinary tap target and scroll surface. The title
          owns the semantic open button (so keyboard and screen-reader users
          can Tab to and activate it without nesting controls), while the drag
          activator stays a sibling button: `touch-action: none` on the old
          full-card activator prevented both horizontal board paging and the
          column's vertical native scroll before dnd-kit could even decide
          whether a long press was a drag. */}
      {view === 'lines' || nested ? (
        <KanbanLineContent
          inactiveAssignmentRules={inactiveAssignmentRules}
          onOpen={handleOpenClick}
          task={task}
          work={work}
        />
      ) : (
        <KanbanCardContent
          inactiveAssignmentRules={inactiveAssignmentRules}
          onOpen={handleOpenClick}
          projectName={projectName}
          showProject={showProject}
          task={task}
          work={work}
        />
      )}
      {!readOnly ? <KanbanDragHandle
        attributes={attributes} listeners={listeners} setActivatorNodeRef={setActivatorNodeRef}
        label={t('board.reorderNamed', { name: taskLabel })}
        centered={view === 'lines' || nested}
        title={t('board.dragTask')}
      /> : null}
    </div>
  )
}

const OPENABLE_CLASS = 'cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--accent)]'

/** A read-only card or line opens on a tap, and on Enter or Space when focused. */
const useOpenableProps = (task: TaskCardDisplayRecord, onOpen: (task: TaskCardDisplayRecord) => void) => {
  const { t } = useTranslation('projects')
  return {
    'aria-label': t('task.openNamed', { name: task.title ?? task.purpose ?? t('task.untitled') }),
    'data-kanban-card': task.id,
    onClick: () => onOpen(task),
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
      event.preventDefault()
      onOpen(task)
    },
    role: 'button',
    tabIndex: 0,
  }
}

/**
 * A ticket's line that only opens it: no drag handle, because nothing here can
 * move it. The board's Archived section and a chat ticket list both draw their
 * rows with it — the same row, not a second drawing of one.
 */
export const TaskLineButton = ({ task, onOpen }: Pick<KanbanCardProps, 'task' | 'onOpen'>) => (
  <div className={`${LINE_CLASS} pr-3 ${OPENABLE_CLASS}`} data-kanban-view="lines" {...useOpenableProps(task, onOpen)}>
    <KanbanLineContent task={task} />
  </div>
)

/** The full card, opened by a tap: the board's Archived section and a ticket shown in chat. */
export const TaskCardButton = ({
  archived,
  task,
  showProject,
  projectName,
  onOpen,
}: Pick<KanbanCardProps, 'task' | 'showProject' | 'projectName' | 'onOpen'> & { archived?: boolean }) => (
  <div className={`${CARD_CLASS} ${OPENABLE_CLASS}`} data-kanban-view="cards" {...useOpenableProps(task, onOpen)}>
    <KanbanCardContent archived={archived} projectName={projectName} showProject={showProject} task={task} />
  </div>
)

// Cancelled/failed/archived cards: read-only, not draggable, shown in the
// Archived section outside any SortableContext.
export const ArchivedTaskCard = ({
  task,
  showProject,
  projectName,
  onOpen,
  view = 'cards',
}: Pick<KanbanCardProps, 'task' | 'showProject' | 'projectName' | 'onOpen' | 'view'>) => (
  view === 'lines'
    ? <TaskLineButton onOpen={onOpen} task={task} />
    : <TaskCardButton archived onOpen={onOpen} projectName={projectName} showProject={showProject} task={task} />
)
