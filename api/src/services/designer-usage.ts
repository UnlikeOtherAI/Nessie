import { captureApiFault } from '../lib/api-faults.js'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { attributionFromActorContext, completeLedgerAttribution,
  recordInferenceUsage, type LedgerIdentityService,
  type LedgerInvocation } from '@nessie/runtime'

export type DesignerUsageContext = {
  actorContext: AuthorizedActionContext
  /** Resolved once per request so usage records name the model actually called. */
  designerModel: string
  ledgerIdentity: LedgerIdentityService | null
  modelProvider: string
  prisma: PrismaClient
}

export type DesignerUsageChunk = {
  completion_tokens: number
  prompt_tokens: number
  total_tokens?: number
}

/** Ledger capture is best-effort and cannot break the sidebar's SSE stream. */
export const recordDesignerLedgerUsage = async (
  usageContext: DesignerUsageContext,
  usage: DesignerUsageChunk,
  latencyMs: number,
): Promise<void> => {
  const ledgerUsage: LedgerInvocation['usage'] = {
    inputTokens: usage.prompt_tokens,
    outputTokens: usage.completion_tokens,
  }
  if (usage.total_tokens !== undefined) ledgerUsage.totalTokens = usage.total_tokens
  try {
    const attribution = completeLedgerAttribution(
      attributionFromActorContext(usageContext.actorContext, { systemComponent: 'designer' }),
    )
    await recordInferenceUsage(usageContext.prisma, {
      attribution,
      invocations: [{
        invocationId: randomUUID(),
        requestId: usageContext.actorContext.actionContext.requestId,
        correlationId: usageContext.actorContext.actionContext.correlationId,
        provider: usageContext.modelProvider,
        model: usageContext.designerModel,
        operationType: 'chat',
        usage: ledgerUsage,
        latencyMs,
      }],
    })
  } catch (error) {
    captureApiFault(error, 'designer', 'designer_ledger_write_failed')
  }
}
