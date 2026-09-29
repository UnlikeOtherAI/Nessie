import type { ModelConfig } from '@nessie/config'
import type {
  AgentModelOption,
  AuthorizedActionContext,
  InferenceRequestShape,
  PaginationDirection,
  PaginationMeta,
} from '@nessie/schemas'
import {
  catalogueSnapshot,
  ensureProviderContainer,
  listLedgerAgentModels,
  loadModelRequestShapeDecisions,
  MODEL_PAIR_SEPARATOR,
  modelPairKey,
  REQUEST_SHAPE_COLUMN,
  resolveModelRequestShape,
  servedRequestShape,
  type ModelRequestShapeDecisions,
} from '@nessie/team-admin'

import type {
  DeploymentModelCatalogFilters,
  DeploymentModelRecord,
  SetDeploymentModelsEnabledResult,
} from '../contracts/inference-model-catalog.js'
import { asJsonValue, type PrismaClient } from './inference-control-plane-core.js'
import { countedAgentWhere } from './agent-model-pins.js'

/**
 * The deployment's model catalogue, as the owner-facing Models page reads and
 * writes it.
 *
 * Two facts shape everything here.
 *
 * **The list is Ledger's.** Nothing local enumerates "every model available in
 * the deployment"; Ledger does, per request. So this reads the live catalogue
 * and left-joins the organisation's own `inference_models` rows onto it. A pair
 * with no row is available — the Ledger default — and a Ledger read that fails
 * throws rather than returning a stale guess for the page to render.
 *
 * **A row written here is a container, never a routing override.** The worker's
 * org-provider path only honours a provider/model that is
 * `enabled = true AND lifecycle_status = 'approved'`, so the provider row this
 * upserts stays `draft` and disabled. That keeps one column from carrying two
 * meanings: the page decides selectability, and nothing it writes can redirect
 * a run. See docs/standards/inference-model-availability.md.
 */

/** Everything needed to read the live catalogue for one organisation. */
export type DeploymentModelCatalogSource = {
  config: Pick<ModelConfig, 'apiKey' | 'baseUrl'>
  ledgerPublicUrl?: string | undefined
  organizationId: string
  requestHeaders?: Record<string, string> | undefined
}

export type DeploymentModelCatalogInput = DeploymentModelCatalogSource & {
  cursor?: string | undefined
  direction?: PaginationDirection | undefined
  limit: number
} & DeploymentModelCatalogFilters

export type DeploymentModelCatalogPage = {
  data: DeploymentModelRecord[]
  meta: PaginationMeta
}

/**
 * The cursor is the sorted pair key, and nothing else: the catalogue is a
 * whole in-memory list ordered by `compareAgentModelOptions`, so a boundary row
 * is all a page needs. It stays base64url-encoded because a cursor is opaque to
 * every client by contract (`PaginationMetaSchema`).
 */
const encodeCursor = (option: Pick<AgentModelOption, 'model' | 'provider'>): string =>
  Buffer.from(modelPairKey(option.provider, option.model), 'utf8').toString('base64url')

const decodeCursor = (cursor: string | undefined): string | null => {
  if (!cursor) return null
  try {
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8')
    return decoded.includes(MODEL_PAIR_SEPARATOR) ? decoded : null
  } catch {
    return null
  }
}

/**
 * The filters intentionally apply to Ledger's identifiers before pagination.
 * A local `inference_models` row can describe a withdrawn pair, so filtering
 * it would give an owner a stale and incomplete answer.
 */
export const filterDeploymentModelCatalogue = (
  catalogue: AgentModelOption[],
  filters: DeploymentModelCatalogFilters,
): AgentModelOption[] => {
  const modelNeedle = filters.model?.toLocaleLowerCase()
  const providerNeedle = filters.provider?.toLocaleLowerCase()
  return catalogue.filter((option) =>
    (providerNeedle === undefined
      || option.provider.toLocaleLowerCase().includes(providerNeedle)
      || option.providerDisplayName.toLocaleLowerCase().includes(providerNeedle))
    && (modelNeedle === undefined || option.model.toLocaleLowerCase().includes(modelNeedle)),
  )
}

