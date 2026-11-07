import { Prisma } from '@prisma/client'
import { isExecutorLocalWeightsSource, type ObservedLocalModel } from '@nessie/schemas'

type SavedCapabilities = { identitySource?: unknown; modelRevision?: unknown; capabilities?: unknown;
  maxOutputTokens?: unknown }

/**
 * A saved local-model choice uses whatever its computer is running under that
 * model name. A digest names exact weights (Ollama) or an exact owner
 * configuration (Strata), so pulling newer weights, turning on vision or
 * raising a limit used to change it and leave every saved choice refused as
 * "model changed" until someone chose it again.
 *
 * The heartbeat moves an active binding to the digest its host now reports
 * for the same name and kind of model, still local, and advances its revision
 * so a run pinned to the old model is fenced. It never widens what the choice
 * consented to: the saved capabilities keep only those the model still offers,
 * so a capability added later (vision) is used only after choosing again, and
 * the saved context and output shrink to what the model now allows. It stays
 * fenced only when the model is no longer local or has lost text or tools the
 * agent depends on.
 */
export const followRunningLocalModels = async (tx: Prisma.TransactionClient, input: {
  hostId: string; inventory: readonly ObservedLocalModel[]
}): Promise<number> => {
  const running = input.inventory.filter((model) => isExecutorLocalWeightsSource(model)
    && model.remoteHost === null && model.remoteModel === null && model.capabilities.includes('text'))
  if (running.length === 0) return 0
  const bindings = await tx.agentLocalInferenceBinding.findMany({
    where: { hostId: input.hostId, status: 'active', inferenceSource: { equals: Prisma.DbNull },
      modelName: { in: running.map((model) => model.name) },
      manifestDigest: { notIn: running.map((model) => model.manifestDigest) } },
    select: { id: true, modelName: true, manifestDigest: true, numCtx: true, capabilitySnapshot: true },
  })
  let followed = 0
  for (const binding of bindings) {
    const saved = (binding.capabilitySnapshot ?? {}) as SavedCapabilities
    const capabilities = Array.isArray(saved.capabilities)
      ? saved.capabilities.filter((capability): capability is string => typeof capability === 'string') : null
    const model = running.find((candidate) => candidate.name === binding.modelName
      && (candidate.identitySource ?? null) === (saved.identitySource ?? null))
    if (!model || !capabilities
      || (capabilities.includes('tools') && !model.capabilities.includes('tools'))) continue
    const offered = new Set<string>(model.capabilities)
    const maxOutputTokens = typeof saved.maxOutputTokens === 'number' && model.maxOutputTokens !== undefined
      ? Math.min(saved.maxOutputTokens, model.maxOutputTokens) : saved.maxOutputTokens
    const snapshot = { ...(binding.capabilitySnapshot as Record<string, unknown>),
      capabilities: capabilities.filter((capability) => offered.has(capability)),
      ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
      ...(model.modelRevision ? { modelRevision: model.modelRevision } : {}) }
    const moved = await tx.agentLocalInferenceBinding.updateMany({
      where: { id: binding.id, status: 'active', manifestDigest: binding.manifestDigest },
      data: { manifestDigest: model.manifestDigest, capabilitySnapshot: snapshot as Prisma.InputJsonValue,
        numCtx: model.numCtxCap === null ? binding.numCtx : Math.min(binding.numCtx, model.numCtxCap),
        revision: { increment: 1 } },
    })
    followed += moved.count
  }
  return followed
}
