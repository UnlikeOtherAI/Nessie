import { canSaveAgentTodoTemplate, stampAgentTodoRead } from '../execute/agent-todo-disclosure.js'
import { resolveRunAgentTodoScope } from '../execute/delegated-run-scopes.js'
import { openApprovalCard } from '../approval-card.js'
import {
  AGENT_TODO_APPROVAL_EXPIRY_MS,
  AGENT_TODO_MAX_STEPS,
  AGENT_TODO_STEP_NOTE_MAX,
  AgentTodoStepProgressUpdateSchema,
  AgentTodoStepStatusSchema,
  AgentTodoTemplateRecordSchema,
  AgentTodoTemplateProposalInputSchema,
  AgentTodoTemplateStepInputSchema,
  AgentTodoTemplateStepKeySchema,
  APPROVAL_ACTIONS,
  hasPersonalAgentTodoScope,
} from '@nessie/schemas'
import {
  createAgentTodoTemplate,
  createApprovalRequestOnce,
  startAgentTodoForRun,
  updateAgentTodoStep,
  publishAgentTodoUpdated,
} from '@nessie/team-admin'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveRunTeamId } from './access.js'

const TodoStartInputSchema = z.object({
  steps: z.array(AgentTodoTemplateStepInputSchema)
    .min(1)
    .max(AGENT_TODO_MAX_STEPS)
    .optional(),
  templateId: z.string().uuid().optional(),
  title: AgentTodoTemplateRecordSchema.shape.name.optional(),
  todoId: z.string().uuid().optional(),
}).strict().superRefine((value, issue) => {
  const fromTemplate = value.templateId !== undefined
    && value.todoId === undefined
    && value.steps === undefined
  const existing = value.templateId === undefined
    && value.todoId !== undefined
    && value.title === undefined
    && value.steps === undefined
  const standalone = value.templateId === undefined
    && value.todoId === undefined
    && value.title !== undefined
    && value.steps !== undefined
  if (!fromTemplate && !existing && !standalone) {
    issue.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        'Use templateId (optional title), todoId alone, or title with steps.',
    })
  }
})

const parseTodoStartInput = (input: Record<string, unknown>) => {
  const parsed = TodoStartInputSchema.safeParse(input)
  if (parsed.success) return parsed.data
  throw new Error(
    parsed.error.issues[0]?.message
      ?? 'Use templateId (optional title), todoId alone, or title with steps.',
  )
}

const TodoStepUpdateInputSchema = z.object({
  note: z.string().max(AGENT_TODO_STEP_NOTE_MAX).optional(),
  progress: AgentTodoStepProgressUpdateSchema,
  status: AgentTodoStepStatusSchema,
  stepKey: AgentTodoTemplateStepKeySchema,
  todoId: z.string().uuid(),
}).strict()

const parseTodoStepUpdateInput = (input: Record<string, unknown>) => {
  const parsed = TodoStepUpdateInputSchema.safeParse(input)
  if (parsed.success) return parsed.data
  const issue = parsed.error.issues[0]
  throw new Error(issue
    ? `${issue.path.length > 0 ? `${issue.path.join('.')}: ` : ''}${issue.message}`
    : 'That step update is not valid.')
}

const checklistOutput = (todo: Awaited<ReturnType<typeof startAgentTodoForRun>>): string =>
  JSON.stringify(todo, null, 2)

const todoScopeForTool = (context: BuiltinToolRuntimeContext) => {
  const scope = context.runContext
    ? resolveRunAgentTodoScope(context.runContext, context.actorContext)
    : context.agentKind === 'shared' ? { principalUserId: null, teamId: resolveRunTeamId(context) } : null
  if (!scope) throw new Error('Private to-dos require your own agent conversation.')
  return scope
}

/** An explicit shared id retains its saved team ownership inside a private DM. */
const scopeForExistingTodo = async (
  context: BuiltinToolRuntimeContext,
  scope: ReturnType<typeof todoScopeForTool>,
  todoId: string,
): Promise<ReturnType<typeof todoScopeForTool>> => {
  if (!scope.principalUserId || !context.runContext
    || hasPersonalAgentTodoScope(context.runContext.agent)) return scope
  const row = await context.prisma.agentTodo.findFirst({
    where: { id: todoId, agentId: context.agentId,
      organizationId: String(context.channel.organizationId), teamId: scope.teamId,
      OR: [{ principalUserId: null }, { principalUserId: scope.principalUserId }] },
    select: { principalUserId: true },
  })
  return row?.principalUserId === null ? { ...scope, principalUserId: null } : scope
}

