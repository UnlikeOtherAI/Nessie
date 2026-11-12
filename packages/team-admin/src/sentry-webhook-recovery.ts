import { openTriggerSigningSecret } from './trigger-signing-secret.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { extractTriggerLaunchOrigin, isJsonRecord } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { verifyTriggerLaunchOrigin } from './trigger-origin-authority.js'
import { validateSentryWebhookSettings } from './sentry-webhook-settings.js'
import { TriggerConfigRefusalError } from './trigger-config-refusal.js'

/** Explicit recovery proves the original human and resolves every destination again. */
export const sentryTriggerResumeRefusal = async (
  prisma: PrismaClient,
  input: { agentId: string | null; config: unknown; organizationId: string; signingSecretCiphertext: string | null;
    targetChannelId: string | null; targetThreadId: string | null; actorContext?: AuthorizedActionContext },
): Promise<string | null> => {
  const config = isJsonRecord(input.config) ? input.config : {}
  const origin = extractTriggerLaunchOrigin(config)
  const actor = input.actorContext
  if (!origin || !actor || origin.organizationId !== input.organizationId
    || actor.actor.actorType !== 'user' || actor.actor.actorId !== origin.userId
    || actor.tenant.organizationId !== origin.organizationId || actor.tenant.teamId !== origin.teamId
    || !await verifyTriggerLaunchOrigin(prisma, origin, actor)) {
    return 'Reauthorize this Sentry trigger as its original author in its original team before resuming.'
  }
  try {
    await validateSentryWebhookSettings(prisma, { config, actorContext: actor,
      signingSecret: input.signingSecretCiphertext
        ? openTriggerSigningSecret(input.signingSecretCiphertext) : null })
  } catch (error) {
    if (error instanceof TriggerConfigRefusalError) return error.message
    throw error
  }
  if (!input.agentId || !input.targetChannelId || !input.targetThreadId) return 'Restore the Sentry agent and channel.'
  const [thread, binding] = await Promise.all([
    prisma.thread.findFirst({ where: { id: input.targetThreadId, channelId: input.targetChannelId,
      channel: { organizationId: origin.organizationId, teamId: origin.teamId, deletedAt: null,
        members: { some: { userId: origin.userId } } } }, select: { id: true } }),
    prisma.agentBinding.findFirst({ where: { agentId: input.agentId, channelId: input.targetChannelId },
      select: { id: true } }),
  ])
  return thread && binding ? null
    : 'Restore the original author and Sentry agent in the destination channel before resuming.'
}

/** Webhook receipts are still owed after repair; they have no obsolete schedule cadence. */
export const rearmSentryWebhookDeliveries = async (
  tx: Prisma.TransactionClient, triggerId: string,
): Promise<void> => {
  await tx.agentTriggerDelivery.updateMany({ where: { triggerId, status: 'failed',
    source: { in: ['webhook', 'sentry:issue'] } }, data: { nextRetryAt: new Date(), retryCount: 0 } })
}
