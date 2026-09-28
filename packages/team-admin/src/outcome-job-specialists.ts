import type { PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere } from '@nessie/db'
import { OutcomeJobSetupProposalSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { OutcomeJobError, requireOutcomeJob, type OutcomeJobDb } from './outcome-job-authority.js'
import { resolveLiveProfileRoute } from './outcome-job-profiles.js'
import { resolveSpecialistViewer } from './agent-specialist-access.js'

const assertJobSystemInvocation = async (
  prisma: OutcomeJobDb,
  input: { actorContext: AuthorizedActionContext; outcomeJobId: string;
    coordinatorAgentId: string; targetAgentId: string },
  systemSlug: string,
) => {
  const { job, viewer } = await requireOutcomeJob(prisma, input.actorContext, input.outcomeJobId)
  if (job.status === 'completed' || job.status === 'stopped') {
    throw new OutcomeJobError('OUTCOME_JOB_CLOSED', 'This job is closed.', 409)
  }
  const coordinator = await prisma.agent.findFirst({
    where: { id: input.coordinatorAgentId, organizationId: viewer.organizationId, deletedAt: null },
  })
  const target = await prisma.agent.findFirst({
    where: { id: input.targetAgentId, organizationId: viewer.organizationId,
      systemSlug, systemManaged: true, deletedAt: null },
  })
  if (!coordinator || !target || (job.leadAgentId !== coordinator.id && job.leadAgentId !== target.id)) {
    throw new OutcomeJobError('OUTCOME_JOB_SYSTEM_INVOCATION_DENIED', 'The job does not authorize this system assignment.')
  }
  return { job, target }
}

export const assertOutcomeJobDesignInvocation = async (
  prisma: OutcomeJobDb,
  input: { actorContext: AuthorizedActionContext; outcomeJobId: string;
    coordinatorAgentId: string; designerAgentId: string },
) => assertJobSystemInvocation(prisma, { ...input, targetAgentId: input.designerAgentId }, 'agent-designer')

export const assertOutcomeJobLeadInvocation = async (
  prisma: OutcomeJobDb,
  input: { actorContext: AuthorizedActionContext; outcomeJobId: string;
    coordinatorAgentId: string; managerAgentId: string },
) => assertJobSystemInvocation(prisma, { ...input, targetAgentId: input.managerAgentId }, 'delivery-manager')

export const getOutcomeJobExecutionBudget = async (prisma: OutcomeJobDb, outcomeJobId: string) => {
  const job = await prisma.outcomeJob.findUnique({ where: { id: outcomeJobId } })
  if (!job || !job.approvedSetupRevisionId || job.status === 'completed' || job.status === 'stopped') {
    throw new OutcomeJobError('OUTCOME_JOB_NOT_ACTIVE', 'The job has no active approved setup.', 409)
  }
  const revision = await prisma.outcomeJobSetupRevision.findUnique({ where: { id: job.approvedSetupRevisionId } })
  if (!revision || !revision.approvedAt) {
    throw new OutcomeJobError('OUTCOME_JOB_NOT_ACTIVE', 'The job setup is not approved.', 409)
  }
  const budget = OutcomeJobSetupProposalSchema.parse(revision.proposal).budget
  return { status: job.status, approvedSetupRevisionId: revision.id, ...budget }
}

export const assertOutcomeJobSpecialistInvocation = async (
  prisma: OutcomeJobDb,
  input: {
    actorContext: AuthorizedActionContext
    outcomeJobId: string
    coordinatorAgentId: string
    specialistAgentId: string
  },
) => {
  const { job, viewer } = await requireOutcomeJob(prisma, input.actorContext, input.outcomeJobId)
  if (!job.approvedSetupRevisionId || !['working', 'needs_access'].includes(job.status)) {
    throw new OutcomeJobError('OUTCOME_JOB_NOT_ACTIVE', 'The job setup is not active.', 409)
  }
  const member = await prisma.outcomeJobSpecialist.findFirst({
    where: { outcomeJobId: job.id, organizationId: viewer.organizationId,
      coordinatorAgentId: input.coordinatorAgentId, specialistAgentId: input.specialistAgentId,
      setupRevisionId: job.approvedSetupRevisionId, enabled: true },
  })
  if (!member) throw new OutcomeJobError('OUTCOME_JOB_SPECIALIST_UNAVAILABLE', 'This job has no approved specialist assignment.')
  const target = await prisma.agent.findFirst({
    where: { id: member.specialistAgentId, organizationId: viewer.organizationId, deletedAt: null,
      AND: [buildVisibleAgentWhere(viewer)] },
  })
  if (!target || target.systemManaged || target.ownerUserId !== member.targetOwnerUserId) {
    throw new OutcomeJobError('OUTCOME_JOB_SPECIALIST_UNAVAILABLE', 'The specialist is no longer available.')
  }
  const editor = await resolveSpecialistViewer(prisma, input.actorContext)
  const coordinator = await prisma.agent.findFirst({ where: { id: member.coordinatorAgentId,
    organizationId: viewer.organizationId, deletedAt: null } })
  if (!coordinator || (coordinator.systemManaged && coordinator.id !== job.leadAgentId)
    || (!coordinator.systemManaged && !await editor.canEdit(coordinator))
    || !await editor.canEdit(target)) {
    throw new OutcomeJobError('OUTCOME_JOB_ENLISTMENT_REVOKED', 'The specialist enlistment is no longer authorized.')
  }
  if (target.status === 'offline') {
    throw new OutcomeJobError('OUTCOME_JOB_SPECIALIST_OFFLINE', 'The specialist is offline.', 409)
  }
  const route = member.routingProfileId && member.routingProfileRevisionId
    ? await resolveLiveProfileRoute(prisma, viewer.organizationId,
      member.routingProfileId, member.routingProfileRevisionId)
    : undefined
  return { member, target, route }
}

export const listOutcomeJobSpecialists = async (
  prisma: PrismaClient,
  input: { actorContext: AuthorizedActionContext; outcomeJobId: string; coordinatorAgentId: string },
) => {
  const { job, viewer } = await requireOutcomeJob(prisma, input.actorContext, input.outcomeJobId)
  if (!job.approvedSetupRevisionId) return []
  const members = await prisma.outcomeJobSpecialist.findMany({
    where: { outcomeJobId: job.id, setupRevisionId: job.approvedSetupRevisionId,
      coordinatorAgentId: input.coordinatorAgentId, enabled: true },
    include: { specialist: true },
  })
  const editor = await resolveSpecialistViewer(prisma, input.actorContext)
  const visible = []
  for (const member of members) {
    const target = member.specialist
    if (target.organizationId !== viewer.organizationId || target.deletedAt
      || target.ownerUserId !== member.targetOwnerUserId) continue
    const readable = await prisma.agent.findFirst({ where: { id: target.id,
      AND: [buildVisibleAgentWhere(viewer)] }, select: { id: true } })
    if (!readable || !await editor.canEdit(target)) continue
    visible.push(member)
  }
  return visible.map((member) => ({
    id: member.id,
    specialistAgentId: member.specialistAgentId,
    name: member.specialist.name,
    purpose: member.purpose,
    lifetime: member.lifetime,
    routingProfileId: member.routingProfileId,
    routingProfileRevisionId: member.routingProfileRevisionId,
    available: member.specialist.status !== 'offline',
  }))
}

export const assertOutcomeJobResultReadable = async (
  prisma: PrismaClient,
  input: { actorContext: AuthorizedActionContext; outcomeJobId: string; delegationId: string },
) => {
  const { job } = await requireOutcomeJob(prisma, input.actorContext, input.outcomeJobId)
  const delegation = await prisma.agentDelegation.findFirst({
    where: { id: input.delegationId, outcomeJobId: job.id, organizationId: job.organizationId },
  })
  if (!delegation) throw new OutcomeJobError('OUTCOME_JOB_RESULT_NOT_FOUND', 'Assignment result not found.', 404)
  return { job, delegation }
}

