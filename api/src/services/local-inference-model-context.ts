import type { Prisma, PrismaClient } from '@prisma/client'
import { LOCAL_CLI_CONTEXT_TOKENS, ObservedLocalModelSchema, type LocalCliEngine } from '@nessie/schemas'

type Db = PrismaClient | Prisma.TransactionClient

/** The protocol's local bound: a host reporting more is refused, so an owner cannot enter more either. */
export const LOCAL_MODEL_CONTEXT_MAX = 1_000_000

/**
 * The contexts a host's owner entered for models whose provider reports none,
 * by model name. A reported context always wins; these only fill the gap.
 */
export const enteredModelContexts = async (db: Db, hostId: string): Promise<Map<string, number>> => new Map(
  (await db.localInferenceModelContext.findMany({ where: { hostId },
    select: { modelName: true, contextTokens: true } }))
    .map((row) => [row.modelName, row.contextTokens]))

/**
 * What a binding uses: the provider's own report, else what the owner entered, else nothing known.
 * Claude Code and Codex manage their own context, so their binding plans with the agent's
 * ordinary budget (`LOCAL_CLI_CONTEXT_TOKENS`) and the owner is never asked for one.
 */
export const modelContext = (model: { name: string; numCtxCap: number | null; cliEngine?: LocalCliEngine },
  entered: ReadonlyMap<string, number>): number | null => model.cliEngine ? LOCAL_CLI_CONTEXT_TOKENS
  : model.numCtxCap ?? entered.get(model.name) ?? null

export class LocalModelContextError extends Error {
  override readonly name = 'LocalModelContextError'
  constructor(readonly code: 'NOT_FOUND' | 'CONTEXT_REPORTED', message: string) { super(message) }
}

/**
 * The computer's owner enters the context of a model its provider does not
 * report. Only a model the host currently reports without one can take it; a
 * reported context is the provider's and is never overridden here.
 */
export const enterModelContext = async (prisma: PrismaClient, input: {
  organizationId: string; custodianUserId: string; hostId: string; modelName: string; contextTokens: number
}): Promise<void> => {
  const host = await prisma.localInferenceHost.findFirst({ where: { id: input.hostId,
    organizationId: input.organizationId, custodianUserId: input.custodianUserId, revokedAt: null },
    select: { inventory: true } })
  const inventory = ObservedLocalModelSchema.array().safeParse(host?.inventory)
  const model = inventory.success ? inventory.data.find((item) => item.name === input.modelName) : undefined
  if (!host || !model) throw new LocalModelContextError('NOT_FOUND', 'That model is not on this computer.')
  if (model.numCtxCap !== null || model.cliEngine) {
    throw new LocalModelContextError('CONTEXT_REPORTED', 'This computer already reports the model\'s context window.')
  }
  await prisma.localInferenceModelContext.upsert({
    where: { hostId_modelName: { hostId: input.hostId, modelName: input.modelName } },
    create: { hostId: input.hostId, modelName: input.modelName, contextTokens: input.contextTokens,
      setByUserId: input.custodianUserId },
    update: { contextTokens: input.contextTokens, setByUserId: input.custodianUserId },
  })
}
