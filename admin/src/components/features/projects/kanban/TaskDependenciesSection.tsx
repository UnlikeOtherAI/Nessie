import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ApiClientError } from '@nessie/client-core'
import type { TaskDependencyTicket } from '@nessie/schemas'

import { projectBoardColumnName } from '../../../../facades/boards/board-name-presentation'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import {
  findTicketByKey,
  useAddTaskDependencies,
  useRemoveTaskDependency,
  useTaskDependencies,
} from '../../../../facades/tasks/dependencies'
import type { TaskRecord } from '../../../../facades/tasks/hooks'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { Icon } from '../../../primitives/icons'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { Skeleton } from '../../../primitives/Skeleton'
import { TaskTypeMarkOrPlain } from '../../../shared/TaskTypeMark'
import { taskTypeName } from '../../../shared/task-type-presentation'
import { taskDependencyRefusal } from './task-dependency-errors'
import { statusLabel } from './kanban-config'
import { TicketSearchPicker } from './TicketSearchPicker'
import { useTaskDependenciesSiteAgent } from './useTaskDependenciesSiteAgent'
import { useTicketLink } from './useTicketLink'

type TaskDependenciesSectionProps = {
  /** The ticket's home board: what the picker lists before anything is typed. */
  boardId: string | null
  canEdit: boolean
  task: Pick<TaskRecord, 'id' | 'projectId'>
}

type Refusal = { ticketId: string | null; message: string }

/**
 * *Depends on* and *Waiting for this ticket* in the ticket dialog
 * (docs/standards/ticket-numbers-and-dependencies.md): the tickets of the team
 * this one waits for, and those that wait for it, each opening its own dialog.
 * Adding and removing save at once, apart from the ticket's own fields, and a
 * refusal shows where it happened.
 */
