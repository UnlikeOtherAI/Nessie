import { LoadMoreButton } from '../../../shared/LoadMoreButton'
import { Skeleton } from '../../../primitives/Skeleton'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ApiClientError } from '@nessie/client-core'
import type { EpicProgress, TaskRecord } from '@nessie/schemas'

import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useGroupTask } from '../../../../facades/tasks/grouping-hooks'
import { useEpicTickets, useSetTicketEpic } from '../../../../facades/tasks/epic-hooks'
import { Icon } from '../../../primitives/icons'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { TaskTypeMark } from '../../../shared/TaskTypeMark'
import { statusLabel } from './kanban-config'
import { TicketAssigneePill, TicketKey, TicketPriorityGlyph } from './ticket-meta'
import { takesTickets, TicketSearchPicker } from './TicketSearchPicker'
import { taskHierarchyRefusal } from './task-hierarchy-errors'
import { useTicketLink } from './useTicketLink'

type TaskEpicChildrenSectionProps = {
  /** The epic's home board: *Add existing…* offers its tickets in no epic. */
  boardId: string | null
  canEdit: boolean
  epic: Pick<TaskRecord, 'id' | 'archivedAt' | 'status'>
  /** *Add ticket*: the create dialog with this epic preset. */
  onAddTicket: () => void
  /** From the epic's detail read, as the viewer may count them. */
  progress: EpicProgress | null
  projectId: string | null
}

/**
 * *Tickets in this epic* (docs/standards/ticket-types-and-epics.md → "The
 * ticket dialog"): an epic's tickets, archived ones included, 25 at a time
 * through the one ticket search, each opening its own dialog. A section in the
 * column's rhythm, not a bordered box. Each action writes the ticket it names
 * at once — the epic's own draft is untouched — and a refusal shows where it
 * happened.
 */
