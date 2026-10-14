import type { Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'

/** Execution uses the captured starter, never the operator releasing or editing a run. */
export const loadWorkflowExecutionActorContext = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  workflowRunId: string,
): Promise<AuthorizedActionContext> => {
  const run = await prisma.workflowRun.findUniqueOrThrow({
    where: { id: workflowRunId },
    select: { executionActorContext: true, organizationId: true, startedByActorId: true,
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
  return parsed.data
}
