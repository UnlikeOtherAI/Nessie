import { resolveRunAgentTodoScope } from './delegated-run-scopes.js'
import { hasPersonalAgentTodoScope, type AuthorizedActionContext } from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  AgentTodoScheduledConfigError,
  agentTodoScopeWhere,
  buildScheduledAgentTodoKickoff,
  claimAgentTodoForRun,
  materializeScheduledAgentTodosForRun,
  readAgentTodoKickoff,
  readAgentTodoScheduledKickoff,
} from '@nessie/team-admin'

import { invocationExecutorToken } from './lifecycle.js'
import { recordTriggerHealthFailureInTransaction } from '../../control/trigger-health.js'
import type { RunContext } from './types.js'

/**
 * Turn an agent-todo kickoff on the trigger message into this run's prompt.
 *
 * Two shapes reach here and they are deliberately different. A "Run now" on one
 * checklist item only *identifies* the instance while it is pending, so the
 * claim happens inside the executing run — a queued cancel then cannot strand a
 * checklist under a run that never started. A scheduled kickoff instead
 * materialises this occurrence's items and rewrites the prompt from them plus
 * whatever is still open from earlier occurrences, so the model sees the
 * backlog rather than only today's list.
 *
 * Returns the prompt to run with — the caller's own when neither kickoff is
 * present. The rewritten prompt is persisted onto the trigger message so the
 * thread, a restart and a continuation all read the same words.
 */
export const resolveAgentTodoKickoffPrompt = async (
  prisma: PrismaClient,
  context: RunContext,
  input: {
    actorContext?: AuthorizedActionContext
    messageId: string
    metadata: Prisma.JsonValue | null
    prompt: string
  },
): Promise<string> => {
  const todoKickoff = readAgentTodoKickoff(input.metadata)
  const scheduledTodoKickoff = readAgentTodoScheduledKickoff(input.metadata)
  if (!todoKickoff && !scheduledTodoKickoff) return input.prompt
  const scope = resolveRunAgentTodoScope(context, input.actorContext)
  if (!scope) throw new Error('Private to-dos require their author’s own agent conversation.')
  if (todoKickoff) {
    const saved = scope.principalUserId && !hasPersonalAgentTodoScope(context.agent)
      ? await prisma.agentTodo.findFirst({
          where: { id: todoKickoff.todoId, agentId: context.agent.id,
            organizationId: context.channel.organizationId, teamId: scope.teamId,
            OR: [{ principalUserId: null }, { principalUserId: scope.principalUserId }] },
          select: { principalUserId: true },
        }) : null
    const targetScope = saved?.principalUserId === null
      ? { ...scope, principalUserId: null } : scope
    await claimAgentTodoForRun(prisma, {
      ...targetScope,
      agentId: context.agent.id,
      organizationId: context.channel.organizationId,
      runId: context.run.id,
      threadId: context.run.threadId,
      todoId: todoKickoff.todoId,
    })
  }

  if (!scheduledTodoKickoff) return input.prompt

  try {
    const todos = await materializeScheduledAgentTodosForRun(prisma, {
      ...scope,
      agentId: context.agent.id,
      organizationId: context.channel.organizationId,
      runId: context.run.id,
      threadId: context.run.threadId,
      executorToken: invocationExecutorToken(context.run.id),
      templateRefs: scheduledTodoKickoff.todoTemplates,
    })
    const historic = await prisma.agentTodo.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { createdAt: true, id: true, title: true },
      where: {
        agentId: context.agent.id,
        id: { notIn: todos.map((todo) => todo.id) },
        organizationId: context.channel.organizationId,
        ...agentTodoScopeWhere(scope),
        status: { in: ['open', 'running'] },
        templateId: { in: scheduledTodoKickoff.todoTemplateIds },
      },
    })
    const prompt = buildScheduledAgentTodoKickoff(
      todos,
      historic.map((todo) => ({
        age: `${Math.floor((Date.now() - todo.createdAt.getTime()) / 86_400_000)}d`,
        id: todo.id,
        title: todo.title,
      })),
    )
    await prisma.message.update({
      where: { id: input.messageId },
      data: { content: prompt },
    })
    return prompt
  } catch (error) {
    if (error instanceof AgentTodoScheduledConfigError) {
      const token = invocationExecutorToken(context.run.id)
      await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${error.triggerId}::uuid FOR NO KEY UPDATE`
        const [owner] = await tx.$queryRaw<{ id: string }[]>`
          SELECT r.id FROM runs r JOIN agent_trigger_deliveries d ON d.id = r.trigger_delivery_id
          JOIN agent_triggers t ON t.id = d.trigger_id AND t.launch_revision = d.launch_revision
          WHERE r.id = ${context.run.id}::uuid AND t.id = ${error.triggerId}::uuid
            AND r.executor_token = ${token}::uuid AND r.status = 'running' AND r.cancel_requested_at IS NULL
          FOR NO KEY UPDATE OF r`
        if (owner) await recordTriggerHealthFailureInTransaction(tx, { error, triggerId: error.triggerId })
      })
    }
    throw error
  }
}