const assertTodoPayloadSources = (
  context: BuiltinToolRuntimeContext,
  scope: ReturnType<typeof todoScopeForTool>,
): void => {
  if (canSaveAgentTodoTemplate(context.consumedSources, scope, context.channel.id,
    context.runContext?.agent ?? { id: context.agentId })) return
  if (scope.principalUserId) {
    throw new Error('Private checklist text must come from your own checklist or home conversation with this agent. This write was refused. Explain the source restriction to the person. Retrying, delegating or saving the text elsewhere cannot resolve it.')
  }
  throw new Error('Restricted information cannot be saved to this team checklist. Explain the source restriction to the person. Retrying, delegating or saving the text elsewhere cannot resolve it.')
}

const PROPOSAL_RESTRICTED_MESSAGE =
  'This conversation’s source restrictions prevent saving this template. '
  + 'A person can author one in this agent’s To-dos tab: New to-do → Save as template.'

/**
 * Shared templates refuse scoped sources. Personal templates accept only the
 * verified owner and exact home; their receipts retain that private scope.
 */
export const runTodoTemplateProposeTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AgentTodoTemplateProposalInputSchema.parse(input)
  const scope = todoScopeForTool(context)
  if (!canSaveAgentTodoTemplate(context.consumedSources, scope, context.channel.id,
    context.runContext?.agent ?? { id: context.agentId })) {
    throw new Error(PROPOSAL_RESTRICTED_MESSAGE)
  }
  const organizationId = String(context.channel.organizationId)
  if (scope.principalUserId) {
    const template = await createAgentTodoTemplate(context.prisma, {
      ...scope, agentId: context.agentId, organizationId,
      authorType: 'agent', createdByUserId: scope.principalUserId,
      description: args.description, name: args.name,
      proposedByRunId: context.run.id, status: 'active', steps: args.steps,
    })
    stampAgentTodoRead(context.consumedSources, scope)
    return {
      inputSummary: `template=${JSON.stringify(args.name)}`,
      outputPreview: JSON.stringify(template, null, 2),
      toolName: 'todo_template_propose',
    }
  }
  const { approval, approvers } = await createApprovalRequestOnce(context.prisma, {
    action: APPROVAL_ACTIONS.agentTodoTemplatePublish,
    actorContext: context.actorContext,
    channelId: context.channel.id,
    expiresInMs: AGENT_TODO_APPROVAL_EXPIRY_MS,
    // Equivalent proposals have no stable dedupe key — an agent naming the
    // same template twice is two genuinely new drafts — so `matches` never
    // fires and the per-requester ceiling, counted under the same lock, is
    // the control that stops the pile-up. That is why the lock keys on the
    // requester alone.
    lockKey: `todo-template-propose:${organizationId}:${context.agentId}`,
    matches: () => false,
    // The draft template is created inside the approval's locked transaction:
    // a refused or deduplicated ask must not leave a draft behind, and the
    // approval's context names the template it approves.
    prepare: async (tx) => {
      const template = await createAgentTodoTemplate(tx, {
        agentId: context.agentId,
        authorType: 'agent',
        createdByUserId: null,
        description: args.description,
        name: args.name,
        organizationId,
        principalUserId: null,
        proposedByRunId: context.run.id,
        status: 'draft',
        steps: args.steps,
        teamId: resolveRunTeamId(context),
      })
      return { context: { templateId: template.id, version: template.version } }
    },
    reason: `Agent-proposed to-do template: ${args.name}`,
    // Approval visibility can include a member. The required role is what
    // mirrors the organisation-administrator direct template-authoring route.
    requiredApproverRole: 'admin',
    requester: { agentId: context.agentId },
    runId: context.run.id,
  })
  // The creator already rang the administrators (they answer this, so they are told —
  // without the bell a proposal sat behind the Approvals badge until somebody
  // happened to look, and expired if nobody did). The badge is gone with the
  // page behind it, so the card is now the whole surface: in this room for an
  // administrator who is in it, and in the assistant conversation of each one who
  // is not.
  await openApprovalCard(context, {
    agentId: context.agentId,
    teamId: resolveRunTeamId(context),
    approverUserIds: approvers,
    content: `I have drafted a to-do template, **${args.name}**, and it needs an organisation administrator’s approval before it can be used.`,
    gate: {
      action: APPROVAL_ACTIONS.agentTodoTemplatePublish,
      approvalId: approval.id,
      status: 'pending',
    },
    organizationId,
    originChannelId: context.channel.id,
    originSystemChannelType: context.channel.systemChannelType ?? null,
    originThreadId: context.run.threadId,
  })

  return {
    inputSummary: `template=${JSON.stringify(args.name)}`,
    outputPreview: `Template proposal submitted for administrator review (approval ${approval.id}).`,
    toolName: 'todo_template_propose',
  }
}

