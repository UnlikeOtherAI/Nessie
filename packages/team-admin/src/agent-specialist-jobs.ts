import { specialistHumanEntitlements } from './specialist-human-authority.js'
import type { PrismaClient } from '@prisma/client'
import { canUserReadRunDerivedRecord } from '@nessie/runtime'
import { GenericWorkerAssignmentSchema, GenericWorkerResultSchema } from '@nessie/schemas'
import type { AgentSpecialistGraph, AuthorizedActionContext } from '@nessie/schemas'
import { AgentSpecialistError, resolveSpecialistViewer } from './agent-specialist-access.js'

const canReadRun = async (prisma: PrismaClient, context: AuthorizedActionContext, runId: string) =>
  canUserReadRunDerivedRecord(prisma, {
    liveEntitlements: await specialistHumanEntitlements(prisma, context),
    organizationId: context.tenant.organizationId, userId: context.actor.actorId,
    uoaIdentity: context.actionContext.uoaIdentity, runId,
  })

/** A temporary identity is reachable only through this exact supervised run. */
export const canReadTemporaryDelegationRun = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  agentId: string,
  runId: string,
): Promise<boolean> => {
  let viewer: Awaited<ReturnType<typeof resolveSpecialistViewer>>
  try { viewer = await resolveSpecialistViewer(prisma, context) } catch (error) {
    if (error instanceof AgentSpecialistError) return false
    throw error
  }
  const run = await prisma.run.findFirst({
    where: {
      id: runId, agentId,
      delegationInvocation: {
        organizationId: viewer.actor.organizationId, kind: 'temporary', targetAgentId: agentId,
        rootRun: { agent: viewer.where },
      },
    },
    select: { delegationInvocation: { select: { rootRunId: true, parentRunId: true } } },
  })
  const invocation = run?.delegationInvocation
  return Boolean(invocation
    && await canReadRun(prisma, context, invocation.rootRunId)
    && await canReadRun(prisma, context, invocation.parentRunId)
    && await canReadRun(prisma, context, runId))
}

export const listSpecialistGraphJobs = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  agentId: string,
): Promise<AgentSpecialistGraph['jobs']> => {
  const viewer = await resolveSpecialistViewer(prisma, context)
  const assignments = await prisma.agentDelegation.findMany({
    where: {
      organizationId: context.tenant.organizationId,
      OR: [{ coordinatorAgentId: agentId }, { targetAgentId: agentId }],
      rootRun: { agent: viewer.where },
    },
    distinct: ['rootRunId'], orderBy: { createdAt: 'desc' }, take: 20,
    select: { rootRun: { select: { id: true, createdAt: true, status: true, cancelRequestedAt: true } } },
  })
  const jobs: AgentSpecialistGraph['jobs'] = []
  for (const { rootRun } of assignments) {
    if (!await canReadRun(prisma, context, rootRun.id)) continue
    const active = await prisma.agentDelegation.findFirst({
      where: { rootRunId: rootRun.id, status: { in: ['queued', 'working', 'awaiting_input'] } },
      select: { id: true },
    })
    const continuation = await prisma.run.findFirst({
      where: {
        OR: [{ id: rootRun.id }, { delegationRootRunId: rootRun.id }],
        status: { in: ['pending', 'running', 'waiting_input', 'waiting_approval'] },
      },
      orderBy: { createdAt: 'desc' }, select: { status: true },
    })
    jobs.push({
      rootRunId: rootRun.id, createdAt: rootRun.createdAt.toISOString(),
      status: rootRun.cancelRequestedAt ? 'cancelled' : continuation?.status ?? (active ? 'running' : rootRun.status),
    })
  }
  return jobs
}