export const TaskEpicChildrenSection = ({
  boardId,
  canEdit,
  epic,
  onAddTicket,
  progress,
  projectId,
}: TaskEpicChildrenSectionProps) => {
  const { t } = useTranslation('projects')
  const ticketLink = useTicketLink(projectId)
  const epicId = epic.id
  // Adding and reordering both name the parent. Removing a ticket clears it.
  const canGroup = canEdit && takesTickets(epic, true)
  const children = useEpicTickets(epicId)
  const accessLost = children.error instanceof ApiClientError && [401, 403, 404, 410].includes(children.error.status)
  const retryNext = children.isFetchNextPageError && !accessLost
  const setEpic = useSetTicketEpic()
  const group = useGroupTask()
  const [refusal, setRefusal] = useState<{ ticketId: string | null; message: string } | null>(null)
  const moving = setEpic.isPending || group.isPending
  const ticketTitle = (ticket: TaskRecord) => ticket.title ?? ticket.purpose ?? t('task.untitled')
  const reorder = (index: number, offset: -1 | 1) => {
    const ticket = children.tickets[index]
    const neighbor = children.tickets[index + offset]
    if (!ticket || !neighbor || moving) return
    // Down puts the next sibling before this row. Appending could skip unloaded
    // tickets. A refusal still belongs to the row whose button was pressed.
    const first = offset === 1 ? neighbor : ticket
    const second = offset === 1 ? ticket : neighbor
    setRefusal(null)
    group.mutate({ taskId: first.id, parentTaskId: epicId, beforeTaskId: second.id }, {
      onError: (cause) => setRefusal({ ticketId: ticket.id, message: formErrorMessage(cause, t('ticketGrouping.failed')) }),
    })
  }

  const write = (ticketId: string, parentTaskId: string | null) => {
    setRefusal(null)
    setEpic.mutate(
      { taskId: ticketId, parentTaskId, epicId },
      {
        onError: (cause) => setRefusal({
          ticketId: parentTaskId ? null : ticketId,
          message: taskHierarchyRefusal(cause, t)?.message ?? formErrorMessage(cause, t('taskDialog.epicChildrenError')),
        }),
      },
    )
  }

  const heading = progress
    ? `${t('taskDialog.epicChildren')} · ${t('taskDialog.epicChildrenProgress', { count: progress.total, done: progress.done })}`
    : t('taskDialog.epicChildren')

  return (
    <section aria-label={t('taskDialog.epicChildren')} className="grid gap-2" data-task-epic-children>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionLabel as="span" size="sm">{heading}</SectionLabel>
        {canGroup ? (
          <div className="flex flex-wrap gap-2">
            <TicketSearchPicker
              disabled={!boardId || moving}
              emptyLabel={t('taskDialog.epicChildrenNoneFree')}
              label={t('taskDialog.epicChildrenAddExisting')}
              onPick={(ticket) => { if (ticket) write(ticket.id, epicId) }}
              search={boardId ? { boardId, isEpic: false, parentTaskId: 'none' } : null}
              triggerClassName="admin-button admin-button-secondary admin-button-compact gap-1.5"
            >
              <Icon name="link" size="sm" />
              {t('taskDialog.epicChildrenAddExisting')}
            </TicketSearchPicker>
            <button
              className="admin-button admin-button-secondary admin-button-compact gap-1.5"
              data-task-epic-add
              disabled={moving}
              onClick={onAddTicket}
              type="button"
            >
              <Icon name="plus" size="sm" />
              {t('taskDialog.epicChildrenAdd')}
            </button>
          </div>
        ) : null}
      </div>
      {refusal && refusal.ticketId === null ? (
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">{refusal.message}</p>
      ) : null}
      {children.isLoading ? (
        <Skeleton className="py-2" label={t('taskDialog.epicChildrenLoading')} variant="list" />
      ) : children.isError && !retryNext ? null : children.tickets.length === 0 ? (
        <p className="py-2 text-sm text-[color:var(--tx3)]">{t('taskDialog.epicChildrenEmpty')}</p>
      ) : (
        <ul className="grid divide-y divide-[color:var(--sep)]">
          {children.tickets.map((ticket, index) => (
            <li className="grid gap-1 py-1" data-task-epic-ticket={ticket.id} key={ticket.id}>
              {/* The title keeps at least 12rem: in a narrow column the assignee
                  and Remove wrap under it rather than squeezing it to nothing. */}
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <Link
                  className="flex min-h-9 min-w-0 flex-[1_1_12rem] items-center gap-2 rounded-md px-1 text-left text-sm text-[color:var(--tx)] hover:bg-[color:var(--overlay-weak)]"
                  {...ticketLink(ticket.id)}
                >
                  {ticket.type ? <TaskTypeMark type={ticket.type} /> : null}
                  <TicketKey ticketKey={ticket.key} />
                  <span className="min-w-0 flex-1 truncate">{ticketTitle(ticket)}</span>
                  <span className="shrink-0 text-xs text-[color:var(--tx3)]">{statusLabel(ticket.status, t)}</span>
                </Link>
                <span className="ml-auto flex shrink-0 items-center gap-2">
                  <TicketPriorityGlyph evals={ticket.evalProgress} priority={ticket.priority} />
                  <TicketAssigneePill className="max-w-[9rem]" task={ticket} />
                  {canGroup ? <span className="flex items-center">
                    <button
                      aria-label={t('taskDialog.epicChildrenMoveUp', { title: ticketTitle(ticket) })}
                      className="admin-button admin-button-secondary h-11 w-11 !p-0"
                      disabled={index === 0 || moving} type="button"
                      onClick={() => reorder(index, -1)}
                    >↑</button>
                    <button
                      aria-label={t('taskDialog.epicChildrenMoveDown', { title: ticketTitle(ticket) })}
                      className="admin-button admin-button-secondary h-11 w-11 !p-0"
                      disabled={index === children.tickets.length - 1 || moving} type="button"
                      onClick={() => reorder(index, 1)}
                    >↓</button>
                  </span> : null}
                  {canEdit ? (
                    <button
                      aria-label={t('taskDialog.epicChildrenRemoveNamed', { title: ticketTitle(ticket) })}
                      className="admin-button admin-button-secondary admin-button-compact"
                      data-task-epic-remove
                      disabled={moving}
                      onClick={() => write(ticket.id, null)}
                      type="button"
                    >
                      {t('taskDialog.epicChildrenRemove')}
                    </button>
                  ) : null}
                </span>
              </div>
              {refusal?.ticketId === ticket.id ? (
                <p className="text-xs text-[color:var(--danger-text)]" role="alert">{refusal.message}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {children.isError ? (
        <p className="py-2 text-sm text-[color:var(--danger-text)]" role="alert">
          {t('taskDialog.epicChildrenLoadError')}{' '}
          <button className="underline" disabled={children.isFetching}
            onClick={() => void (retryNext ? children.fetchNextPage() : children.refetch())} type="button">
            {t('taskLabels.retry')}
          </button>
        </p>
      ) : (
        <LoadMoreButton className="admin-button admin-button-secondary admin-button-compact justify-self-start" query={children}>
          {children.isFetchingNextPage ? t('taskDialog.epicChildrenLoading') : t('taskDialog.epicChildrenMore')}
        </LoadMoreButton>
      )}
    </section>
  )
}
