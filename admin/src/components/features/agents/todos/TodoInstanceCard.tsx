import { ChannelActionButton } from '../../../shared/interface/ChannelActionButton'
import { hasPersonalAgentTodoScope, type AgentTodoRecord, type AgentTodoStepStatus } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import type { AgentRecord } from '../../../../lib/api-client'
import { TodoStepMark } from './TodoStepMark'
import { TodoThreadLink } from './TodoThreadLink'
import { Pill } from '../../../primitives/Pill'
import {
  formatTodoTimestamp,
  stepStatusTone,
  todoStatusTone,
} from './todo-presentation'

const STEP_STATUSES: AgentTodoStepStatus[] = [
  'pending',
  'running',
  'completed',
  'failed',
  'skipped',
]

export const canChangeTodo = (
  todo: AgentTodoRecord,
  agent: AgentRecord,
  currentUserId: string | undefined,
  isOrganizationAdmin: boolean,
): boolean =>
  isOrganizationAdmin
  || (hasPersonalAgentTodoScope(agent) && Boolean(currentUserId))
  || todo.createdByUserId === currentUserId
  || agent.ownerUserId === currentUserId

type TodoInstanceCardProps = {
  agent: AgentRecord
  currentUserId: string | undefined
  isOrganizationAdmin: boolean
  onCancel: (todo: AgentTodoRecord) => void
  onRun: (todo: AgentTodoRecord) => void
  onUpdateStep: (todo: AgentTodoRecord, stepKey: string, status: AgentTodoStepStatus) => void
  todo: AgentTodoRecord
}

/**
 * One instance as a dense table: a header line carrying the whole summary, then
 * one row per step. The step's instructions are the second line of its own row
 * (wrapped) rather than a paragraph block, and its status is a select rather
 * than five buttons — a checklist is a list, so it reads as rows, and a long
 * one stays scannable.
 */
export const TodoInstanceCard = ({
  agent,
  currentUserId,
  isOrganizationAdmin,
  onCancel,
  onRun,
  onUpdateStep,
  todo,
}: TodoInstanceCardProps) => {
  const { t } = useTranslation('agents')
  const canChange = canChangeTodo(todo, agent, currentUserId, isOrganizationAdmin)
  const isCancellable = todo.status === 'open' || todo.status === 'running'
  const doneCount = todo.steps.filter((step) => step.status === 'completed').length
  const editable = canChange && todo.status !== 'cancelled'

  return (
    <article className="admin-card overflow-hidden">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5">
        <h3 className="min-w-0 break-words text-sm font-semibold text-[color:var(--tx)]">{todo.title}</h3>
        <Pill size="sm" tone={todoStatusTone(todo.status)}>{t(`todos.status.${todo.status}`)}</Pill>
        <Pill size="sm" tone="muted">{t(todo.visibility === 'private'
          ? 'todos.visibility.private' : 'todos.visibility.team')}</Pill>
        <span className="text-xs text-[color:var(--tx3)]">
          {t('todos.instances.progress', { done: doneCount, total: todo.steps.length, date: formatTodoTimestamp(todo.createdAt) })}
        </span>
        <TodoThreadLink threadId={todo.threadId} />
        {isCancellable ? (
          <div className="ml-auto flex shrink-0 gap-2">
            {!todo.activeRunId ? (
              <ChannelActionButton className="admin-button admin-button-primary" onClick={() => onRun(todo)} type="button">
                {t('todos.instances.runNow')}
              </ChannelActionButton>
            ) : null}
            {canChange ? (
              <ChannelActionButton className="admin-button admin-button-danger" onClick={() => onCancel(todo)} type="button">
                {t('todos.instances.cancelTodo')}
              </ChannelActionButton>
            ) : null}
          </div>
        ) : null}
      </div>

      <ol aria-label={t('todos.instances.stepsFor', { name: todo.title })} className="min-w-0 border-t border-[color:var(--sep)]">
        {todo.steps.map((step, index) => (
          <li
            className="grid min-w-0 grid-cols-[2rem_minmax(0,1fr)] border-t border-[color:var(--sep)] first:border-t-0 sm:grid-cols-[2rem_minmax(0,1fr)_auto_10rem]"
            key={step.id}
          >
            <span className="row-span-2 pt-2 text-center text-xs text-[color:var(--tx3)]">
              {index + 1}
            </span>
            <div className="min-w-0 break-words px-2 py-2">
              <div className="flex items-center gap-2 break-words text-sm font-medium text-[color:var(--tx)]">
                <TodoStepMark status={step.status} />
                {step.title}
              </div>
              <div className="whitespace-pre-wrap break-words text-xs leading-5 text-[color:var(--tx2)]">
                {step.note ? `${step.note} — ` : ''}{step.instructions}
              </div>
            </div>
            <div className="hidden whitespace-nowrap px-2 py-2 text-xs text-[color:var(--tx3)] sm:block">
              {step.updatedByActorType
                ? (step.updatedByActorType === 'agent'
                  ? t('todos.instances.changedByAgent')
                  : t('todos.instances.changedByPerson'))
                : t('todos.instances.notChangedYet')}
            </div>
            <div className="col-start-2 min-w-0 py-2 pl-2 pr-4 sm:col-start-auto sm:w-40 sm:text-right">
              {editable ? (
                <select
                  aria-label={t('todos.instances.stepStatusLabel', { number: index + 1, title: step.title })}
                  className="admin-input admin-input-sm w-full max-w-full text-xs sm:w-auto"
                  onChange={(event) =>
                    onUpdateStep(todo, step.key, event.target.value as AgentTodoStepStatus)}
                  value={step.status}
                >
                  {STEP_STATUSES.map((status) => (
                    <option key={status} value={status}>{t(`todos.stepStatus.${status}`)}</option>
                  ))}
                </select>
              ) : (
                <Pill size="sm" tone={stepStatusTone(step.status)}>{t(`todos.stepStatus.${step.status}`)}</Pill>
              )}
            </div>
          </li>
        ))}
      </ol>
    </article>
  )
}
