import type { PrismaClient } from '@prisma/client'
import { localCliHostEngine, localCliRefusalSentence, readLocalCliComputer } from '@nessie/team-admin'
import {
  LOCAL_CLI_CONTEXT_TOKENS, LOCAL_CLI_ENGINES, localModelIsSignedIn, ObservedLocalModelSchema, type AgentModelOption,
} from '@nessie/schemas'

/**
 * Claude Code or Codex on one of the caller's own computers, as the model
 * picker offers it: "Claude Code on {computer}". It spends the owner's own
 * plan through the CLI's sign-in, never Ledger credits, and its prompts go to
 * the provider's cloud, so nothing says it stays on the computer. A signed-out
 * engine is listed but cannot be chosen, with the sentence that fixes it; a
 * paused computer offers nothing, as a paused local host does not.
 */
export const localCliEngineModelOptions = async (prisma: PrismaClient, host: {
  id: string; cliEngine: string | null; executorId: string | null; organizationId: string; custodianUserId: string
  inventory: unknown
}): Promise<AgentModelOption[]> => {
  const engine = localCliHostEngine(host)
  const computer = engine ? await readLocalCliComputer(prisma, host) : null
  const inventory = ObservedLocalModelSchema.array().safeParse(host.inventory)
  if (!engine || !computer || computer.ownerPausedAt || !inventory.success) return []
  const { label, company } = LOCAL_CLI_ENGINES[engine]
  return inventory.data.flatMap((model): AgentModelOption[] => {
    if (model.cliEngine !== engine || model.remoteHost !== null || model.remoteModel !== null
      || !model.capabilities.includes('text')) return []
    const signedIn = localModelIsSignedIn(model)
    return [{
      displayName: model.displayName ?? label,
      description: signedIn
        ? `Uses the ${label} sign-in and plan on ${computer.label}. Prompts go to ${company}.`
        : `${localCliRefusalSentence('signed_out', engine, computer.label)}.`,
      localInferenceHostId: host.id,
      localManifestDigest: model.manifestDigest,
      model: model.name,
      // The local-device lane's signed identifier; it does not select the transport.
      provider: 'local/ollama',
      providerDisplayName: label,
      source: 'local',
      contextWindowTokens: LOCAL_CLI_CONTEXT_TOKENS,
      localCliEngine: engine,
      localComputerLabel: computer.label,
      ...(signedIn ? {} : { selectionDisabled: true }),
    }]
  })
}
