import type { PrismaClient } from '@prisma/client'
import { WORKFLOW_SERVICE_AGENT_STEP_REASON } from '@nessie/schemas'
import { finishWorkflowStepRun } from '../run/workflow-step-finish.js'
import { deadLetterMailboxMessage, type ClaimedMailboxMessage } from './mailbox-claims.js'

/** An installation service cannot acquire a person's authority by waiting for another claim. */
export const settleUnsupportedWorkflowMail = async (prisma: PrismaClient, message: ClaimedMailboxMessage) => {
  const { actorId, organizationId, workflowRunId, workflowStepRunId } = message
  if (message.actorType !== 'service' || !actorId || !workflowRunId || !workflowStepRunId) return false

  return prisma.$transaction(async tx => {
    const step = await tx.workflowStepRun.findFirst({
      where: {
        id: workflowStepRunId, workflowRunId, agentRunId: null, stepType: { in: ['agent', 'agent_task'] },
        output: { path: ['mailboxMessageId'], equals: message.id },
        workflowRun: { organizationId, installationId: actorId, startedByActorType: 'service', startedByActorId: actorId },
      },
      select: { workflowRun: { select: {
        id: true, organizationId: true, originChannelId: true, originThreadId: true, replyRootMessageId: true,
        startedByActorId: true, startedByActorType: true,
        installation: { select: {
          id: true, channelId: true, projectId: true, teamId: true, workflowTemplateId: true,
        } },
      } } },
    })
    if (!step) return false
    if (await deadLetterMailboxMessage(tx, message)) {
      const run = step.workflowRun
      await finishWorkflowStepRun(tx, { run, installation: run.installation }, {
        workflowRunId, stepRunId: workflowStepRunId, success: false,
        summary: WORKFLOW_SERVICE_AGENT_STEP_REASON,
      })
    }
    return true
  })
}