export const TaskDependenciesSection = ({ boardId, canEdit, task }: TaskDependenciesSectionProps) => {
  const { t } = useTranslation('projects')
  const api = useApiClient()
  const root = useRef<HTMLElement>(null)
  const query = useTaskDependencies(task.id)
  const add = useAddTaskDependencies()
  const remove = useRemoveTaskDependency()
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const dependencies = query.data?.dependencies ?? []
  const blocking = query.data?.blocking ?? []
  const pending = add.isPending || remove.isPending
  const said = (cause: unknown) =>
    taskDependencyRefusal(cause, t) ?? formErrorMessage(cause, t('taskDependencies.saveError'))

  const addTicket = async (ticketId: string): Promise<string | null> => {
    setRefusal(null)
    try {
      await add.mutateAsync({ taskId: task.id, projectId: task.projectId, dependsOnTaskIds: [ticketId] })
      return null
    } catch (cause) {
      setRefusal({ ticketId: null, message: said(cause) })
      return cause instanceof ApiClientError ? cause.code ?? 'ticket_dependency_failed' : 'ticket_dependency_failed'
    }
  }
  const removeTicket = (ticketId: string) => {
    setRefusal(null)
    remove.mutate({ taskId: task.id, projectId: task.projectId, dependsOnTaskId: ticketId }, {
      onError: (cause) => setRefusal({ ticketId, message: said(cause) }),
    })
  }

  useTaskDependenciesSiteAgent(root, {
    canEdit,
    dependencies,
    blocking,
    addByKey: async (key) => {
      const ticket = await findTicketByKey(api, key)
      return ticket ? addTicket(ticket.id) : 'ticket_not_found'
    },
    remove: removeTicket,
  })

  // A reader of a ticket with neither has nothing to learn here.
  if (!canEdit && query.data && dependencies.length === 0 && blocking.length === 0) return null
  const waiting = new Set<string>(blocking.map((ticket) => ticket.id))

  return (
    <section
      aria-label={t('taskDependencies.title')}
      className="grid min-w-0 gap-2"
      data-task-dependencies
      ref={root}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionLabel as="span" size="sm">{t('taskDependencies.title')}</SectionLabel>
        {canEdit ? (
          <TicketSearchPicker
            disabled={!query.data || pending}
            emptyLabel={t('taskDependencies.noMatches')}
            exclude={[task.id, ...dependencies.map((ticket) => ticket.id)]}
            label={t('taskDependencies.add')}
            onPick={(ticket) => { if (ticket) void addTicket(ticket.id) }}
            search={{ restingBoardId: boardId ?? undefined }}
            triggerClassName="admin-button admin-button-secondary admin-button-compact gap-1.5"
            // The other ticket already waits for this one: a circle, said before it is tried.
            unavailable={(ticket) => (waiting.has(ticket.id) ? t('taskDependencies.alreadyWaits') : null)}
          >
            <Icon name="plus" size="sm" />
            {t('taskDependencies.add')}
          </TicketSearchPicker>
        ) : null}
      </div>
      {refusal && refusal.ticketId === null ? (
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">{refusal.message}</p>
      ) : null}
      {query.isLoading ? (
        <Skeleton className="py-2" label={t('taskDependencies.loading')} variant="list" />
      ) : query.isError && !query.data ? (
        <p className="py-2 text-sm text-[color:var(--danger-text)]">
          {t('taskDependencies.loadError')}{' '}
          <button className="underline" onClick={() => void query.refetch()} type="button">
            {t('taskLabels.retry')}
          </button>
        </p>
      ) : dependencies.length === 0 ? (
        <p className="py-2 text-sm text-[color:var(--tx3)]">{t('taskDependencies.empty')}</p>
      ) : (
        <ul className="grid divide-y divide-[color:var(--sep)]">
          {dependencies.map((ticket) => (
            <li className="grid gap-1 py-1" data-task-dependency={ticket.id} key={ticket.id}>
              <div className="flex min-w-0 items-center gap-2">
                <DependencyTicketLink projectId={task.projectId} ticket={ticket} />
                {canEdit ? (
                  <button
                    aria-label={t('taskDependencies.removeNamed', {
                      title: ticket.key ?? ticket.title ?? t('task.untitled'),
                    })}
                    className="admin-button admin-button-secondary admin-button-compact shrink-0"
                    data-task-dependency-remove
                    disabled={pending}
                    onClick={() => removeTicket(ticket.id)}
                    type="button"
                  >
                    {t('taskDependencies.remove')}
                  </button>
                ) : null}
              </div>
              {refusal?.ticketId === ticket.id ? (
                <p className="text-xs text-[color:var(--danger-text)]" role="alert">{refusal.message}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {blocking.length > 0 ? (
        <div className="mt-2 grid min-w-0 gap-2" data-task-blocking>
          <SectionLabel as="span" size="sm">{t('taskDependencies.blocking')}</SectionLabel>
          <ul className="grid divide-y divide-[color:var(--sep)]">
            {blocking.map((ticket) => (
              <li className="flex min-w-0 py-1" key={ticket.id}>
                <DependencyTicketLink projectId={task.projectId} ticket={ticket} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}

/** One ticket at the other end: its type's mark, its title, and under it its key, where it stands and its type. */
const DependencyTicketLink = ({ projectId, ticket }: {
  projectId: string | null
  ticket: TaskDependencyTicket
}) => {
  const { t } = useTranslation('projects')
  const ticketLink = useTicketLink(projectId)
  const facts = [
    ticket.key,
    ticket.projectId !== projectId ? ticket.projectName : null,
    ticket.columnName
      ? projectBoardColumnName({ name: ticket.columnName, systemNameKey: ticket.columnSystemNameKey }, t)
      : statusLabel(ticket.status, t),
    ticket.type ? taskTypeName(ticket.type, t) : null,
  ].filter(Boolean)
  return (
    <Link
      className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-md px-1 py-1 text-left hover:bg-[color:var(--overlay-weak)]"
      {...ticketLink(ticket.id, ticket.projectId)}
    >
      <TaskTypeMarkOrPlain type={ticket.type} />
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-sm text-[color:var(--tx)]">{ticket.title ?? t('task.untitled')}</span>
        <span className="truncate text-xs text-[color:var(--tx3)]">{facts.join(' · ')}</span>
      </span>
    </Link>
  )
}
