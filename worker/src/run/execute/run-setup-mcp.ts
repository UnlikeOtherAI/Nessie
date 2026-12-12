import { advertisingToolset } from '../advertising-toolset.js'
import { createWorkerPersonReader } from '../person-displays.js'
import { prepareBoardResearchCrm } from '../board-research-crm.js'
import { attributionFromActorContext } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'

import type { DeepCrmContinuationInput } from '../deepcrm-continuation.js'
import type { DeepWaterHandoffGuard } from '../deepwater-handoff-guard.js'
import { createRunDeepWaterBinder } from '../deepwater-run-binder.js'
import { createRunAttachmentLoader } from '../first-party-attachments.js'
import { buildMcpToolset, type McpToolPolicy } from '../mcp-toolset.js'
import { isPersonalAssistantPresenceRun } from '../tool-policy.js'
import { resolveRunTeamId } from '../pa-tools/access.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * The decided DeepCRM approval this run continues: the approval resume put the
 * presser on `actorContext.approval` and the decision on the payload
 * (docs/plans/2026-09-28-deepcrm-agent-tools/approvals.md → "The effect —
 * resume as the presser"). Both must name the same approval.
 */
export const deepCrmContinuationOf = (payload: RunExecuteJobPayload): DeepCrmContinuationInput | null => {
  const approval = payload.actorContext.approval
  const decided = payload.deepCrmContinuation
  if (!decided || !approval?.approvalId || approval.approvalId !== decided.approvalId || !approval.approvalProof) {
    return null
  }
  return {
    approvalId: decided.approvalId,
    proof: approval.approvalProof,
    approverId: approval.approverId ?? null,
    approverIdentity: approval.approverIdentity ?? null,
    decision: decided.decision,
    note: decided.note ?? null,
  }
}

/** The run's connector toolset: every MCP row it may call, DeepWater's and DeepCRM's included. */
export const buildRunMcpToolset = async (
  deps: ExecutionDependencies,
  context: RunContext,
  payload: RunExecuteJobPayload,
  input: { deepWaterHandoffGuard: DeepWaterHandoffGuard; toolPolicy: McpToolPolicy },
) => {
  if (context.agent.recruitKey === 'advertising-agent') {
    return advertisingToolset(deps, context, payload)
  }
  const boardResearch = await prepareBoardResearchCrm(deps.prisma,
    { actorContext: payload.actorContext, runId: context.run.id }, deps.humanAuthorityAdmission)
  if (boardResearch) context.boardResearchWorkId = payload.actorContext.actionContext.ticketWorkId
  const toolset = await buildMcpToolset(
  deps.prisma,
  context.channel.organizationId,
  input.toolPolicy,
  payload.actorContext,
  {
    agentId: context.agent.id,
    agentKind: context.agent.agentKind,
    channelId: context.channel.id,
    selectedTeamId: resolveRunTeamId({ actorContext: payload.actorContext, channel: context.channel }),
    isPersonalAssistantPresence: isPersonalAssistantPresenceRun({
      agentKind: context.agent.agentKind,
      principalUserId: context.run.principalUserId,
      systemChannelType: context.channel.systemChannelType,
    }),
  },
  attributionFromActorContext(payload.actorContext, {
    agentId: context.agent.id,
    agentKind: context.agent.agentKind,
    runId: context.run.id,
  }),
  {
    consumedSources: context.consumedSources,
    recovery: { triggerId: context.run.triggerId ?? null, threadId: context.run.threadId, runId: context.run.id },
    deepWaterHandoffGuard: input.deepWaterHandoffGuard,
    deepWaterRunBinder: createRunDeepWaterBinder(deps, context, payload.actorContext),
    ledgerIdentity: deps.ledgerIdentity,
    ...(deps.mcpDispatch ? { dispatchMcpTool: deps.mcpDispatch } : {}),
    secretResolver: deps.mcpSecrets?.resolver,
    deepCrm: {
      boardResearch,
      uoaAssuranceResolver: deps.uoaAssuranceResolver,
      readPeople: createWorkerPersonReader(deps.prisma, { actorContext: payload.actorContext,
        organizationId: context.channel.organizationId,
        teamId: resolveRunTeamId({ actorContext: payload.actorContext, channel: context.channel }),
      }, deps.personDisplays),
      connection: deps.deepCrm ?? null,
      run: {
        runId: context.run.id,
        taskId: context.task.id,
        threadId: context.run.threadId,
        messageId: payload.messageId,
        interactive: payload.interactive === true,
        agentName: context.agent.name,
        channel: {
          id: context.channel.id,
          projectId: context.channel.projectId,
          systemChannelType: context.channel.systemChannelType,
        },
      },
      continuation: deepCrmContinuationOf(payload),
      realtime: deps.realtimeTransport,
    },
    firstParty: {
      loadAttachment: createRunAttachmentLoader(deps.prisma, {
        consumedSources: context.consumedSources,
        organizationId: context.channel.organizationId,
        channelId: context.channel.id,
        owningTeamId: context.channel.owningTeamId ?? null,
        actorContext: payload.actorContext,
      }),
    },
  },
)
  if (boardResearch) {
    toolset.entries.splice(0, toolset.entries.length, ...toolset.entries.filter(entry => entry.deepCrm?.role === 'tool'))
    context.boardResearchMcpNames = new Set(toolset.entries.map(entry => entry.exposedName))
  }
  return toolset
}
