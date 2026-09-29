import type { PrismaClient } from '@prisma/client'
import type { AgentModelOption, InferenceRequestShape } from '@nessie/schemas'

/**
 * The organisation's row for a Ledger pair, as every catalogue-reading write
 * makes it: the Models page's availability decision, an agent or a tier saved
 * with the pair. One implementation, because the row has one meaning
 * (docs/standards/inference-model-availability.md).
 *
 * A row written here is a container, never a routing override: the provider
 * row is `draft` and disabled, and the worker's org-provider path honours only
 * an approved, enabled provider. What the row does carry is the pair's
 * request shape — the wire a run speaks — which the worker reads with one
 * indexed query and never from the catalogue.
 */

export const REQUEST_SHAPE_COLUMN = {
  'anthropic-messages': 'anthropic_messages',
  'chat-completions': 'chat_completions',
} as const

/**
 * The one shape Ledger serves a pair on, when there is exactly one; null for a
 * pair served both ways, which is the owner's to decide. An option without
 * shapes is every option there was before a Messages-only service could be
 * listed: Chat Completions alone.
 */
export const servedRequestShape = (
  option: Pick<AgentModelOption, 'requestShapes'>,
): InferenceRequestShape | null => {
  const shapes = option.requestShapes ?? ['chat-completions']
  return shapes.length === 1 ? shapes[0]! : null
}

/**
 * Ledger tells us a pair exists and what it is called; it does not publish a
 * capability profile in the `/v1/models` listing. The snapshot is therefore
 * recorded as `static` with the conservative shape the runtime already assumes
 * for a Ledger chat model, and the capability catalogue remains the authority
 * at run time — this column is not read by any dispatch path for these rows.
 */
export const catalogueSnapshot = (option: AgentModelOption, discoveredAt: string) => ({
  discoveredAt,
  displayName: option.displayName,
  model: option.model,
  provider: option.provider,
  source: 'static' as const,
  structuredOutputMode: 'native-json' as const,
  supportsChat: true,
  supportsEmbeddings: false,
  supportsModelDiscovery: true,
  supportsStreaming: true,
  supportsVision: false,
  systemPromptMode: 'native' as const,
  toolCallingMode: 'native' as const,
  toolResultMode: 'native-tool-message' as const,
  usageReporting: {
    cacheReadTokens: false,
    cacheWriteTokens: false,
    cachedInputTokens: false,
    cachedOutputTokens: false,
    inputTokens: true,
    outputTokens: true,
    providerReportedCost: false,
  },
})

/**
 * The container row for a Ledger service id.
 *
 * Created `draft` + disabled deliberately: the worker treats an approved,
 * enabled provider row as an organisation-level routing override, and these
 * rows govern availability and the wire, not routing. A container that could
 * redirect a run would be a second meaning on the same column.
 */
export const ensureProviderContainer = async (
  prisma: PrismaClient,
  input: { actorId: string; option: AgentModelOption; organizationId: string },
): Promise<{ id: string; providerKey: string }> => {
  const existing = await prisma.inferenceProvider.findFirst({
    select: { id: true, providerKey: true },
    where: { organizationId: input.organizationId, providerKey: input.option.provider },
  })
  if (existing) return existing

  return prisma.inferenceProvider.create({
    data: {
      connectorKind: 'compiled',
      createdByActorId: input.actorId,
      displayName: input.option.providerDisplayName,
      enabled: false,
      healthStatus: 'unknown',
      lifecycleStatus: 'draft',
      organizationId: input.organizationId,
      providerKey: input.option.provider,
      supportsModelDiscovery: true,
      updatedByActorId: input.actorId,
    },
    select: { id: true, providerKey: true },
  })
}

/**
 * Record on the pair's row the one shape Ledger serves it on, where that is
 * not what a run takes without a row. A run on a pair with no row speaks Chat
 * Completions, so only a Messages-only pair is recorded — Claude on Ledger's
 * own Anthropic service — and it is recorded at the points where the API has
 * already read the catalogue: an agent or a tier saved with the pair, and the
 * pair's availability decided. Never on a plain page read.
 *
 * A row with no row yet stays available (`enabled: true`): recording the wire
 * is not a disable. A shape the owner already chose is never overwritten.
 */
export const recordServedRequestShape = async (
  prisma: PrismaClient,
  input: { actorId: string; option: AgentModelOption; organizationId: string },
): Promise<void> => {
  const served = servedRequestShape(input.option)
  if (served !== 'anthropic-messages') return
  const requestShape = REQUEST_SHAPE_COLUMN[served]
  const provider = await ensureProviderContainer(prisma, input)
  const existing = await prisma.inferenceModel.findFirst({
    select: { id: true, requestShape: true },
    where: { model: input.option.model, providerId: provider.id },
  })
  if (!existing) {
    const now = new Date()
    await prisma.inferenceModel.create({
      data: {
        capabilitySnapshot: catalogueSnapshot(input.option, now.toISOString()),
        createdByActorId: input.actorId,
        discoveredAt: now,
        displayName: input.option.displayName,
        enabled: true,
        lifecycleStatus: 'draft',
        model: input.option.model,
        organizationId: input.organizationId,
        providerId: provider.id,
        requestShape,
        source: 'static',
        updatedByActorId: input.actorId,
      },
    })
    return
  }
  if (existing.requestShape === null) {
    await prisma.inferenceModel.update({
      data: { requestShape, updatedByActorId: input.actorId },
      where: { id: existing.id },
    })
  }
}