/**
 * To-do mutations are shared team-admin operations. The worker supplies
 * only its immutable run identity, never an agent or run id from model input.
 */
export const runTodoStartTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = parseTodoStartInput(input)
  const homeScope = todoScopeForTool(context)
  const scope = args.todoId
    ? await scopeForExistingTodo(context, homeScope, args.todoId)
    : homeScope
  if (args.steps !== undefined || (args.templateId !== undefined && args.title !== undefined)) {
    assertTodoPayloadSources(context, scope)
  }
  const identity = {
    ...scope,
    agentId: context.agentId,
    organizationId: String(context.channel.organizationId),
    runId: context.run.id,
    threadId: context.run.threadId,
    visiblePrincipalUserId: homeScope.principalUserId,
    includeSharedWithPrivate: Boolean(homeScope.principalUserId && context.runContext
      && !hasPersonalAgentTodoScope(context.runContext.agent)),
  }
  const todo = args.templateId !== undefined
    ? await startAgentTodoForRun(context.prisma, {
        ...identity,
        templateId: args.templateId,
        title: args.title,
      })
    : args.todoId !== undefined
      ? await startAgentTodoForRun(context.prisma, { ...identity, todoId: args.todoId })
      : await startAgentTodoForRun(context.prisma, {
          ...identity,
          steps: args.steps ?? [],
          title: args.title ?? '',
      })

  stampAgentTodoRead(context.consumedSources, scope)
  await publishAgentTodoUpdated(
    context.realtimeTransport,
    {
      agentId: context.agentId,
      organizationId: String(context.channel.organizationId),
      ...scope,
      todoId: todo.id,
    },
  )

  return {
    inputSummary: `todoId=${todo.id}`,
    outputPreview: checklistOutput(todo),
    toolName: 'todo_start',
  }
}

export const runTodoStepUpdateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = parseTodoStepUpdateInput(input)
  const scope = await scopeForExistingTodo(context, todoScopeForTool(context), args.todoId)
  // Status is structural; even numeric measurements can disclose a source.
  if (args.note !== undefined || (args.progress !== undefined && args.progress !== null)) {
    assertTodoPayloadSources(context, scope)
  }
  const todo = await updateAgentTodoStep(context.prisma, {
    ...scope,
    actor: { id: context.agentId, type: 'agent' },
    agentId: context.agentId,
    key: args.stepKey,
    ...(args.note !== undefined ? { note: args.note } : {}),
    ...(args.progress !== undefined ? { progress: args.progress } : {}),
    organizationId: String(context.channel.organizationId),
    requiredLiveRunId: context.run.id,
    status: args.status,
    todoId: args.todoId,
  })
  stampAgentTodoRead(context.consumedSources, scope)
  await publishAgentTodoUpdated(
    context.realtimeTransport,
    {
      agentId: context.agentId,
      organizationId: String(context.channel.organizationId),
      ...scope,
      todoId: todo.id,
    },
  )
  return {
    inputSummary: `todoId=${todo.id} stepKey=${args.stepKey}`,
    outputPreview: checklistOutput(todo),
    toolName: 'todo_step_update',
  }
}
