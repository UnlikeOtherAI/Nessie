import { agentTodoScopeWhere, type AgentTodoScope } from './agent-todo-scope.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { parseAgentTodoSteps, serializeAgentTodoSteps } from '@nessie/db'
import {
  type AgentTodoActorType,
  type AgentTodoRecord,
  type AgentTodoStepProgress,
  type AgentTodoStepStatus,
} from '@nessie/schemas'

import {
  AGENT_TODO_ERROR_CODES,
  AgentTodoError,
} from './agent-todo-errors.js'
import { getAgentTodo } from './agent-todo-instances.js'
import { acquireAgentTodoLock } from './agent-todo-lock.js'
import { TERMINAL_RUN_STATUSES } from './agent-todo-run-statuses.js'
import type { AgentVisibilityScope } from './agent-record.js'

type PrismaLike = PrismaClient | Prisma.TransactionClient

type StepAddress =
  | { key: string; stepId?: never }
  | { key?: never; stepId: string }

const TERMINAL_STEP_STATUSES: AgentTodoStepStatus[] = [
  'completed',
  'failed',
  'skipped',
]

const withTransaction = async <T>(
  prisma: PrismaLike,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> => {
  if ('$transaction' in prisma) return prisma.$transaction(work)
  return work(prisma)
}

export const updateAgentTodoStep = async (
  prisma: PrismaLike,
  input: StepAddress & AgentTodoScope & {
    actor: { id: string; type: AgentTodoActorType }
    agentId: string
    note?: string | null
    /** Omission preserves counts; null clears them. Validated by the caller's schema. */
    progress?: AgentTodoStepProgress | null
    organizationId: string
    /** Required for worker writes, so ownership is checked under the step lock. */
    requiredLiveRunId?: string
    status: AgentTodoStepStatus
    todoId: string
    visibility?: AgentVisibilityScope & { teamId: string }
  },
): Promise<AgentTodoRecord> =>
  withTransaction(prisma, async (tx) => {
    await acquireAgentTodoLock(tx, input.todoId)

    const todo = await tx.agentTodo.findFirst({
      select: { id: true, status: true, steps: true },
      where: {
        ...(input.requiredLiveRunId !== undefined
          ? {
              activeRun: { is: { status: { notIn: TERMINAL_RUN_STATUSES } } },
              activeRunId: input.requiredLiveRunId,
            }
          : {}),
        agentId: input.agentId,
        id: input.todoId,
        organizationId: input.organizationId,
        ...agentTodoScopeWhere(input),
      },
    })
    if (!todo) {
      if (input.requiredLiveRunId !== undefined) {
        throw new AgentTodoError(
          AGENT_TODO_ERROR_CODES.TODO_UNAVAILABLE,
          'This to-do is not actively owned by this run.',
        )
      }
      throw new AgentTodoError(
        AGENT_TODO_ERROR_CODES.NOT_FOUND,
        'To-do not found.',
      )
    }
    if (todo.status === 'cancelled') {
      throw new AgentTodoError(
        AGENT_TODO_ERROR_CODES.CANCELLED,
        'This to-do was cancelled and its steps can no longer be changed.',
      )
    }

    const steps = parseAgentTodoSteps(todo.steps)
    const stepIndex = steps.findIndex((candidate) =>
      input.stepId ? candidate.id === input.stepId : candidate.key === input.key,
    )
    const step = stepIndex >= 0 ? steps[stepIndex] : undefined
    if (!step) {
      throw new AgentTodoError(
        AGENT_TODO_ERROR_CODES.STEP_NOT_FOUND,
        'To-do step not found.',
      )
    }

    if (
      input.actor.type === 'agent'
      && TERMINAL_STEP_STATUSES.includes(step.status)
      && step.updatedByActorType === 'user'
    ) {
      throw new AgentTodoError(
        AGENT_TODO_ERROR_CODES.HUMAN_TERMINAL_STATUS,
        'A person set this step\'s terminal status; the agent cannot overwrite it.',
      )
    }

    const completedAt = TERMINAL_STEP_STATUSES.includes(input.status)
      ? new Date()
      : null
    const updatedStep = {
      ...step,
      completedAt,
      ...(input.note !== undefined ? { note: input.note } : {}),
      ...(input.progress !== undefined
        ? { progress: input.progress as Prisma.JsonValue | null }
        : {}),
      status: input.status,
      updatedByActorId: input.actor.id,
      updatedByActorType: input.actor.type,
    }
    const nextSteps = steps.map((candidate, idx) => (idx === stepIndex ? updatedStep : candidate))
    const unfinishedSteps = nextSteps.filter((candidate) => !TERMINAL_STEP_STATUSES.includes(candidate.status)).length
    const todoStatusPatch =
      unfinishedSteps === 0
        ? { completedAt: new Date(), status: 'completed' as const }
        : todo.status === 'completed'
          ? { completedAt: null, status: 'open' as const }
          : {}
    await tx.agentTodo.update({
      data: {
        steps: serializeAgentTodoSteps(nextSteps),
        ...todoStatusPatch,
      },
      where: { id: input.todoId },
    })

    const current = await getAgentTodo(tx, input)
    if (!current) {
      throw new AgentTodoError(
        AGENT_TODO_ERROR_CODES.NOT_FOUND,
        'To-do not found.',
      )
    }
    return current
  })
