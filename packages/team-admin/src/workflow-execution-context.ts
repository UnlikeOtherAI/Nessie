import type { Prisma, PrismaClient } from '@prisma/client'
import { selectedTeamIdOf, workflowInstallationInTeamWhere } from '@nessie/db'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'

/** The requester and the executor are distinct on a retry; never substitute one for the other. */
export const loadWorkflowAdmissionActorContext = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  workflowRunId: string,
  ancestry = new Set<string>(),
): Promise<AuthorizedActionContext> => {
  if (ancestry.has(workflowRunId) || ancestry.size >= 64) {
    throw new Error('Workflow admission requester ancestry is inconsistent')
  }
  ancestry.add(workflowRunId)
  const run = await prisma.workflowRun.findUniqueOrThrow({ where: { id: workflowRunId }, select: {
    admissionActorContext: true, installationId: true, organizationId: true,
    retriedByActorId: true, retriedByActorType: true, retriedFromWorkflowRunId: true,
    startedByActorId: true, startedByActorType: true,
  } })
  let context: unknown = run.admissionActorContext
  if (!context) {
    const job = await prisma.queueJob.findUnique({
      where: { idempotencyKey: `workflow-run:start:${workflowRunId}` }, select: { payload: true },
    })
    context = (job?.payload as { actorContext?: unknown } | undefined)?.actorContext
  }
  const parsed = AuthorizedActionContextSchema.safeParse(context)
  const actorId = run.retriedFromWorkflowRunId ? run.retriedByActorId : run.startedByActorId
  const actorType = run.retriedFromWorkflowRunId ? run.retriedByActorType : run.startedByActorType
  if (!parsed.success || parsed.data.actor.actorId !== actorId || parsed.data.actor.actorType !== actorType
    || parsed.data.tenant.organizationId !== run.organizationId) {
    throw new Error('Workflow admission requester proof is unavailable')
  }
  const structuralService = parsed.data.actor.actorType === 'service' && actorId === run.installationId
  if (structuralService && run.retriedFromWorkflowRunId
    && parsed.data.actionContext.purpose === 'workflow.identity.recovery') {
    const preceding = await prisma.workflowRun.findFirst({ where: {
      id: run.retriedFromWorkflowRunId, installationId: run.installationId, organizationId: run.organizationId,
    }, select: { id: true } })
    if (!preceding) throw new Error('Workflow admission requester ancestry is inconsistent')
    return loadWorkflowAdmissionActorContext(prisma, preceding.id, ancestry)
  }
  if (!structuralService && !await prisma.workflowInstallation.count({ where: {
    id: run.installationId, organizationId: run.organizationId,
    ...workflowInstallationInTeamWhere(selectedTeamIdOf(parsed.data.tenant)),
  } })) throw new Error('Workflow admission requester selected a different team')
  return parsed.data
}

/** Execution uses the captured starter, never the operator releasing or editing a run. */
export const loadWorkflowExecutionActorContext = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  workflowRunId: string,
): Promise<AuthorizedActionContext> => {
  const run = await prisma.workflowRun.findUniqueOrThrow({
    where: { id: workflowRunId },
    select: { executionActorContext: true, organizationId: true, installationId: true, startedByActorId: true,
      startedByActorType: true, retriedFromWorkflowRunId: true },
  })
  let context = run.executionActorContext
  if (!context && run.retriedFromWorkflowRunId) {
    context = await loadWorkflowExecutionActorContext(prisma, run.retriedFromWorkflowRunId)
  }
  // Pre-migration starts have a server-authored queue payload. It is a proof
  // source only when its actor agrees with the durable starter below.
  if (!context) {
    const jobs = await prisma.queueJob.findMany({ where: {
      topic: 'workflow.run.execute', payload: { path: ['workflowRunId'], equals: workflowRunId },
    }, orderBy: { enqueuedAt: 'asc' }, take: 20, select: { payload: true } })
    for (const job of jobs) {
      const payload = job.payload as { actorContext?: unknown }
      const parsed = AuthorizedActionContextSchema.safeParse(payload.actorContext)
      if (parsed.success && parsed.data.actor.actorId === run.startedByActorId
        && parsed.data.actor.actorType === run.startedByActorType) {
        context = parsed.data
        break
      }
    }
  }
  const parsed = AuthorizedActionContextSchema.safeParse(context)
  if (!parsed.success || parsed.data.actor.actorId !== run.startedByActorId
    || parsed.data.actor.actorType !== run.startedByActorType
    || parsed.data.tenant.organizationId !== run.organizationId) {
    throw new Error('Workflow execution authority is missing or inconsistent with its durable starter')
  }
  const structuralService = parsed.data.actor.actorType === 'service'
    && parsed.data.actor.actorId === run.installationId
  if (!structuralService && !await prisma.workflowInstallation.count({ where: {
    id: run.installationId, organizationId: run.organizationId,
    ...workflowInstallationInTeamWhere(selectedTeamIdOf(parsed.data.tenant)),
  } })) throw new Error('Workflow execution selected team does not own its installation')
  if (run.retriedFromWorkflowRunId) {
    const requester = await loadWorkflowAdmissionActorContext(prisma, workflowRunId)
    if (requester.tenant.organizationId !== parsed.data.tenant.organizationId
      || selectedTeamIdOf(requester.tenant) !== selectedTeamIdOf(parsed.data.tenant)) {
      throw new Error('Workflow admission requester does not match the execution team')
    }
  }
  return parsed.data
}
