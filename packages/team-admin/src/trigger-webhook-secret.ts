import { Prisma, type PrismaClient } from '@prisma/client'
import { agentTriggerScopeWhere, type AgentTriggerScope } from './trigger-access-scope.js'
import { extractWebhookApiKey, generateWebhookApiKey, isJsonRecord } from './trigger-core.js'

export type WebhookSecretIssue =
  | { kind: 'issued'; replaced: boolean; secret: string }
  | { kind: 'missing' }
  | { kind: 'unavailable' }
  | { kind: 'conflict' }

/** Mint or replace an unsigned webhook's bearer secret. Returned once, never on the record. */
export const issueWebhookSecret = async (
  prisma: PrismaClient,
  scope: AgentTriggerScope,
): Promise<WebhookSecretIssue> => {
  const existing = await prisma.agentTrigger.findFirst({
    where: agentTriggerScopeWhere(scope, true),
    select: { config: true, signingSecret: true, type: true },
  })
  if (!existing) return { kind: 'missing' }
  if (existing.type !== 'webhook' || existing.signingSecret
    || (isJsonRecord(existing.config) && existing.config.sentry != null)) {
    return { kind: 'unavailable' }
  }
  const current = isJsonRecord(existing.config) ? existing.config : {}
  const secret = generateWebhookApiKey()
  const wrote = await prisma.agentTrigger.updateMany({
    where: {
      AND: [
        agentTriggerScopeWhere(scope, true),
        {
          config: {
            equals: existing.config === null
              ? Prisma.JsonNull
              : existing.config as Prisma.InputJsonValue,
          },
        },
      ],
    },
    data: { config: { ...current, apiKey: secret } },
  })
  if (wrote.count !== 1) return { kind: 'conflict' }
  return { kind: 'issued', replaced: extractWebhookApiKey(current) !== undefined, secret }
}
