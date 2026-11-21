import { type PrismaClient } from '@prisma/client'
import type { CommandRunner } from './execution/command-runner.js'
import { loadProvisioningContext, loadTerminationContext } from './execution/claims.js'
import { cleanupProvisionedInstance } from './execution/environment-cleanup.js'
import { acknowledgeLease } from './execution/leases.js'
import {
  markProvisionFailure,
  persistDerivedProviderInstanceRef,
  persistProvisionSuccess,
  persistTermination,
} from './execution/persistence.js'
import { provisionProviderInstance, terminateProviderInstance } from './execution/providers.js'
import {
  buildWorkflowInstanceOutput,
  loadWorkflowInstanceState,
  maybeContinueWorkflowForInstance,
  reconcileAllocatedWorkflowStep,
} from './execution/workflow-continuation.js'

export { buildGcloudRunJobArgs } from './execution/gcloud-provider.js'
export {
  expireExecutionLeases,
  reapStaleExecutionRunners,
  renewExecutionLeases,
} from './execution/leases.js'
export { registerExecutionRunners } from './execution/runners.js'

export const allocateExecutionEnvironmentInstance = async (
  prisma: PrismaClient,
  input: {
    commandRunner?: CommandRunner
    instanceId: string
    runnerLabelPrefix?: string
  },
): Promise<boolean> => {
  const context = await loadProvisioningContext(
    prisma,
    input.instanceId,
    input.runnerLabelPrefix ?? `${process.env.HOSTNAME ?? 'local-worker'}`,
  )
  if (!context) {
    await reconcileAllocatedWorkflowStep(prisma, input.instanceId)
    return false
  }

  const acknowledged = await acknowledgeLease(prisma, context.leaseId)
  if (!acknowledged) {
    await markProvisionFailure(prisma, context, new Error('EXECUTION_LEASE_NOT_ACKNOWLEDGED'))
    return false
  }

  try {
    // Before the machine exists, not after: a crash between the provider
    // returning and `persistProvisionSuccess` committing would otherwise leave
    // a VM running that nothing in the database names, and the lease sweep only
    // reclaims what the instance row points at. Providers whose reference is
    // only knowable after the fact (docker) derive nothing and this is a no-op.
    await persistDerivedProviderInstanceRef(prisma, context)

    const provisioned = await provisionProviderInstance(context, {
      commandRunner: input.commandRunner,
    })
    const persisted = await persistProvisionSuccess(prisma, context, provisioned)

    if (!persisted) {
      const terminalInstance = await loadWorkflowInstanceState(prisma, context.instance.id)
      // A replacement can adopt the same provider resource. A nonterminal row
      // may still be adopting it; only compensate once the instance is retired.
      if (!terminalInstance || ['failed', 'terminated'].includes(terminalInstance.status)
        || (terminalInstance.status === 'ready' && terminalInstance.providerInstanceRef !== provisioned.providerInstanceRef)) {
        await cleanupProvisionedInstance(context, provisioned, { commandRunner: input.commandRunner })
      }
      if (terminalInstance && ['failed', 'terminated'].includes(terminalInstance.status)) {
        await maybeContinueWorkflowForInstance(prisma, {
          instance: terminalInstance,
          output: buildWorkflowInstanceOutput({
            errorMessage: terminalInstance.errorMessage,
            instanceId: terminalInstance.id,
            metadata: terminalInstance.metadata,
            providerInstanceRef: terminalInstance.providerInstanceRef,
            status: terminalInstance.status,
          }),
          success: false,
          summary:
            terminalInstance.errorMessage
            ?? (terminalInstance.status === 'terminated'
              ? 'Execution environment terminated before activation completed.'
              : 'Execution environment activation did not complete.'),
        })
      }
      return false
    }
  } catch (error) {
    await markProvisionFailure(prisma, context, error)
    return false
  }

  if (context.instance.workflowStepRunId) await reconcileAllocatedWorkflowStep(prisma, input.instanceId)
  return true
}

export const terminateExecutionEnvironmentInstance = async (
  prisma: PrismaClient,
  instanceId: string,
  dependencies: { commandRunner?: CommandRunner } = {},
): Promise<boolean> => {
  const context = await loadTerminationContext(prisma, instanceId)
  if (!context) {
    return false
  }
  if (context.instance.status === 'terminated') {
    if (context.instance.workflowStepRunId) await reconcileAllocatedWorkflowStep(prisma, instanceId)
    return true
  }

  const termination = await terminateProviderInstance(context, dependencies)
  await persistTermination(prisma, context, termination)

  if (context.instance.workflowStepRunId) await reconcileAllocatedWorkflowStep(prisma, instanceId)
  return termination.outcome === 'terminated'
}
