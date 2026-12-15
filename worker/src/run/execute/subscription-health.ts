import {
  parseSubscriptionProviderColumn,
  recordSubscriptionFailure,
  recordSubscriptionModelRestriction,
  recordSubscriptionSuccess,
  requireSubscriptionAdapter,
} from '@nessie/model-subscriptions'
import { providerFailureDetails } from '@nessie/runtime'
import type { ExecutionDependencies, RunContext } from './types.js'

export const noteSubscriptionFailure = async (
  deps: ExecutionDependencies,
  context: RunContext,
  input: { error: unknown; messageText: string },
): Promise<boolean> => {
  const subscriptionId = context.run.modelSubscriptionId
  const epoch = context.run.modelSubscriptionEpoch
  if (!subscriptionId || epoch === undefined || epoch === null) return false

  const providerKey = parseSubscriptionProviderColumn(context.agent.provider ?? '')
  if (!providerKey) return false

  const details = providerFailureDetails(input.error)
  const status = details?.statusCode
  if (!status) return false

  try {
    const adapter = requireSubscriptionAdapter(providerKey)
    const kind = adapter.classifyFailure({ status, body: { error: { code: details?.providerCode } } })
    if ((kind === 'entitlement' || (kind === 'rejected'
      && ['model_not_found', 'invalid_model', 'model_not_available'].includes(details?.providerCode ?? '')))
      && context.agent.model) {
      await recordSubscriptionModelRestriction({ prisma: deps.prisma, secretStore: deps.subscriptionSecrets ?? null }, {
        subscriptionId, epoch, model: context.agent.model,
        ...(details?.providerCode === 'model_context_restricted' ? { contextWindowTokens: 262_144 } : {}),
      })
      return details?.providerCode !== 'model_context_restricted'
    }
    await recordSubscriptionFailure(
      { prisma: deps.prisma, secretStore: deps.subscriptionSecrets ?? null },
      {
        detail: input.messageText.slice(0, 500),
        epoch,
        kind,
        subscriptionId,
      },
    )
  } catch (error) {
    console.error(
      `[worker] failed to record subscription failure for run ${context.run.id}`,
      error,
    )
  }
  return false
}

export const noteSubscriptionSuccess = async (
  deps: ExecutionDependencies,
  context: RunContext,
): Promise<void> => {
  const subscriptionId = context.run.modelSubscriptionId
  const epoch = context.run.modelSubscriptionEpoch
  if (!subscriptionId || epoch === undefined || epoch === null) return

  try {
    await recordSubscriptionSuccess(
      { prisma: deps.prisma, secretStore: deps.subscriptionSecrets ?? null },
      { epoch, subscriptionId },
    )
  } catch (error) {
    console.error(
      `[worker] failed to record subscription success for run ${context.run.id}`,
      error,
    )
  }
}
