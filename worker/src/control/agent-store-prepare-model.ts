import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import { attributionFromActorContext, recordInferenceUsage, type LedgerIdentityService } from '@nessie/runtime'
import {
  parseOrganizationId,
  parseTeamId,
  parseUserId,
  type AuthorizedActionContext,
  type InvocationRecord,
  type MessageEmbedOrigin,
} from '@nessie/schemas'
import type { AgentStoreModelCall } from '@nessie/team-admin'

import { createProviderRequestHeadersResolver } from '../run/inference-identity.js'
import { runInferenceGraph } from '../run/inference.js'

/**
 * The Agent Store's one model call, wired to the worker's inference graph
 * (docs/plans/2026-10-05-agent-store/03-architecture.md → "The prepare job").
 * `@nessie/team-admin` builds the prompts, batches and reads the answers; this
 * is the call it is given.
 *
 * - The model is the deployment's (`NESSIE_AGENT_STORE_REVIEW_MODEL`), routed
 *   directly — never through an organisation's utility-model row — so the
 *   check is the same for every publisher whatever models their organisation
 *   has switched on.
 * - Non-streamed JSON, thinking off, temperature 0, no tools.
 * - Attributed to the publisher with their UOA identity, as
 *   `attributionFromActorContext` builds it: a signing deployment refuses a
 *   call without one. The source agent is named; the component is
 *   `agent-store`.
 * - Every invocation is metered before its answer is read — a failed or
 *   malformed answer is still real spend — and labelled with its purpose.
 */

export const AGENT_STORE_SYSTEM_COMPONENT = 'agent-store'
export const AGENT_STORE_PREPARE_PURPOSE = 'agent-store-prepare'

export type AgentStoreModelDeps = {
  prisma: PrismaClient
  /** `config.agentStore.reviewModel`. */
  reviewModel: { provider: string; model: string }
  /** The deployment's model route: Ledger's base URL and key in production. */
  modelConfig: ModelConfig
  ledgerIdentity?: LedgerIdentityService | null
  runInference?: typeof runInferenceGraph
  recordUsage?: typeof recordInferenceUsage
}

/** The publisher, as a call made for them acts; the platform when no sign-in provider is configured. */
export const agentStoreActorContext = (input: {
  organizationId: string
  teamId: string
  origin: MessageEmbedOrigin | undefined
  requestId: string
}): AuthorizedActionContext => ({
  actor: input.origin
    ? { actorId: input.origin.userId, actorType: 'user', roles: ['member'] }
    : { actorId: AGENT_STORE_SYSTEM_COMPONENT, actorType: 'service', roles: ['system'] },
  actionContext: {
    purpose: AGENT_STORE_PREPARE_PURPOSE,
    requestId: input.requestId,
    teamId: parseTeamId(input.teamId),
    ...(input.origin
      ? { effectiveUserId: parseUserId(input.origin.userId), uoaIdentity: input.origin.uoaIdentity }
      : {}),
  },
  tenant: { organizationId: parseOrganizationId(input.organizationId), teamId: parseTeamId(input.teamId) },
})

const labelled = (invocation: InvocationRecord): InvocationRecord => ({
  ...invocation,
  metadata: { ...invocation.metadata, utilityPurpose: AGENT_STORE_PREPARE_PURPOSE },
})

export const createAgentStoreModelCall = (
  deps: AgentStoreModelDeps,
  input: {
    organizationId: string
    teamId: string
    versionId: string
    origin: MessageEmbedOrigin | undefined
    sourceAgentId: string | null
  },
): AgentStoreModelCall => async (request) => {
  const actorContext = agentStoreActorContext({
    organizationId: input.organizationId,
    origin: input.origin,
    requestId: `${AGENT_STORE_PREPARE_PURPOSE}:${input.versionId}:${randomUUID()}`,
    teamId: input.teamId,
  })
  const attribution = attributionFromActorContext(actorContext, {
    agentId: input.sourceAgentId,
    systemComponent: AGENT_STORE_SYSTEM_COMPONENT,
  })
  const meter = (invocations: readonly InvocationRecord[]): Promise<void> =>
    (deps.recordUsage ?? recordInferenceUsage)(deps.prisma, { attribution, invocations: invocations.map(labelled) })

  let result: Awaited<ReturnType<typeof runInferenceGraph>>
  try {
    result = await (deps.runInference ?? runInferenceGraph)(deps.prisma, {
      actorContext,
      agent: {
        id: AGENT_STORE_SYSTEM_COMPONENT,
        model: deps.reviewModel.model,
        provider: deps.reviewModel.provider,
        routingProfileId: null,
      },
      baseMessages: [
        { content: request.system, role: 'system' },
        { content: request.user, role: 'user' },
      ],
      modelConfig: { ...deps.modelConfig, temperature: 0 },
      organizationId: input.organizationId,
      reasoningEffort: 'none',
      requestHeadersForProvider: createProviderRequestHeadersResolver({
        attribution,
        ledgerIdentity: deps.ledgerIdentity,
      }),
      responseFormat: { type: 'json_object' },
      signal: request.signal,
      stream: false,
    })
  } catch (error) {
    // A provider failure that got as far as an invocation was still a call.
    const invocation = typeof error === 'object' && error !== null && 'invocation' in error
      ? (error as { invocation?: InvocationRecord }).invocation
      : undefined
    if (invocation) await meter([invocation])
    throw error
  }
  await meter(result.invocations)
  if (result.status !== 'completed' || typeof result.finalAnswer !== 'string') {
    throw new Error(`Agent Store ${request.purpose} inference did not complete`)
  }
  return result.finalAnswer
}
