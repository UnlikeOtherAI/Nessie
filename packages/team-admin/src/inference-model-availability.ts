import type { Prisma, PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import {
  allowedHostingRegions,
  intersectHostingRegions,
  isHostingRegionAllowed,
  MODEL_HOSTING_REGIONS,
  MODEL_HOSTING_REGIONS_SETTING_KEY,
  type ModelHostingRegion,
} from '@nessie/schemas'

/**
 * Which Ledger provider/model pairs an organisation owner has switched OFF.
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
 * it only ever answers "may this pair be selected?". See
 * docs/standards/inference-model-availability.md.
 */

export const MODEL_PAIR_SEPARATOR = '\u0000'

export const modelPairKey = (provider: string, model: string): string =>
  `${provider}${MODEL_PAIR_SEPARATOR}${model}`

export type DisabledModelPairs = ReadonlySet<string>
export type ModelAvailabilityDecisions = ReadonlyMap<string, boolean>

/**
 * Every pair this organisation has explicitly disabled.
 *
 * Deliberately one query returning the whole exception list rather than a
 * per-pair existence check: the picker has to filter a few hundred catalogue
 * entries in one pass, and the set is small by construction — it holds only
 * the pairs an owner has actually touched.
 */
export const loadDisabledModelPairs = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
): Promise<Set<string>> => {
  const rows = await prisma.inferenceModel.findMany({
    select: { model: true, provider: { select: { providerKey: true } } },
    where: { enabled: false, organizationId },
  })
  return new Set(rows.map((row) => modelPairKey(row.provider.providerKey, row.model)))
}

/**
 * Every local decision for one team, keyed by its Ledger provider/model pair.
 *
 * An absent row inherits the organisation's allowed state. A true row is
 * meaningful because it records that a team reversed its own earlier disable;
 * it never overrides an organisation-level disable, which callers check first.
 */
export const teamModelAvailabilityOperationKey = (provider: string, model: string): string =>
  `${provider}\x1f${model}`

const parseTeamModelAvailabilityRow = (row: {
  operationKey: string
  status: string | null
  payload: unknown
}): { provider: string; model: string; enabled: boolean } => {
  const p = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
    ? row.payload as Record<string, unknown>
    : {}
  const sep = row.operationKey.indexOf('\x1f')
  const provider = typeof p.provider === 'string'
    ? p.provider
    : (sep >= 0 ? row.operationKey.slice(0, sep) : '')
  const model = typeof p.model === 'string'
    ? p.model
    : (sep >= 0 ? row.operationKey.slice(sep + 1) : '')
  const enabled = typeof p.enabled === 'boolean' ? p.enabled : row.status === 'enabled'
  return { provider, model, enabled }
}

export const loadTeamModelAvailabilityDecisions = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  teamId: string,
): Promise<Map<string, boolean>> => {
  const rows = await prisma.operationReceipt.findMany({
    select: { operationKey: true, status: true, payload: true },
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.TEAM_INFERENCE_MODEL_AVAILABILITY,
      scopeId: teamId,
    },
  })
  return new Map(rows.map((row) => {
    const parsed = parseTeamModelAvailabilityRow(row)
    return [modelPairKey(parsed.provider, parsed.model), parsed.enabled]
  }))
}

/** Every pair this team explicitly disabled, not its inherited org exclusions. */
export const loadDisabledTeamModelPairs = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  teamId: string,
): Promise<Set<string>> => {
  const rows = await prisma.operationReceipt.findMany({
    select: { operationKey: true, status: true, payload: true },
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.TEAM_INFERENCE_MODEL_AVAILABILITY,
      scopeId: teamId,
      status: 'disabled',
    },
  })
  return new Set(rows.map((row) => {
    const parsed = parseTeamModelAvailabilityRow(row)
    return modelPairKey(parsed.provider, parsed.model)
  }))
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

export const ALL_HOSTING_REGIONS: ReadonlySet<ModelHostingRegion> = new Set(MODEL_HOSTING_REGIONS)

/**
 * The hosting regions a scope allows (`inference.hostingRegions`,
 * docs/standards/inference-model-availability.md → "Hosting regions"): the
 * organisation's list, narrowed by the team's own when the organisation did
 * not lock it. No row means all three. Read from the rows directly rather
 * than through the generic resolver, because a team's row must never widen
 * the organisation's — the cascade's "most specific wins" would let it.
 */
export const loadAllowedHostingRegions = async (
  prisma: Pick<PrismaClient, 'scopedSetting'>,
  organizationId: string,
  teamId: string | null | undefined,
): Promise<ReadonlySet<ModelHostingRegion>> => {
  const scopes: Prisma.ScopedSettingWhereInput[] = [{ scope: 'organization' }]
  if (teamId) scopes.push({ scope: 'team', teamId })
  const rows = await prisma.scopedSetting.findMany({
    select: { locked: true, scope: true, value: true },
    where: { key: MODEL_HOSTING_REGIONS_SETTING_KEY, organizationId, OR: scopes },
  })
  const organization = rows.find((row) => row.scope === 'organization')
  const team = rows.find((row) => row.scope === 'team')
  const allowed = allowedHostingRegions(organization?.value ?? null)
  if (!team || organization?.locked) return allowed
  return intersectHostingRegions(allowed, allowedHostingRegions(team.value))
}

/**
 * Everything one scope's selection answers to: the organisation's exception
 * list, at a team also the team's own, and the hosting regions the scope
 * allows. The organisation stays the upper bound — a team can narrow it,
 * never widen it.
 */
export type ScopeDisabledModelPairs = {
  /** The regions whose hosts may be used here; a host Nessie does not know is never switched off by this. */
  hostingRegions: ReadonlySet<ModelHostingRegion>
  organization: DisabledModelPairs
  team: DisabledModelPairs
}

export const loadScopeDisabledModelPairs = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  teamId: string | null | undefined,
): Promise<ScopeDisabledModelPairs> => {
  const [organization, team, hostingRegions] = await Promise.all([
    loadDisabledModelPairs(prisma, organizationId),
    teamId ? loadDisabledTeamModelPairs(prisma, teamId) : new Set<string>(),
    loadAllowedHostingRegions(prisma, organizationId, teamId),
  ])
  return { hostingRegions, organization, team }
}

/**
 * Whether a live Ledger pair may be selected at a scope. The agent picker and
 * the simple model choices both filter through this, so a pair is offered in
 * one exactly when it may be chosen in the other.
 */
export const isModelPairSelectableAtScope = (
  disabled: ScopeDisabledModelPairs,
  provider: string | null | undefined,
  model: string | null | undefined,
): boolean =>
  !isModelPairDisabled(disabled.organization, provider, model)
  && !isModelPairDisabled(disabled.team, provider, model)
  && isHostingRegionAllowed(disabled.hostingRegions, provider)