/**
 * How many agents are pinned to each provider/model pair right now.
 *
 * `deletedAt: null` is load-bearing, not hygiene. `Agent` is soft-deleted, and
 * the count exists so an owner can tell "switching this off strands three
 * agents" from "nobody uses it" — a number inflated by agents somebody already
 * deleted answers neither question, and it is the one number on this page a
 * person acts on.
 */
const loadAgentPinCounts = async (
  prisma: PrismaClient,
  organizationId: string,
): Promise<Map<string, number>> => {
  const grouped = await prisma.agent.groupBy({
    _count: { _all: true },
    by: ['provider', 'model'],
    where: {
      // The same agents the row's list opens (`agent-model-pins.ts`).
      ...countedAgentWhere({ organizationId }),
      model: { not: null },
      provider: { not: null },
    },
  })
  const counts = new Map<string, number>()
  for (const row of grouped) {
    if (!row.provider || !row.model) continue
    counts.set(modelPairKey(row.provider, row.model), row._count._all)
  }
  return counts
}

/** Every local availability decision for this organisation, keyed by pair. */
const loadLocalDecisions = async (
  prisma: PrismaClient,
  organizationId: string,
): Promise<Map<string, boolean>> => {
  const rows = await prisma.inferenceModel.findMany({
    select: { enabled: true, model: true, provider: { select: { providerKey: true } } },
    where: { organizationId },
  })
  return new Map(
    rows.map((row) => [modelPairKey(row.provider.providerKey, row.model), row.enabled]),
  )
}

/**
 * One Ledger pair as the page reads it: the catalogue's facts with the
 * organisation's decisions folded in. Shared with the team catalogue, whose
 * rows differ only in whose availability decision `enabled` is.
 */
export const toDeploymentModelRecord = (
  option: AgentModelOption,
  facts: {
    agentCount: number
    enabled: boolean
    hasLocalDecision: boolean
    requestShapes: ModelRequestShapeDecisions
  },
): DeploymentModelRecord => ({
  agentCount: facts.agentCount,
  ...(option.description ? { description: option.description } : {}),
  displayName: option.displayName,
  enabled: facts.enabled,
  hasLocalDecision: facts.hasLocalDecision,
  model: option.model,
  provider: option.provider,
  providerDisplayName: option.providerDisplayName,
  requestShape: resolveModelRequestShape(
    option.requestShapes,
    facts.requestShapes.get(modelPairKey(option.provider, option.model)),
  ),
  requestShapes: [...(option.requestShapes ?? ['chat-completions'])],
})

export const listDeploymentModelCatalog = async (
  prisma: PrismaClient,
  input: DeploymentModelCatalogInput,
): Promise<DeploymentModelCatalogPage> => {
  const [catalogue, decisions, requestShapes, pins] = await Promise.all([
    listLedgerAgentModels({
      config: input.config,
      ...(input.ledgerPublicUrl ? { ledgerPublicUrl: input.ledgerPublicUrl } : {}),
      ...(input.requestHeaders ? { requestHeaders: input.requestHeaders } : {}),
    }),
    loadLocalDecisions(prisma, input.organizationId),
    loadModelRequestShapeDecisions(prisma, input.organizationId),
    loadAgentPinCounts(prisma, input.organizationId),
  ])

  const filteredCatalogue = filterDeploymentModelCatalogue(catalogue, input)
  const boundary = decodeCursor(input.cursor)
  const boundaryIndex = boundary === null
    ? -1
    : filteredCatalogue.findIndex((option) => modelPairKey(option.provider, option.model) === boundary)
  const backward = input.direction === 'backward' && boundaryIndex >= 0

  const start = backward
    ? Math.max(0, boundaryIndex - input.limit)
    : boundaryIndex + 1
  const slice = filteredCatalogue.slice(start, start + input.limit)

  const data = slice.map((option) => {
    const key = modelPairKey(option.provider, option.model)
    const decision = decisions.get(key)
    return toDeploymentModelRecord(option, {
      agentCount: pins.get(key) ?? 0,
      enabled: decision ?? true,
      hasLocalDecision: decision !== undefined,
      requestShapes,
    })
  })

  const first = slice.at(0)
  const last = slice.at(-1)
  const end = start + slice.length

  return {
    data,
    meta: {
      hasMore: end < filteredCatalogue.length,
      nextCursor: end < filteredCatalogue.length && last ? encodeCursor(last) : null,
      prevCursor: start > 0 && first ? encodeCursor(first) : null,
      total: filteredCatalogue.length,
    },
  }
}

