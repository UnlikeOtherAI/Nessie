import type { PrismaClient } from '@prisma/client'
import { requireAdmittedTeamScope, TeamScopeError } from '@nessie/db'
import { z } from 'zod'

import { runWithFreshWorkerClaim } from '../../authority/claim-context.js'
import { buildWorkflowInstanceOutput, loadWorkflowInstanceState,
  maybeContinueWorkflowForInstance } from './workflow-continuation.js'

export const WORKFLOW_ENVIRONMENT_FINISH_TOPIC = 'workflow.environment.finish'
export const WorkflowEnvironmentFinishPayloadSchema = z.object({ instanceId: z.string().uuid() }).strict()

/** The mechanical expiry records an intent; only its original human source may finish the workflow. */
export const finishWorkflowEnvironment = async (
  prisma: PrismaClient,
  input: z.infer<typeof WorkflowEnvironmentFinishPayloadSchema>,
): Promise<void> => {
  const expected = await runWithFreshWorkerClaim(async () => {
    const scope = requireAdmittedTeamScope()
    if (scope.authorityKind !== 'job_claim' || scope.principalKind !== 'user') {
      throw new TeamScopeError('Workflow completion needs its original configured human claim.')
    }
    return { organizationId: scope.organizationId, teamId: scope.teamId }
  })
  const source = await prisma.executionEnvironmentInstance.findUnique({
    where: { id: input.instanceId },
    select: { sourceAuthorityRef: true, sourceAuthorityFence: true, workflowRunId: true, workflowStepRunId: true },
  })
  if (!source?.sourceAuthorityRef || !source.sourceAuthorityFence
    || !source.workflowRunId || !source.workflowStepRunId) {
    throw new TeamScopeError('The workflow instance has no immutable original source.')
  }
  const revalidateSource = async (): Promise<void> => runWithFreshWorkerClaim(async () => {
    const scope = requireAdmittedTeamScope()
    if (scope.organizationId !== expected.organizationId || scope.teamId !== expected.teamId
      || scope.authorityKind !== 'job_claim' || scope.principalKind !== 'user') {
      throw new TeamScopeError('The workflow completion claim changed.')
    }
    const current = await prisma.executionEnvironmentInstance.findUnique({
      where: { id: input.instanceId },
      select: {
        organizationId: true, teamId: true, status: true,
        sourceAuthorityRef: true, sourceAuthorityFence: true, workflowRunId: true, workflowStepRunId: true,
      },
    })
    const workflow = await prisma.workflowRun.findUnique({
      where: { id: source.workflowRunId! },
      select: { organizationId: true, teamId: true, sourceAuthorityRef: true, sourceAuthorityFence: true },
    })
    const step = await prisma.workflowStepRun.findUnique({
      where: { id: source.workflowStepRunId! }, select: { workflowRunId: true },
    })
    if (!current || !workflow || !step
      || !['failed', 'terminated'].includes(current.status)
      || current.organizationId !== expected.organizationId || current.teamId !== expected.teamId
      || workflow.organizationId !== expected.organizationId || workflow.teamId !== expected.teamId
      || current.workflowRunId !== source.workflowRunId || current.workflowStepRunId !== source.workflowStepRunId
      || step.workflowRunId !== source.workflowRunId
      || current.sourceAuthorityRef !== source.sourceAuthorityRef
      || current.sourceAuthorityFence !== source.sourceAuthorityFence
      || workflow.sourceAuthorityRef !== source.sourceAuthorityRef
      || workflow.sourceAuthorityFence !== source.sourceAuthorityFence) {
      throw new TeamScopeError('The terminal instance and workflow no longer share their original source.')
    }
  })
  await revalidateSource()
  const instance = await loadWorkflowInstanceState(prisma, input.instanceId)
  if (!instance) throw new TeamScopeError('The workflow instance is unavailable.')
  await revalidateSource()
  await maybeContinueWorkflowForInstance(prisma, {
    instance, revalidateSource,
    output: buildWorkflowInstanceOutput({
      errorMessage: instance.errorMessage, instanceId: instance.id, metadata: instance.metadata,
      providerInstanceRef: instance.providerInstanceRef, status: instance.status,
    }),
    success: instance.status === 'terminated' && !instance.errorMessage,
    ...(instance.errorMessage ? { summary: instance.errorMessage } : {}),
  })
}
