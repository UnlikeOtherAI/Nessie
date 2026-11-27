import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import { reasoningEffortForAgentEffort, type AgentEffort } from '@nessie/schemas'
import {
  createModelClient,
  isLedgerEndpoint,
  type LedgerAttribution,
  type LedgerIdentityService,
  type ModelMessage,
} from '@nessie/runtime'

import { recordModelUsage } from './model-usage-recorder.js'

/** One organisation-paid JSON call on an already-resolved model level. */
export type OrganisationJsonCall = {
  attribution: LedgerAttribution
  config: ModelConfig
  effort: AgentEffort
  ledgerIdentity: LedgerIdentityService | null
  logger: { warn: (bindings: unknown, message: string) => void }
  model: string
  prisma: PrismaClient
  provider: string
  systemComponent: string
  teamId: string
  /** User turns may carry pictures when the resolved model reads them. */
  messages: ModelMessage[]
  maxTokens: number
  temperature: number
  signal?: AbortSignal
  /** Test seam; production always uses the egress-pinned runtime client. */
  createClient?: typeof createModelClient
}

/**
 * The exact-model client every organisation-paid product call uses: usage is
 * recorded against the actor's attribution, and a Ledger endpoint signs each
 * request with the person's UOA identity so funding is reserved before
 * dispatch (docs/standards/payment-admission.md).
 */
export const organisationChatJson = async (input: OrganisationJsonCall): Promise<unknown> => {
  const signer = isLedgerEndpoint(input.config.baseUrl) && input.ledgerIdentity
    ? input.ledgerIdentity
    : null
  const client = (input.createClient ?? createModelClient)(
    { ...input.config, modelName: input.model, serviceId: input.provider },
    {
      recordUsage: (invocations, attribution) =>
        recordModelUsage(input.prisma, input.logger, invocations, attribution),
      ...(signer ? {
        requestHeaders: (
          attribution: Parameters<LedgerIdentityService['requestHeaders']>[0],
        ) => signer.requestHeaders(attribution, { requireUoaIdentity: true }),
      } : {}),
      systemComponent: input.systemComponent,
    },
  )
  try {
    return await client.chatJson<unknown>(input.messages, {
      maxTokens: input.maxTokens,
      model: input.model,
      reasoningEffort: reasoningEffortForAgentEffort(input.effort),
      signal: input.signal,
      temperature: input.temperature,
      usage: { ...input.attribution, systemComponent: input.systemComponent, teamId: input.teamId },
    })
  } finally {
    client.close()
  }
}
