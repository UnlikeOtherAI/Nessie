import type { Prisma, PrismaClient } from '@prisma/client'
import { ObservedLocalModelSchema } from '@nessie/schemas'

type Db = PrismaClient | Prisma.TransactionClient

/** The protocol's local bound: a host reporting more is refused, so an owner cannot enter more either. */
export const LOCAL_MODEL_CONTEXT_MAX = 1_000_000

/**
 * The contexts a host's owner entered for models whose provider reports none,
 * by model name. A reported context always wins; these only fill the gap.
 */
type StoredModelContext = { contextTokens: number; setByUserId: string; updatedAt: string }

const parseModelContexts = (value: unknown): Record<string, StoredModelContext> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, StoredModelContext> = {}
  for (const [name, entry] of Object.entries(value as Record<string, unknown>)) {
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const row = entry as Record<string, unknown>
      if (typeof row.contextTokens === 'number') {
        out[name] = {
          contextTokens: row.contextTokens,
          setByUserId: typeof row.setByUserId === 'string' ? row.setByUserId : '',
          updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : '',
        }
      }
    }
  }
  return out
}

export const enteredModelContexts = async (db: Db, hostId: string): Promise<Map<string, number>> => {
  const host = await db.localInferenceHost.findUnique({ where: { id: hostId }, select: { modelContexts: true } })
  const contexts = parseModelContexts(host?.modelContexts)
  return new Map(Object.entries(contexts).map(([name, entry]) => [name, entry.contextTokens]))
}

/**
 * The budget a Claude Code or Codex turn is sent with. The CLI manages its own
 * window and reports none (executor docs/local-cli-engines.md §2), so its
 * owner is never asked; this is a budget below the smallest window in use.
 */
export const LOCAL_CLI_CONTEXT_TOKENS = 100_000

/**
 * What a binding uses: the provider's own report, else the CLI engine's
 * ordinary budget, else what the owner entered, else nothing known.
 */
export const modelContext = (model: { name: string; numCtxCap: number | null; cliEngine?: string | undefined },
  entered: ReadonlyMap<string, number>): number | null => model.numCtxCap
  ?? (model.cliEngine ? LOCAL_CLI_CONTEXT_TOKENS : entered.get(model.name) ?? null)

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
    select: { inventory: true, modelContexts: true } })
  const inventory = ObservedLocalModelSchema.array().safeParse(host?.inventory)
  const model = inventory.success ? inventory.data.find((item) => item.name === input.modelName) : undefined
  if (!host || !model) throw new LocalModelContextError('NOT_FOUND', 'That model is not on this computer.')
  if (model.numCtxCap !== null || model.cliEngine) {
    throw new LocalModelContextError('CONTEXT_REPORTED', 'This computer already reports the model\'s context window.')
  }
  const contexts = parseModelContexts(host.modelContexts)
  contexts[input.modelName] = {
    contextTokens: input.contextTokens,
    setByUserId: input.custodianUserId,
    updatedAt: new Date().toISOString(),
  }
  await prisma.localInferenceHost.update({
    where: { id: input.hostId },
    data: { modelContexts: contexts },
  })
}
