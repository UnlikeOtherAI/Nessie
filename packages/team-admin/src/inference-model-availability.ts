import type { PrismaClient } from '@prisma/client'
import type { InferenceRequestShape } from '@nessie/schemas'

/**
 * Which Ledger provider/model pairs an organisation owner has switched OFF,
 * and how the organisation reaches each pair it uses.
 *
 * The deployment's catalogue is Ledger's, not Nessie's: "every model available
 * in the deployment" is whatever Ledger offers, and nothing local enumerates
 * it. So availability is stored as an **exception list** rather than an
 * allow-list — an `inference_models` row exists for a pair only once somebody
 * has had an opinion about it, and `enabled = false` is that opinion.
 *
 * Absent row ⇒ available. That is what makes the page safe to ship against a
 * catalogue that grows without anybody's involvement: a model Ledger adds
 * tomorrow is usable tomorrow, not invisible until an owner notices it.
 *
 * The same rows are read by the worker's org-provider override path
 * (`worker/src/run/inference-provider.ts`), which requires
 * `enabled = true AND lifecycle_status = 'approved'` before an override
 * applies. Those two readings do not collide: a row this module writes is
 * created as a `draft` container, so it can never switch a run's destination —
 * it only ever answers "may this pair be selected?" and "on which wire shape?".
 * See docs/standards/inference-model-availability.md.
 */

export const MODEL_PAIR_SEPARATOR = '\u0000'

export const modelPairKey = (provider: string, model: string): string =>
  `${provider}${MODEL_PAIR_SEPARATOR}${model}`

export type DisabledModelPairs = ReadonlySet<string>
export type ModelAvailabilityDecisions = ReadonlyMap<string, boolean>
export type ModelRequestShapeDecisions = ReadonlyMap<string, InferenceRequestShape>

/**
 * Every pair this organisation has explicitly disabled.
 *
 * Deliberately one query returning the whole exception list rather than a
 * per-pair existence check: the picker has to filter a few hundred catalogue
 * entries in one pass, and the set is small by construction — it holds only
 * the pairs an owner has actually touched.
 */
export const loadDisabledModelPairs = async (
  prisma: PrismaClient,
  organizationId: string,
): Promise<Set<string>> => {
  const rows = await prisma.inferenceModel.findMany({
    select: { model: true, provider: { select: { providerKey: true } } },
    where: { enabled: false, organizationId },
  })
  return new Set(rows.map((row) => modelPairKey(row.provider.providerKey, row.model)))
}

const REQUEST_SHAPE_COLUMN: Record<'chat_completions' | 'anthropic_messages', InferenceRequestShape> = {
  anthropic_messages: 'anthropic-messages',
  chat_completions: 'chat-completions',
}

/**
 * Every pair the organisation has decided a request shape for. An
 * organisation-level decision only: a team narrows availability, never how
 * the organisation reaches a model.
 */
export const loadModelRequestShapeDecisions = async (
  prisma: PrismaClient,
  organizationId: string,
): Promise<Map<string, InferenceRequestShape>> => {
  const rows = await prisma.inferenceModel.findMany({
    select: { model: true, provider: { select: { providerKey: true } }, requestShape: true },
    where: { organizationId, requestShape: { not: null } },
  })
  return new Map(rows.flatMap((row) => row.requestShape
    ? [[modelPairKey(row.provider.providerKey, row.model), REQUEST_SHAPE_COLUMN[row.requestShape]] as const]
    : []))
}

/**
 * The shape a run speaks to a pair: the organisation's decision when it made
 * one, else Chat Completions where Ledger serves it — every pair there was
 * before a Messages-only service could be listed — and otherwise none. A pair
 * with none is not served: it is listed on Admin › AI models with the choice
 * to make and offered to nobody until it is made.
 */
export const resolveModelRequestShape = (
  offered: readonly InferenceRequestShape[] | undefined,
  decision: InferenceRequestShape | undefined,
): InferenceRequestShape | null => {
  const shapes = offered ?? ['chat-completions']
  if (decision && shapes.includes(decision)) return decision
  return shapes.includes('chat-completions') ? 'chat-completions' : null
}

/** A pair as the catalogue lists it, with the shapes Ledger serves it on. */
export type ModelPairOffer = {
  model: string
  provider: string
  requestShapes?: readonly InferenceRequestShape[] | undefined
}

export const isModelPairServed = (
  shapes: ModelRequestShapeDecisions,
  option: ModelPairOffer,
): boolean =>
  resolveModelRequestShape(option.requestShapes, shapes.get(modelPairKey(option.provider, option.model))) !== null

/**
 * Every local decision for one team, keyed by its Ledger provider/model pair.
 *
 * An absent row inherits the organisation's allowed state. A true row is
 * meaningful because it records that a team reversed its own earlier disable;
 * it never overrides an organisation-level disable, which callers check first.
 */
export const loadTeamModelAvailabilityDecisions = async (
  prisma: PrismaClient,
  teamId: string,
): Promise<Map<string, boolean>> => {
  const rows = await prisma.teamInferenceModelAvailability.findMany({
    select: { enabled: true, model: true, provider: true },
    where: { teamId },
  })
  return new Map(rows.map((row) => [modelPairKey(row.provider, row.model), row.enabled]))
}

/** Every pair this team explicitly disabled, not its inherited org exclusions. */
export const loadDisabledTeamModelPairs = async (
  prisma: PrismaClient,
  teamId: string,
): Promise<Set<string>> => {
  const rows = await prisma.teamInferenceModelAvailability.findMany({
    select: { model: true, provider: true },
    where: { enabled: false, teamId },
  })
  return new Set(rows.map((row) => modelPairKey(row.provider, row.model)))
}

export const isModelPairDisabled = (
  disabled: DisabledModelPairs,
  provider: string | null | undefined,
  model: string | null | undefined,
): boolean => {
  const providerKey = provider?.trim()
  const modelName = model?.trim()
  if (!providerKey || !modelName) return false
  return disabled.has(modelPairKey(providerKey, modelName))
}

/**
 * What one scope answers a pair with: the organisation's exception list, at a
 * team also the team's own, and the organisation's request-shape decisions.
 * The organisation stays the upper bound — a team can narrow it, never widen
 * it — and the shape is the organisation's alone.
 */
export type ScopeModelPairDecisions = {
  organization: DisabledModelPairs
  team: DisabledModelPairs
  requestShapes: ModelRequestShapeDecisions
}

export const loadScopeModelPairDecisions = async (
  prisma: PrismaClient,
  organizationId: string,
  teamId: string | null | undefined,
): Promise<ScopeModelPairDecisions> => {
  const [organization, team, requestShapes] = await Promise.all([
    loadDisabledModelPairs(prisma, organizationId),
    teamId ? loadDisabledTeamModelPairs(prisma, teamId) : new Set<string>(),
    loadModelRequestShapeDecisions(prisma, organizationId),
  ])
  return { organization, requestShapes, team }
}

/**
 * Whether a live Ledger pair may be selected at a scope: not switched off
 * there, and served on a wire shape. The agent picker and the simple model
 * choices both filter through this, so a pair is offered in one exactly when
 * it may be chosen in the other.
 */
export const isModelPairSelectableAtScope = (
  decisions: ScopeModelPairDecisions,
  option: ModelPairOffer,
): boolean =>
  !isModelPairDisabled(decisions.organization, option.provider, option.model)
  && !isModelPairDisabled(decisions.team, option.provider, option.model)
  && isModelPairServed(decisions.requestShapes, option)