export const DEPLOYMENT_MODEL_ERROR_CODES = {
  NOT_IN_CATALOGUE: 'DEPLOYMENT_MODEL_NOT_IN_CATALOGUE',
  REQUEST_SHAPE_NOT_SERVED: 'DEPLOYMENT_MODEL_REQUEST_SHAPE_NOT_SERVED',
} as const

export class DeploymentModelError extends Error {
  override readonly name = 'DeploymentModelError'

  constructor(readonly code: string, message: string) {
    super(message)
  }
}

const findCatalogueOption = async (
  input: DeploymentModelCatalogSource & { model: string; provider: string },
): Promise<AgentModelOption> => {
  const catalogue = await listLedgerAgentModels({
    config: input.config,
    ...(input.ledgerPublicUrl ? { ledgerPublicUrl: input.ledgerPublicUrl } : {}),
    ...(input.requestHeaders ? { requestHeaders: input.requestHeaders } : {}),
  })
  const option = catalogue.find(
    (entry) => entry.provider === input.provider && entry.model === input.model,
  )
  if (!option) {
    throw new DeploymentModelError(
      DEPLOYMENT_MODEL_ERROR_CODES.NOT_IN_CATALOGUE,
      'That provider and model are not in this deployment’s Ledger catalogue.',
    )
  }
  return option
}

/**
 * The one shape Ledger serves a pair on, as the row records it — where that is
 * not what a run takes without a row (Chat Completions). Null for a pair the
 * owner decides and for a Chat-only pair (`recordServedRequestShape`).
 */
const servedRequestShapeColumn = (option: AgentModelOption) => {
  const served = servedRequestShape(option)
  return served === 'anthropic-messages' ? REQUEST_SHAPE_COLUMN[served] : null
}

/**
 * Persist a set of decisions as one unit. The catalogue is read and scoped
 * before this runs, so the database transaction has one simple responsibility:
 * create only inert provider containers and upsert every requested pair. A
 * pair served on one wire has that wire recorded on its row here, one of the
 * points where the catalogue was already read — never over an owner's choice.
 */
const writeDeploymentModelDecisions = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  options: AgentModelOption[],
  enabled: boolean,
): Promise<void> => {
  if (options.length === 0) return

  const organizationId = actorContext.tenant.organizationId
  const actorId = actorContext.actor.actorId
  const now = new Date()

  await prisma.$transaction(async (transaction) => {
    const tx = transaction as unknown as PrismaClient
    const providers = new Map<string, { id: string; providerKey: string }>()

    for (const option of options) {
      let provider = providers.get(option.provider)
      if (!provider) {
        // This only creates `draft` + disabled containers. In particular, it
        // never changes an existing provider's routing configuration.
        provider = await ensureProviderContainer(tx, { actorId, option, organizationId })
        providers.set(option.provider, provider)
      }

      const requestShape = servedRequestShapeColumn(option)
      await tx.inferenceModel.upsert({
        create: {
          capabilitySnapshot: asJsonValue(catalogueSnapshot(option, now.toISOString())),
          createdByActorId: actorId,
          discoveredAt: now,
          displayName: option.displayName,
          enabled,
          lifecycleStatus: 'draft',
          model: option.model,
          organizationId,
          providerId: provider.id,
          requestShape,
          source: 'static',
          updatedByActorId: actorId,
        },
        update: {
          enabled,
          lastVerifiedAt: now,
          updatedByActorId: actorId,
        },
        where: { providerId_model: { model: option.model, providerId: provider.id } },
      })
      if (requestShape) {
        await tx.inferenceModel.updateMany({
          data: { requestShape },
          where: { model: option.model, providerId: provider.id, requestShape: null },
        })
      }
    }
  }, {
    // A Ledger deployment can legitimately offer hundreds of models (the
    // owner action writes one provider/model uniqueness upsert per pair).
    // Prisma defaults an interactive transaction to five seconds, which can
    // expire halfway through a 687-pair catalogue even on a healthy database.
    maxWait: 5_000,
    timeout: 60_000,
  })
}

