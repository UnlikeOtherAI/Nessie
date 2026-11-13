import { Skeleton } from '../../primitives/Skeleton'
import { z } from 'zod'
import { useTranslation } from 'react-i18next'

import { useAgentTodoById } from '../../../facades/agent-todos/hooks'
import type { AgentTodoRecord, AgentTodoStepRecord } from '@nessie/schemas'
import { TodoStepMark } from '../agents/todos/TodoStepMark'
import { Pill } from '../../primitives/Pill'
import { ChatCardShell } from '../../shared/ChatCardShell'

const TodoRefSchema = z.object({ todoId: z.string().uuid() })

/** How many steps that have not started are shown before the rest fold. */
const PENDING_SHOWN = 2

/**
 * Chat metadata deliberately carries only an opaque id. The entitled API read
 * decides whether this viewer may see the checklist; a 404 is rendered as an
 * honest neutral state rather than leaking the original step content.
 */
export const TodoProgressCard = ({
  metadata,
}: {
  metadata: Record<string, unknown> | undefined
}) => {
  const parsed = TodoRefSchema.safeParse(metadata?.todoRef)
  const todoId = parsed.success ? parsed.data.todoId : undefined
  const todoQuery = useAgentTodoById(todoId)

  return <TodoProgressCardView todo={todoQuery.data} todoId={todoId} unavailable={todoQuery.isError} />
}

/**
 * A step's count: "37 of 61", or "212 found" when there is no total, then how
 * many failed. Numbers are what the agent recorded, never derived here.
 */
const StepCount = ({ step }: { step: AgentTodoStepRecord }) => {
  const { t, i18n } = useTranslation('channels')
  const progress = step.progress
  if (!progress) return null
  const number = (value: number): string => value.toLocaleString(i18n.resolvedLanguage ?? 'en-GB')
  const counted = progress.total !== undefined
    ? t('todo.progressOf', { done: number(progress.done), total: number(progress.total) })
    : progress.unit ? `${number(progress.done)} ${progress.unit}` : number(progress.done)
  const failed = progress.failed ?? 0
  return (
    <span className="todo-card-count">
      {counted}
      {failed > 0 ? (
        <>
          {' · '}
          <span className="todo-card-count-failed">
            {t('todo.progressFailed', { count: failed, formatted: number(failed) })}
          </span>
        </>
      ) : null}
    </span>
  )
}

const StepRow = ({ step }: { step: AgentTodoStepRecord }) => (
  <li className="todo-card-step" data-status={step.status} data-testid={`todo-progress-step-${step.key}`}>
    <TodoStepMark status={step.status} />
    <span className="todo-card-step-title">{step.title}</span>
    <StepCount step={step} />
    {step.note && (step.status === 'pending' || step.status === 'running' || step.status === 'failed') ? (
      <span className="todo-card-note">{step.note}</span>
    ) : null}
  </li>
)

export const TodoProgressCardView = ({
  todo,
  todoId,
  unavailable,
}: {
  todo: AgentTodoRecord | undefined
  todoId?: string
  unavailable: boolean
}) => {
  const { t } = useTranslation('channels')
  if (!todoId) return null
  if (unavailable) {
    return <div className="mt-2 text-xs text-[color:var(--tx3)]" data-testid="todo-progress-unavailable">{t('todo.unavailable')}</div>
  }
  if (!todo) return <Skeleton className="mt-2" label={t('todo.loading')} variant="detail" />
  const complete = todo.steps.filter((step) => step.status === 'completed').length
  // Started steps and pending notes stay visible. Only an untouched tail folds.
  const pending = todo.steps.filter((step) => step.status === 'pending' && !step.note)
  const folded = new Set(pending.slice(PENDING_SHOWN).map((step) => step.id))
  const shown = todo.steps.filter((step) => !folded.has(step.id))
  const rest = todo.steps.filter((step) => folded.has(step.id))

  return (
    <ChatCardShell className="todo-card" testId="todo-progress-card">
      <div className="todo-card-head">
        <span className="todo-card-title">{todo.title}</span>
        <Pill size="sm" tone={todo.status === 'completed' ? 'success' : 'accent'}>{t(`todo.status.${todo.status}`)}</Pill>
      </div>
      <p className="todo-card-summary">{t('todo.stepsCompleted', { complete, count: todo.steps.length })}</p>
      <ol aria-label={t('todo.stepsLabel', { title: todo.title })} className="todo-card-steps">
        {shown.map((step) => <StepRow key={step.id} step={step} />)}
      </ol>
      {rest.length > 0 ? (
        <details className="agent-card-details todo-card-more">
          <summary onClick={(event) => event.stopPropagation()}>
            {t('todo.moreSteps', { count: rest.length })}
          </summary>
          <ol aria-label={t('todo.moreStepsLabel', { title: todo.title })} className="todo-card-steps">
            {rest.map((step) => <StepRow key={step.id} step={step} />)}
          </ol>
        </details>
      ) : null}
    </ChatCardShell>
  )
}
