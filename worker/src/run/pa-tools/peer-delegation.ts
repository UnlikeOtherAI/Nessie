import { inheritedRunFinancialBoundary } from '@nessie/db'
import { canModifyProject, createBoard } from '@nessie/team-admin'
import { Prisma } from '@prisma/client'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import {
  BasisScopeSchema,
  PrivateConversationSourceSchema,
} from '../execute/disclosure-basis.js'
import { resolveActingMember } from './access.js'
import { actingFaceOf, resolveOperatorProjectCall } from './project-operator.js'
import { withBoardTypes } from './ticket-hierarchy-lines.js'
import { formatBoardStructureLines } from './tool-output.js'
import { assertProjectWriteDestination, projectFor, ticketProjectIdFor } from './ticket-context.js'
import { nextConversationDeliveryHop } from './agent-conversation-delivery.js'
import { requireConsumedSources } from './tool-message-basis.js'

const MAX_PEER_DELEGATION_DEPTH = 4
const DelegateInput = z.object({ agentId: z.string().uuid(), brief: z.string().trim().min(1).max(8_000) })
const BoardInput = z.object({
  name: z.string().trim().min(1).max(120),
  // The Personal Assistant always names it; of the others, only the
  // project-operator arm reaches another project than this channel's.
  projectId: z.string().uuid().optional(),
  iconEmoji: z.string().nullable().optional(),
  style: z.enum(['kanban', 'scrum']).optional(),
})

const requesterAndProject = async (context: BuiltinToolRuntimeContext) => {
  const projectId = context.channel.projectId
  if (!projectId) throw new Error('This capability is available only inside a project channel.')
  if (context.agentKind !== 'shared' || context.actorContext.actor.actorType !== 'user') {
    throw new Error('Only an ordinary agent on behalf of the requesting person may collaborate here.')
  }
  const effectiveUserId = context.actorContext.actionContext.effectiveUserId
  if (effectiveUserId && effectiveUserId !== context.actorContext.actor.actorId) {
    throw new Error('The requester identity does not match this durable delegation.')
  }
  const binding = await context.prisma.agentBinding.count({
    where: { agentId: context.agentId, channelId: context.channel.id },
  })
  if (binding === 0) throw new Error('This agent is no longer bound to this project channel.')
  const member = await resolveActingMember(context)
  if (!(await canModifyProject(context.prisma, member, projectId))) {
    throw new Error('A current member of this project must authorize this collaboration.')
  }
  return { member, projectId }
}

export const runAgentPeerDelegateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = DelegateInput.parse(input)
  const depth = context.run.peerDelegationDepth ?? 0
  if (depth >= MAX_PEER_DELEGATION_DEPTH) {
    throw new Error('This review has reached its bounded peer-delegation limit.')
  }
  const { member, projectId } = await requesterAndProject(context)
  const nextDepth = await nextConversationDeliveryHop(context)
  const target = await context.prisma.agent.findFirst({
    where: {
      id: args.agentId,
      organizationId: member.organizationId,
      systemManaged: false,
      agentKind: 'shared',
      bindings: { some: { channelId: context.channel.id } },
    },
    select: { id: true, name: true },
  })
  if (!target || target.id === context.agentId) {
    throw new Error('Choose another ordinary agent already bound to this project channel.')
  }
  const correlationId = `peer:${context.run.id}:${context.toolCallId ?? args.agentId}`
  const consumedSources = requireConsumedSources(context)
  const basis = BasisScopeSchema.array().parse(consumedSources.list())
  const disclosureSources = PrivateConversationSourceSchema.array().parse(
    consumedSources.privateConversationSources(),
  )
  // The peer's run is this run's child (docs/standards/financial-boundary.md).
  const financialBoundary = await inheritedRunFinancialBoundary(context.prisma, {
    agentId: target.id, parentRunId: context.run.id,
  })
  let mail: { id: string }
  try {
    mail = await context.prisma.agentMailboxMessage.create({
      data: {
        actorId: member.userId,
        actorType: 'user',
        basis: basis as Prisma.InputJsonValue,
        disclosureSources: disclosureSources as Prisma.InputJsonValue,
        body: args.brief,
        channelId: context.channel.id,
        correlationId,
        financialBoundary,
        fromAgentId: context.agentId,
        organizationId: member.organizationId,
        peerDelegationDepth: nextDepth,
        // The authenticated tuple is immutable run provenance. Its later
        // Ledger use still verifies the original human's live account link,
        // so this does not create a second identity authority or store a token.
        ...(context.actorContext.actionContext.uoaIdentity
          ? { uoaIdentity: context.actorContext.actionContext.uoaIdentity }
          : {}),
        subject: `Project review: ${projectId}`,
        threadId: context.run.threadId,
        toAgentId: target.id,
      },
      select: { id: true },
    })
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error
    const existing = await context.prisma.agentMailboxMessage.findFirst({
      where: { correlationId, organizationId: member.organizationId, toAgentId: target.id }, select: { id: true },
    })
    if (!existing) throw error
    mail = existing
  }
  return { toolName: 'agent_peer_delegate', inputSummary: `agentId=${target.id}`, outputPreview: `Asked ${target.name} for a bounded project review. mailboxMessageId=${mail.id} depth=${nextDepth}` }
}

/**
 * The Personal Assistant works across projects, so it names one (from
 * project_list) and makes the board as the person asking, through the gate
 * every ticket tool's PA arm uses (`projectFor`) — which is
 * `POST /api/projects/:projectId/boards`'s `requireProjectModifier`, since the
 * people who may change a project are the people who may read it.
 */
const personalAssistantBoardProject = async (
  context: BuiltinToolRuntimeContext,
  named: string | undefined,
) => {
  const projectId = ticketProjectIdFor(context, named)
  const member = await resolveActingMember(context)
  await projectFor(context, member, projectId)
  return { member, projectId }
}

export const runTicketBoardCreateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { projectId: named, ...args } = BoardInput.parse(input)
  // The operator's call re-checks its whole arm and may name a project the
  // person can change, as may the Personal Assistant; the lend's stays in
  // this channel's project.
  const operator = await resolveOperatorProjectCall(context, 'ticket_board_create', named)
  const personalAssistant = !operator && actingFaceOf(context) === 'personal_assistant'
  if (!operator && !personalAssistant && named !== undefined && named !== context.channel.projectId) {
    throw new Error('This agent may create a board only in the project that owns this channel. Omit projectId.')
  }
  const { member, projectId } = operator
    ?? (personalAssistant
      ? await personalAssistantBoardProject(context, named)
      : await requesterAndProject(context))
  await assertProjectWriteDestination(context, {
    organizationId: member.organizationId,
    projectId,
  })
  const board = await createBoard(
    context.prisma,
    { id: projectId, organizationId: member.organizationId },
    { ...args, createdByUserId: member.userId },
  )
  if ('error' in board) throw new Error('Unable to create this board.')
  return {
    toolName: 'ticket_board_create',
    inputSummary: `projectId=${projectId} name=${args.name}`,
    // The columns it starts with, by id, so they are renamed and recategorised
    // with ticket_board_column_update rather than guessed at.
    outputPreview: [
      'Created board:',
      ...formatBoardStructureLines((await withBoardTypes(context.prisma, [board]))[0] ?? board),
    ].join('\n'),
  }
}
