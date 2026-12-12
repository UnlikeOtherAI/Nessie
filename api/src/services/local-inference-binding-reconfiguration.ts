import { Prisma } from '@prisma/client'
import { isExecutorLocalWeightsSource, type ObservedLocalModel } from '@nessie/schemas'
import { enteredModelContexts, modelContext } from './local-inference-model-context.js'

type Snapshot = Record<string, unknown>
const MIRRORED = ['capabilities', 'maxOutputTokens', 'identitySource', 'modelRevision'] as const

/** What the binding mirrors from the running model; jsonb does not keep key order, so compare fields. */
const mirrored = (snapshot: Snapshot) => JSON.stringify(MIRRORED.map((key) => key === 'capabilities'
  ? [...(Array.isArray(snapshot.capabilities) ? snapshot.capabilities as unknown[] : [])].map(String).sort()
  : snapshot[key] ?? null))

/**
 * A saved local-model choice uses whatever its computer runs. Every heartbeat
 * mirrors the running model onto each active local binding on that host: its
 * digest, its context (the provider's report for that model, or the one its
 * owner entered when the provider reports none), every capability it offers (vision included, so
 * images reach a model that can see them) and its output ceiling, or none when it reports none. Pulling
 * newer Ollama weights, editing a Strata endpoint or changing a limit
 * therefore never leaves an agent red as "model changed".
 *
 * The model is matched by the saved name. When that name is gone and the
 * computer runs exactly one local model, the choice moves to that model and
 * the agent's (or a built-in's private) model name follows it. A model served
 * remotely is never chosen: local inference keeps prompts on the computer.
 * Any change advances the binding's revision, so a run pinned to the previous
 * model is fenced rather than sent to a different one.
 */
export const followRunningLocalModels = async (tx: Prisma.TransactionClient, input: {
  hostId: string; inventory: readonly ObservedLocalModel[]
}): Promise<number> => {
  const running = input.inventory.filter((model) => isExecutorLocalWeightsSource(model)
    && model.remoteHost === null && model.remoteModel === null && model.capabilities.includes('text'))
  if (running.length === 0) return 0
  const bindings = await tx.agentLocalInferenceBinding.findMany({
    where: { hostId: input.hostId, status: 'active', inferenceSource: { equals: Prisma.DbNull } },
    select: { id: true, modelName: true, manifestDigest: true, numCtx: true, capabilitySnapshot: true },
  })
  if (bindings.length === 0) return 0
  const entered = await enteredModelContexts(tx, input.hostId)
  let followed = 0
  for (const binding of bindings) {
    const model = running.find((candidate) => candidate.name === binding.modelName)
      ?? (running.length === 1 ? running[0] : undefined)
    if (!model) continue
    const saved = (binding.capabilitySnapshot ?? {}) as Snapshot
    // A value the model no longer reports is dropped, not kept from an older report.
    const snapshot: Snapshot = Object.fromEntries(Object.entries(saved)
      .filter(([key]) => !(MIRRORED as readonly string[]).includes(key)))
    Object.assign(snapshot, { capabilities: model.capabilities },
      model.maxOutputTokens === undefined ? {} : { maxOutputTokens: model.maxOutputTokens },
      model.identitySource ? { identitySource: model.identitySource } : {},
      model.modelRevision ? { modelRevision: model.modelRevision } : {})
    // The provider's report, else the owner's entry; with neither, the binding keeps what it had.
    const numCtx = modelContext(model, entered) ?? binding.numCtx
    if (model.name === binding.modelName && model.manifestDigest === binding.manifestDigest
      && numCtx === binding.numCtx && mirrored(snapshot) === mirrored(saved)) continue
    const moved = await tx.agentLocalInferenceBinding.updateMany({
      where: { id: binding.id, status: 'active', manifestDigest: binding.manifestDigest, modelName: binding.modelName },
      data: { modelName: model.name, manifestDigest: model.manifestDigest, numCtx,
        capabilitySnapshot: snapshot as Prisma.InputJsonValue, revision: { increment: 1 } },
    })
    if (moved.count !== 1) continue
    if (model.name !== binding.modelName) {
      await tx.agent.updateMany({ where: { localInferenceBindingId: binding.id, model: binding.modelName },
        data: { model: model.name } })
      await tx.modelSubscriptionAgentGrant.updateMany({
        where: { localInferenceBindingId: binding.id, model: binding.modelName }, data: { model: model.name } })
    }
    followed += 1
  }
  return followed
}
