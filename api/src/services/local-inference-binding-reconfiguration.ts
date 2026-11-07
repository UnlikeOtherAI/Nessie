import type { Prisma } from '@prisma/client'
import { isExecutorLocalWeightsSource, type ObservedLocalModel } from '@nessie/schemas'

type SavedCapabilities = { identitySource?: unknown; modelRevision?: unknown; capabilities?: unknown;
  maxOutputTokens?: unknown }

/**
 * A saved choice of an owner-configured endpoint model (Strata on the owner's
 * computer) follows its owner's later edits of that same model. The endpoint's
 * manifest digest hashes its whole configuration, so turning on vision or
 * raising a limit used to change the digest and leave every saved choice
 * refused as "model changed" until someone chose it again.
 *
 * Only the same model follows: the same host and name, an owner configuration
 * declaring the same weights revision, still local, still offering every
 * capability the choice was saved with and at least its context and output.
 * The saved capability snapshot is kept as it was, so a capability the owner
 * added later (vision) is never used by a choice that did not consent to it;
 * choosing again adopts it. Each followed choice advances its revision, so a
 * run pinned to the old configuration is fenced. Observed Ollama weights are
 * never followed: a new digest there is different weights.
 */
export const followOwnerReconfiguredBindings = async (tx: Prisma.TransactionClient, input: {
  hostId: string; inventory: readonly ObservedLocalModel[]
}): Promise<number> => {
  const configured = input.inventory.filter((model) => model.identitySource === 'owner_configuration'
    && model.modelRevision && isExecutorLocalWeightsSource(model) && model.remoteHost === null
    && model.remoteModel === null)
  if (configured.length === 0) return 0
  const bindings = await tx.agentLocalInferenceBinding.findMany({
    where: { hostId: input.hostId, status: 'active', modelName: { in: configured.map((model) => model.name) },
      manifestDigest: { notIn: configured.map((model) => model.manifestDigest) } },
    select: { id: true, modelName: true, manifestDigest: true, numCtx: true, capabilitySnapshot: true,
      inferenceSource: true },
  })
  let followed = 0
  for (const binding of bindings) {
    const saved = (binding.capabilitySnapshot ?? {}) as SavedCapabilities
    const capabilities = Array.isArray(saved.capabilities) ? saved.capabilities : null
    if (binding.inferenceSource !== null || saved.identitySource !== 'owner_configuration'
      || typeof saved.modelRevision !== 'string' || !capabilities) continue
    const model = configured.find((candidate) => candidate.name === binding.modelName
      && candidate.modelRevision === saved.modelRevision
      && capabilities.every((capability) => candidate.capabilities.includes(capability as never))
      && (candidate.numCtxCap === null || candidate.numCtxCap >= binding.numCtx)
      && (typeof saved.maxOutputTokens !== 'number'
        || (candidate.maxOutputTokens ?? 0) >= saved.maxOutputTokens))
    if (!model) continue
    const moved = await tx.agentLocalInferenceBinding.updateMany({
      where: { id: binding.id, status: 'active', manifestDigest: binding.manifestDigest },
      data: { manifestDigest: model.manifestDigest, revision: { increment: 1 } },
    })
    followed += moved.count
  }
  return followed
}