/** Actual job branches have the same destination + disclosure checks as runs. */
export const addSpecialistJobGraph = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  graph: AgentSpecialistGraph,
  rootRunId: string,
): Promise<void> => {
  const viewer = await resolveSpecialistViewer(prisma, context)
  const root = await prisma.run.findFirst({
    where: { id: rootRunId, agent: viewer.where }, include: { agent: true },
  })
  if (!root || !await canReadRun(prisma, context, rootRunId)) {
    throw new AgentSpecialistError('SPECIALIST_JOB_NOT_FOUND', 'Delegation job not found.', 404)
  }
  const involved = await prisma.agentDelegation.findFirst({
    where: {
      rootRunId, organizationId: context.tenant.organizationId,
      OR: [{ coordinatorAgentId: graph.rootAgentId }, { targetAgentId: graph.rootAgentId }],
    },
    select: { id: true },
  })
  if (!involved) throw new AgentSpecialistError('SPECIALIST_JOB_NOT_FOUND', 'Delegation job not found.', 404)
  graph.rootRunId = rootRunId
  const assignments = await prisma.agentDelegation.findMany({
    where: { organizationId: context.tenant.organizationId, rootRunId },
    orderBy: [{ depth: 'asc' }, { createdAt: 'asc' }],
    include: { targetAgent: true },
  })
  const visible = new Set((await prisma.agent.findMany({ where: viewer.where, select: { id: true } })).map((a) => a.id))
  const nodes = new Map(graph.nodes.map((node) => [node.agentId, node]))
  const reached = new Set([root.agentId])
  // Actual job ancestry survives later roster edits. Seed its authorized root
  // independently, then reach descendants only through readable assignments.
  if (!nodes.has(root.agentId)) {
    if (graph.nodes.length >= 80) { graph.truncated = true; return }
    const node = {
      agentId: root.agentId, name: root.agent.name, role: root.agent.role,
      provider: root.agent.provider, model: root.agent.model, status: root.status,
      canEdit: await viewer.canEdit(root.agent), runId: root.id,
    }
    nodes.set(root.agentId, node)
    graph.nodes.push(node)
  }
  const rootNode = nodes.get(root.agentId)!
  rootNode.runId = root.id
  rootNode.status = root.status
  for (const assignment of assignments) {
    if (!reached.has(assignment.coordinatorAgentId)
      || !await canReadRun(prisma, context, assignment.parentRunId)
      || assignment.targetRunId && !await canReadRun(prisma, context, assignment.targetRunId)) continue
    const temporary = assignment.kind === 'temporary'
    const target = assignment.targetAgent
    if (!temporary && !visible.has(target.id)) continue
    const worker = assignment.workerAssignment ? GenericWorkerAssignmentSchema.parse(assignment.workerAssignment) : null
    if (!nodes.has(target.id)) {
      if (graph.nodes.length >= 80 || graph.edges.length >= 160) { graph.truncated = true; continue }
      const node = {
        agentId: target.id, name: target.name, role: target.role,
        provider: worker?.model.provider ?? target.provider, model: worker?.model.model ?? target.model,
        status: assignment.status, canEdit: !temporary && await viewer.canEdit(target),
        temporary, ...(assignment.targetRunId ? { runId: assignment.targetRunId } : {}),
      }
      nodes.set(target.id, node)
      graph.nodes.push(node)
    } else if (worker?.executionIdentity !== 'same_principal') {
      const node = nodes.get(target.id)!
      if (assignment.targetRunId) node.runId = assignment.targetRunId
      node.status = assignment.status
      if (worker) { node.provider = worker.model.provider; node.model = worker.model.model }
    }
    reached.add(target.id)
    const resultState = GenericWorkerResultSchema.shape.state.safeParse(
      (assignment.workerResult as { state?: unknown } | null)?.state)
    const reportedState = resultState.success ? resultState.data : null
    const presentedState = ['failed', 'cancelled'].includes(assignment.status) ? 'blocked'
      : reportedState === 'complete' && assignment.status !== 'completed' ? null : reportedState
    graph.assignments.push({
      invocationId: assignment.id, agentId: target.id, coordinatorAgentId: assignment.coordinatorAgentId,
      runId: assignment.targetRunId, status: assignment.status,
      ...(worker ? { worker: { executionIdentity: worker.executionIdentity, task: worker.task,
        resultState: presentedState } } : {}),
    })
    if (assignment.coordinatorAgentId !== target.id && !graph.edges.some((edge) =>
      edge.coordinatorAgentId === assignment.coordinatorAgentId && edge.specialistAgentId === target.id)) {
      if (graph.edges.length >= 160) { graph.truncated = true; continue }
      graph.edges.push({
        id: assignment.id, coordinatorAgentId: assignment.coordinatorAgentId, specialistAgentId: target.id,
        purpose: target.role, enabled: true, canEdit: false, canRemove: false, temporary,
      })
    }
  }
}
