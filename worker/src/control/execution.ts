import { runWorkerExternalOperation } from '../authority/claim-context.js'
import { recheckWorkerClaim } from '../authority/claim-prisma.js'
import type { WorkerDispatchRuntime } from '../sweeps/runtime.js'
import { type PrismaClient } from '@prisma/client'
import type { CommandRunner } from './execution/command-runner.js'
import { loadProvisioningContext, loadTerminationContext } from './execution/claims.js'
import { cleanupProvisionedInstance } from './execution/environment-cleanup.js'
import { acknowledgeLease } from './execution/leases.js'
import {
  buildUnverifiedTerminationMessage,
  markProvisionFailure,
  persistDerivedProviderInstanceRef,
  persistProvisionSuccess,
  persistTermination,
} from './execution/persistence.js'
import { provisionProviderInstance, terminateProviderInstance } from './execution/providers.js'
import { asObject } from './execution/stored-json.js'
import {
  buildWorkflowInstanceOutput,
  loadWorkflowInstanceState,
  maybeContinueWorkflowForInstance,
} from './execution/workflow-continuation.js'

export { buildGcloudRunJobArgs } from './execution/gcloud-provider.js'
export {
  expireExecutionLeases,
  renewExecutionLeases,
} from './execution/leases.js'
export { registerExecutionRunners } from './execution/runners.js'

export const allocateExecutionEnvironmentInstance = async (
  prisma: PrismaClient,
  input: {
    commandRunner?: CommandRunner
    instanceId: string
    dispatchRuntime: WorkerDispatchRuntime
  },
): Promise<boolean> => {
  const source = await prisma.executionEnvironmentInstance.findUnique({
    where: { id: input.instanceId }, select: { template: { select: { provider: true } } },
  })
  if (!source) return false
  const capacity = await recheckWorkerClaim(() => input.dispatchRuntime.listCapacityForAdmittedExecution({
    provider: source.template.provider, instanceId: input.instanceId,
  }))
  const context = await loadProvisioningContext(prisma, input.instanceId, capacity)
  if (!context) {
    const terminalInstance = await loadWorkflowInstanceState(prisma, input.instanceId)
    if (terminalInstance?.status === 'failed') {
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
        summary: terminalInstance.errorMessage ?? 'Execution environment allocation failed.',
      })
    }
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

    const provisioned = await runWorkerExternalOperation(() => provisionProviderInstance(context, {
      commandRunner: input.commandRunner,
    }))
    const persisted = await persistProvisionSuccess(prisma, context, provisioned)

    if (!persisted) {
      await runWorkerExternalOperation(() => cleanupProvisionedInstance(context, provisioned, {
        commandRunner: input.commandRunner,
      }))
      const terminalInstance = await loadWorkflowInstanceState(prisma, context.instance.id)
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

    await maybeContinueWorkflowForInstance(prisma, {
      instance: context.instance,
      output: buildWorkflowInstanceOutput({
        instanceId: context.instance.id,
        metadata: {
          runnerId: context.runnerId,
          ...(provisioned.metadata ?? {}),
        },
        providerInstanceRef: provisioned.providerInstanceRef,
        status: provisioned.status,
      }),
      success: true,
      summary:
        provisioned.status === 'terminated'
          ? 'Execution environment completed and terminated.'
          : 'Execution environment is ready.',
    })

    return true
  } catch (error) {
    await markProvisionFailure(prisma, context, error)
    return false
  }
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
    await maybeContinueWorkflowForInstance(prisma, {
      instance: context.instance,
      output: buildWorkflowInstanceOutput({
        instanceId: context.instance.id,
        metadata: context.instance.metadata,
        providerInstanceRef: context.instance.providerInstanceRef,
        status: context.instance.status,
      }),
      success: false,
      summary: 'Execution environment was terminated.',
    })
    return true
  }

  const termination = await runWorkerExternalOperation(() => terminateProviderInstance(context, dependencies))
  await persistTermination(prisma, context, termination)

  // A workflow step waiting on this environment is told what the row says, not
  // what was asked for: an `unverified` terminate leaves the instance `failed`
  // with the container still possibly running, and a step told `terminated`
  // would be the same lie one layer up.
  const verified = termination.outcome === 'terminated'
  const unverifiedMessage = verified ? null : buildUnverifiedTerminationMessage(context)

  await maybeContinueWorkflowForInstance(prisma, {
    instance: context.instance,
    output: buildWorkflowInstanceOutput({
      errorMessage: unverifiedMessage,
      instanceId: context.instance.id,
      metadata: {
        ...asObject(context.instance.metadata),
        terminationRequestedAt: null,
        ...termination.metadata,
      },
      providerInstanceRef: context.instance.providerInstanceRef,
      status: verified ? 'terminated' : 'failed',
    }),
    success: false,
    summary: unverifiedMessage ?? 'Execution environment was terminated.',
  })

  return verified
}
