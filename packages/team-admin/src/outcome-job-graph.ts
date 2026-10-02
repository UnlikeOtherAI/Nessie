import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { canUserReadRunDerivedRecord } from '@nessie/runtime'
import { AgentSpecialistGraphSchema, type AgentSpecialistGraph, type AuthorizedActionContext } from '@nessie/schemas'
import { projectConnectedSpecialistGraph, projectSpecialistNode,
  SPECIALIST_GRAPH_MAX_EDGES, SPECIALIST_GRAPH_MAX_NODES } from './agent-specialist-graph.js'
import { resolveSpecialistViewer } from './agent-specialist-access.js'
import { canReadOutcomeSetup, requireReadableOutcomeJob } from './outcome-job-read-access.js'

/** The job's approved enlistment and actual assignments, including a system lead. */
export const loadOutcomeJobGraph = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  jobId: string,
): Promise<AgentSpecialistGraph> => {
  const { job, lead } = await requireReadableOutcomeJob(prisma, context, jobId)
  const viewer = await resolveSpecialistViewer(prisma, context)
  const approvedRevisionId = job.approvedSetupRevisionId
  const revision = approvedRevisionId ? await prisma.outcomeJobSetupRevision.findUnique({
    where: { id: approvedRevisionId },
    select: { approvalCardId: true, proposedByRunId: true },
  }) : null
  const members = approvedRevisionId && await canReadOutcomeSetup(prisma, context, revision)
    ? await prisma.outcomeJobSpecialist.findMany({
    where: { outcomeJobId: job.id, setupRevisionId: approvedRevisionId, enabled: true },
    orderBy: { createdAt: 'asc' },
  }) : []
  const assignments = await prisma.agentDelegation.findMany({
    where: { outcomeJobId: job.id, organizationId: job.organizationId },
    orderBy: [{ depth: 'asc' }, { createdAt: 'asc' }],
    include: { targetAgent: true },
  })
  const ordinaryIds = new Set((await prisma.agent.findMany({
    where: { AND: [viewer.where], id: { in: [job.leadAgentId,
      ...members.flatMap((member) => [member.coordinatorAgentId, member.specialistAgentId])] } },
    select: { id: true },
  })).map((agent) => agent.id))
  const allIds = [...ordinaryIds].filter((id) => id !== lead.id)
  const ordinary = await prisma.agent.findMany({ where: { id: { in: allIds } } })
  const nodeMap = new Map<string, AgentSpecialistGraph['nodes'][number]>()
  nodeMap.set(lead.id, projectSpecialistNode(lead, false))
  for (const agent of ordinary) nodeMap.set(agent.id, projectSpecialistNode(agent, false))
  const edges: AgentSpecialistGraph['edges'] = []
  let truncated = false
  for (const member of members) {
    if (!nodeMap.has(member.coordinatorAgentId) || !nodeMap.has(member.specialistAgentId)) continue
    if (edges.length >= SPECIALIST_GRAPH_MAX_EDGES) { truncated = true; break }
    edges.push({ id: member.id, coordinatorAgentId: member.coordinatorAgentId,
      specialistAgentId: member.specialistAgentId, purpose: member.purpose,
      enabled: true, canEdit: false, canRemove: false })
  }
  const canReadRun = (runId: string) => canUserReadRunDerivedRecord(prisma, {
    organizationId: job.organizationId, userId: viewer.actor.userId,
    uoaIdentity: context.actionContext.uoaIdentity, runId, readerTeamId: selectedTeamIdOf(context.tenant),
  })
  const visibleAssignments: AgentSpecialistGraph['assignments'] = []
  for (const assignment of assignments) {
    if (!nodeMap.has(assignment.coordinatorAgentId)
      || !await canReadRun(assignment.parentRunId)
      || assignment.targetRunId && !await canReadRun(assignment.targetRunId)) continue
    const temporary = assignment.kind === 'temporary'
    const target = assignment.targetAgent
    if (!temporary && !ordinaryIds.has(target.id)) continue
    if (!nodeMap.has(target.id)) {
      if (nodeMap.size >= SPECIALIST_GRAPH_MAX_NODES) { truncated = true; continue }
      nodeMap.set(target.id, { ...projectSpecialistNode(target, false), temporary,
        ...(assignment.targetRunId ? { runId: assignment.targetRunId } : {}) })
    } else if (assignment.targetRunId) {
      nodeMap.get(target.id)!.runId = assignment.targetRunId
    }
    visibleAssignments.push({ invocationId: assignment.id,
      agentId: target.id, coordinatorAgentId: assignment.coordinatorAgentId,
      runId: assignment.targetRunId, status: assignment.status })
    if (!edges.some((edge) => edge.coordinatorAgentId === assignment.coordinatorAgentId
      && edge.specialistAgentId === target.id)) {
      if (edges.length >= SPECIALIST_GRAPH_MAX_EDGES) { truncated = true; continue }
      edges.push({ id: assignment.id, coordinatorAgentId: assignment.coordinatorAgentId,
        specialistAgentId: target.id, purpose: target.role, enabled: true,
        canEdit: false, canRemove: false, temporary })
    }
  }
  const connected = projectConnectedSpecialistGraph(lead.id, [...nodeMap.values()], edges)
  const connectedIds = new Set(connected.nodes.map((node) => node.agentId))
  return AgentSpecialistGraphSchema.parse({
    ...connected, revision: job.approvedSetupRevisionId ?? job.currentSetupRevisionId ?? job.id,
    canEdit: false, truncated: truncated || connected.truncated,
    ...(job.rootRunId ? { rootRunId: job.rootRunId } : {}),
    jobs: job.rootRunId ? [{ rootRunId: job.rootRunId,
      createdAt: job.createdAt.toISOString(), status: job.status }] : [],
    assignments: visibleAssignments.filter((assignment) => connectedIds.has(assignment.agentId)
      && connectedIds.has(assignment.coordinatorAgentId)),
  })
}
