import type { PrismaClient } from '@prisma/client'
import { executorCodingSessionOwnerKey, reportedCodingModelCatalog } from '@nessie/executor-manage'
import {
  ExecutorCapabilityDescriptorSchema, ticketWorkCodingSessionContext,
  type ExecutorCodingAgentName, type ExecutorCodingModelCatalog, type ExecutorCodingSessionsFacts,
} from '@nessie/schemas'
import { ticketWorkThreadTitle } from '@nessie/team-admin'
import { deliveryReceipt, type ReviewerPolicy } from './ticket-work-delivery.js'
import { structuredCodingAgents } from './coding-session-tools.js'

export type TicketWorkCodingScope = {
  isolated?: boolean
  deliveryRequired?: boolean
  reviewer?: ReviewerPolicy
  agentId: string
  ticketQuestions?: boolean
  allowedRootNames: readonly string[]
  /** Claude Code and Codex as the computer offers them; never the terminal. */
  codingAgents: readonly ExecutorCodingAgentName[]
  /** The models and efforts each agent takes, from the reviewed facts; absent from an older computer's. */
  codingChoices?: Pick<ExecutorCodingSessionsFacts, 'models' | 'efforts'>
  modelCatalog?: ExecutorCodingModelCatalog
  contextId: string
  executorId: string
  organizationId: string
  ownerKey: string
  actorUserId: string
  runId: string
  taskId: string
  title: string
  workId: string
}

const TITLE_MAX = 120

/** The review session's title: how a start whose answer was lost is still known as the reviewer. */
export const ticketWorkReviewTitle = (title: string): string => `Review: ${title}`.slice(0, TITLE_MAX)

/** One scope per bound computer; Computers supplies its reviewed capabilities. */
export const loadTicketWorkCodingScopes = async (
  prisma: Pick<PrismaClient, 'agentTicketWork' | 'executorBinding' | 'executorAvailabilityCandidate'>,
  input: { runId: string; workId: string },
): Promise<TicketWorkCodingScope[]> => {
  const bindings = await prisma.executorBinding.findMany({
    where: { operationKey: 'mcp.call', runId: input.runId, ticketWorkId: input.workId },
    select: { executorId: true, candidateHandleDigest: true, capabilityRevision: { select: { descriptor: true } },
      executor: { select: { localMcp: true } } },
  })
  const work = await prisma.agentTicketWork.findUnique({
    where: { id: input.workId },
    select: { agentId: true, organizationId: true, taskId: true, policyId: true, deliveryReceipt: true,
      project: { select: { ticketIsolation: { select: { machineId: true, root: true, configDigest: true } } } },
      task: { select: { externalLink: { select: { externalKey: true } }, title: true } } },
  })
  if (!work) return []
  const scopes: TicketWorkCodingScope[] = []
  for (const binding of bindings) {
    const descriptor = ExecutorCapabilityDescriptorSchema.safeParse(binding.capabilityRevision.descriptor)
    const facts = descriptor.success ? descriptor.data.codingSessions : undefined
    const candidate = await prisma.executorAvailabilityCandidate.findUnique({
      where: { handleDigest: binding.candidateHandleDigest }, select: { actorUserId: true },
    })
    if (!facts || !candidate) continue
    const isolated = work.project.ticketIsolation
    if (isolated && (binding.executorId !== isolated.machineId || isolated.configDigest !== facts.configDigest
      || !facts.rootNames.includes(isolated.root) || !facts.agents.includes('codex'))) continue
    // Existing sessions retain their namespace through the configuration migration.
    const contextId = ticketWorkCodingSessionContext(work.policyId ?? input.workId, work.taskId)
    const modelCatalog = isolated ? undefined
      : reportedCodingModelCatalog(binding.executor?.localMcp, facts.configDigest)
    scopes.push({
      deliveryRequired: Boolean(deliveryReceipt.parse(work.deliveryReceipt ?? {}).deliveryPolicy),
      agentId: work.agentId,
      ...(isolated ? { isolated: true, allowedRootNames: [isolated.root], codingAgents: ['codex' as const] }
        : { allowedRootNames: facts.rootNames, codingAgents: structuredCodingAgents(facts) }),
      ...(facts.models || facts.efforts ? { codingChoices: {
        ...(facts.models ? { models: facts.models } : {}), ...(facts.efforts ? { efforts: facts.efforts } : {}),
      } } : {}),
      ...(modelCatalog ? { modelCatalog } : {}),
      contextId, executorId: binding.executorId, organizationId: work.organizationId,
      ownerKey: executorCodingSessionOwnerKey(binding.executorId, {
        actorUserId: candidate.actorUserId, agentId: work.agentId, contextId,
      }),
      actorUserId: candidate.actorUserId, runId: input.runId, taskId: work.taskId,
      ticketQuestions: facts.ticketQuestions,
      title: ticketWorkThreadTitle(work.task).slice(0, TITLE_MAX), workId: input.workId,
    })
  }
  return scopes
}