export const setDeploymentModelEnabled = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: DeploymentModelCatalogSource & {
    enabled: boolean
    model: string
    provider: string
  },
): Promise<DeploymentModelRecord> => {
  const option = await findCatalogueOption(input)
  const organizationId = actorContext.tenant.organizationId
  await writeDeploymentModelDecisions(prisma, actorContext, [option], input.enabled)

  const [pins, requestShapes] = await Promise.all([
    loadAgentPinCounts(prisma, organizationId),
    loadModelRequestShapeDecisions(prisma, organizationId),
  ])
  return toDeploymentModelRecord(option, {
    agentCount: pins.get(modelPairKey(option.provider, option.model)) ?? 0,
    enabled: input.enabled,
    hasLocalDecision: true,
    requestShapes,
  })
}

/**
 * Decide how runs reach one pair served both ways. Refused when Ledger does
 * not serve the pair on that shape: a decision the wire cannot honour would
 * send every run of the pair to a route Ledger refuses.
 *
 * The row is the same container the availability decision lives on. A pair
 * with no row yet is available — that is the Ledger default — so the row
 * created here says so rather than switching the pair off as a side effect.
 */
export const setDeploymentModelRequestShape = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: DeploymentModelCatalogSource & {
    model: string
    provider: string
    requestShape: InferenceRequestShape
  },
): Promise<DeploymentModelRecord> => {
  const option = await findCatalogueOption(input)
  if (!(option.requestShapes ?? ['chat-completions']).includes(input.requestShape)) {
    throw new DeploymentModelError(
      DEPLOYMENT_MODEL_ERROR_CODES.REQUEST_SHAPE_NOT_SERVED,
      'Ledger does not serve that model on that request shape.',
    )
  }
  const organizationId = actorContext.tenant.organizationId
  const now = new Date()
  await prisma.$transaction(async (transaction) => {
    const tx = transaction as unknown as PrismaClient
    const provider = await ensureProviderContainer(tx, {
      actorId: actorContext.actor.actorId, option, organizationId,
    })
    await tx.inferenceModel.upsert({
      create: {
        capabilitySnapshot: asJsonValue(catalogueSnapshot(option, now.toISOString())),
        createdByActorId: actorContext.actor.actorId,
        discoveredAt: now,
        displayName: option.displayName,
        enabled: true,
        lifecycleStatus: 'draft',
        model: option.model,
        organizationId,
        providerId: provider.id,
        requestShape: REQUEST_SHAPE_COLUMN[input.requestShape],
        source: 'static',
        updatedByActorId: actorContext.actor.actorId,
      },
      update: {
        requestShape: REQUEST_SHAPE_COLUMN[input.requestShape],
        updatedByActorId: actorContext.actor.actorId,
      },
      where: { providerId_model: { model: option.model, providerId: provider.id } },
    })
  }, { maxWait: 5_000, timeout: 60_000 })

  const [pins, decisions, requestShapes] = await Promise.all([
    loadAgentPinCounts(prisma, organizationId),
    loadLocalDecisions(prisma, organizationId),
    loadModelRequestShapeDecisions(prisma, organizationId),
  ])
  const key = modelPairKey(option.provider, option.model)
  return toDeploymentModelRecord(option, {
    agentCount: pins.get(key) ?? 0,
    enabled: decisions.get(key) ?? true,
    hasLocalDecision: true,
    requestShapes,
  })
}

export const setDeploymentModelsEnabled = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: DeploymentModelCatalogSource & DeploymentModelCatalogFilters & { enabled: boolean },
): Promise<SetDeploymentModelsEnabledResult> => {
  // Deliberately fetch once and use that same live result to scope every
  // write. `limit`/cursor do not exist here, so this is the whole matching
  // catalogue rather than whichever page the owner happens to be viewing.
  const catalogue = await listLedgerAgentModels({
    config: input.config,
    ...(input.ledgerPublicUrl ? { ledgerPublicUrl: input.ledgerPublicUrl } : {}),
    ...(input.requestHeaders ? { requestHeaders: input.requestHeaders } : {}),
  })
  const options = filterDeploymentModelCatalogue(catalogue, input)
  await writeDeploymentModelDecisions(prisma, actorContext, options, input.enabled)
  return { enabled: input.enabled, updatedCount: options.length }
}
