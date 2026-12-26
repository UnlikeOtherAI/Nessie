import type { ModelConfig } from '@nessie/config'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { type AgentModelOption, AgentModelOptionSchema } from '@nessie/schemas'
import {
  attributionFromActorContext,
  isLedgerEndpoint,
  ledgerAgentEndpoint,
  type LedgerIdentityService,
  type PinnedFetch,
} from '@nessie/runtime'
import { z } from 'zod'
import { compareAgentModelOptions } from './agent-model-order.js'

const DEFAULT_LEDGER_URL = 'https://ledger.unlikeotherai.com'
const LEDGER_MODELS_PATH = '/v1/models'
const LEDGER_MODELS_TIMEOUT_MS = 10_000
const MAX_MODEL_TOKENS = 2_147_483_647

const LedgerModelListSchema = z.object({
  data: z.array(z.object({
    id: z.string(),
    kind: z.string().optional(),
    display_name: z.string().optional(),
    description: z.string().optional(),
    service: z.object({
      id: z.string(),
      name: z.string(),
    }).optional(),
    endpoints: z.array(z.string()).optional(),
    // Capability metadata is advisory. Keep a malformed provider value from
    // invalidating otherwise usable model selection; the limit reader validates it.
    max_input_tokens: z.unknown().optional(),
    max_output_tokens: z.unknown().optional(),
    // The rates Ledger publishes for the model. Advisory for the same reason:
    // `listLedgerModelServicePrices` validates it and skips what it cannot read.
    pricing: z.unknown().optional(),
  })),
})

/**
 * The part of a listing's `pricing` a local estimate can use. Token prices are
 * per million tokens (Ledger's own `basis` for the `tokens` unit); a model
 * priced per request, image or second has nothing a token ledger can multiply.
 */
const LedgerModelPricingSchema = z.object({
  cached_input_price: z.number().finite().nonnegative().nullable().optional(),
  currency: z.string(),
  input_price: z.number().finite().nonnegative().nullable().optional(),
  output_price: z.number().finite().nonnegative().nullable().optional(),
  unit: z.string(),
})

/** One model's published token price, in US dollars per million tokens. */
export type LedgerModelServicePrice = {
  provider: string
  model: string
  inputPerMillion: number | null
  outputPerMillion: number | null
  cachedInputPerMillion: number | null
}

export const LEDGER_AGENT_MODEL_CATALOG_ERROR_CODES = {
  INVALID_RESPONSE: 'LEDGER_MODEL_CATALOG_INVALID_RESPONSE',
  MODEL_NOT_AVAILABLE: 'LEDGER_AGENT_MODEL_NOT_AVAILABLE',
  REQUEST_FAILED: 'LEDGER_MODEL_CATALOG_REQUEST_FAILED',
  UNCONFIGURED: 'LEDGER_MODEL_CATALOG_UNCONFIGURED',
} as const

type LedgerAgentModelCatalogErrorCode =
  (typeof LEDGER_AGENT_MODEL_CATALOG_ERROR_CODES)[keyof typeof LEDGER_AGENT_MODEL_CATALOG_ERROR_CODES]

export class LedgerAgentModelCatalogError extends Error {
  override readonly name = 'LedgerAgentModelCatalogError'

  constructor(
    readonly code: LedgerAgentModelCatalogErrorCode,
    message: string,
  ) {
    super(message)
  }
}

type LedgerAgentModelCatalogConfig = Pick<ModelConfig, 'apiKey' | 'baseUrl'>

type ListLedgerAgentModelsOptions = {
  config: LedgerAgentModelCatalogConfig
  fetchImpl?: PinnedFetch
  ledgerPublicUrl?: string
  requestHeaders?: Record<string, string>
  /** Aborts the catalogue request for a caller that stops waiting before it times out. */
  signal?: AbortSignal
}

const trimmed = (value: string | undefined): string | undefined => {
  const result = value?.trim()
  return result || undefined
}

const ledgerModelsEndpoint = (input: {
  baseUrl: string | undefined
  ledgerPublicUrl: string | undefined
}): URL => {
  const baseUrl = trimmed(input.baseUrl)
  if (!baseUrl) {
    throw new LedgerAgentModelCatalogError(
      LEDGER_AGENT_MODEL_CATALOG_ERROR_CODES.UNCONFIGURED,
      'Agent model selection requires a configured Ledger model URL.',
    )
  }

  try {
    const configuredLedgerUrl = new URL(
      trimmed(input.ledgerPublicUrl) ?? DEFAULT_LEDGER_URL,
    )
    const configuredModelUrl = new URL(baseUrl)
    if (configuredModelUrl.origin !== configuredLedgerUrl.origin) {
      throw new Error('model URL does not point to Ledger')
    }
    return new URL(LEDGER_MODELS_PATH, configuredLedgerUrl.origin)
  } catch {
    throw new LedgerAgentModelCatalogError(
      LEDGER_AGENT_MODEL_CATALOG_ERROR_CODES.UNCONFIGURED,
      'Agent model selection requires a configured Ledger model URL.',
    )
  }
}

const optionKey = (option: Pick<AgentModelOption, 'model' | 'provider'>): string =>
  `${option.provider}\u0000${option.model}`

/**
 * Keep catalogue discovery on the same authenticated path as model inference:
 * a signing deployment signs the listing with the caller's user/run provenance
 * and still fails closed when that user has no linked UOA identity. A
 * deployment with no signer configured lists on the Ledger API key alone, which
 * is exactly what the token scopes the catalogue to — see
 * `loadLedgerIdentitySettings`. `listLedgerAgentModels` adds the bearer.
 */
export const ledgerAgentModelCatalogRequestHeaders = async (input: {
  actorContext: AuthorizedActionContext
  ledgerIdentity: LedgerIdentityService | null
}): Promise<Record<string, string>> => {
  if (!input.ledgerIdentity) {
    return {}
  }

  try {
    return await input.ledgerIdentity.requestHeaders(
      attributionFromActorContext(input.actorContext, {
        systemComponent: 'agent-model-catalog',
      }),
      { requireUoaIdentity: true },
    )
  } catch {
    throw new LedgerAgentModelCatalogError(
      LEDGER_AGENT_MODEL_CATALOG_ERROR_CODES.REQUEST_FAILED,
      'Agent model selection requires a linked UnlikeOtherAI identity for the active team.',
    )
  }
}

const toAgentModelOptions = (
  payload: z.infer<typeof LedgerModelListSchema>,
): AgentModelOption[] => {
  const options = new Map<string, AgentModelOption>()

  for (const entry of payload.data) {
    const serviceId = trimmed(entry.service?.id)
    const serviceName = trimmed(entry.service?.name)
    const model = trimmed(entry.id)
    if (
      entry.kind !== 'service'
      || !serviceId
      || !serviceName
      || !model
      || !entry.endpoints?.includes(ledgerAgentEndpoint(serviceId))
    ) {
      continue
    }

    const displayName = trimmed(entry.display_name) ?? model
    const description = trimmed(entry.description)
    const option = AgentModelOptionSchema.parse({
      displayName,
      ...(description ? { description } : {}),
      model,
      provider: serviceId,
      providerDisplayName: serviceName,
    })
    options.set(optionKey(option), option)
  }

  return [...options.values()].sort(compareAgentModelOptions)
}

/** Load the authenticated Ledger catalog without filtering its model kinds. */
const loadLedgerModelCatalog = async (
  input: ListLedgerAgentModelsOptions,
): Promise<z.infer<typeof LedgerModelListSchema>> => {
  const apiKey = trimmed(input.config.apiKey)
  if (!apiKey) {
    throw new LedgerAgentModelCatalogError(
      LEDGER_AGENT_MODEL_CATALOG_ERROR_CODES.UNCONFIGURED,
      'Agent model selection requires a configured Ledger model API key.',
    )
  }

  const endpoint = ledgerModelsEndpoint({
    baseUrl: input.config.baseUrl,
    ledgerPublicUrl: input.ledgerPublicUrl,
  })
  const headers = new Headers(input.requestHeaders)
  headers.set('Authorization', `Bearer ${apiKey}`)

  const timeout = AbortSignal.timeout(LEDGER_MODELS_TIMEOUT_MS)
  let response: Response
  try {
    response = await (input.fetchImpl ?? fetch)(endpoint, {
      headers,
      method: 'GET',
      signal: input.signal ? AbortSignal.any([input.signal, timeout]) : timeout,
    })
  } catch {
    throw new LedgerAgentModelCatalogError(
      LEDGER_AGENT_MODEL_CATALOG_ERROR_CODES.REQUEST_FAILED,
      'Ledger model catalog could not be reached.',
    )
  }

  if (!response.ok) {
    throw new LedgerAgentModelCatalogError(
      LEDGER_AGENT_MODEL_CATALOG_ERROR_CODES.REQUEST_FAILED,
      `Ledger model catalog request failed with HTTP ${response.status}.`,
    )
  }

  const parsed = LedgerModelListSchema.safeParse(
    await response.json().catch(() => null),
  )
  if (!parsed.success) {
    throw new LedgerAgentModelCatalogError(
      LEDGER_AGENT_MODEL_CATALOG_ERROR_CODES.INVALID_RESPONSE,
      'Ledger model catalog returned an invalid response.',
    )
  }
  return parsed.data
}

type LedgerModelTokenLimitOptions = ListLedgerAgentModelsOptions & { model: string; provider: string }

const parseLedgerModelServicePrice = (
  entry: z.infer<typeof LedgerModelListSchema>['data'][number],
): LedgerModelServicePrice | null => {
  const provider = trimmed(entry.service?.id)
  const model = trimmed(entry.id)
  const pricing = LedgerModelPricingSchema.safeParse(entry.pricing)
  if (entry.kind !== 'service' || !provider || !model || !pricing.success) return null
  if (pricing.data.unit !== 'tokens' || pricing.data.currency.toUpperCase() !== 'USD') return null
  const inputPerMillion = pricing.data.input_price ?? null
  const outputPerMillion = pricing.data.output_price ?? null
  if (inputPerMillion === null && outputPerMillion === null) return null
  return {
    cachedInputPerMillion: pricing.data.cached_input_price ?? null,
    inputPerMillion,
    model,
    outputPerMillion,
    provider,
  }
}

const parseLedgerTokenLimit = (value: unknown): number | undefined =>
  typeof value === 'number'
  && Number.isInteger(value)
  && value > 0
  && value <= MAX_MODEL_TOKENS
    ? value
    : undefined

const findLedgerModelTokenLimit = async (
  input: LedgerModelTokenLimitOptions,
  field: 'max_input_tokens' | 'max_output_tokens',
): Promise<number | undefined> => {
  const catalog = await loadLedgerModelCatalog(input)
  const entry = catalog.data.find((candidate) => (
    candidate.kind === 'service'
    && candidate.id === input.model
    && candidate.service?.id === input.provider
  ))
  return parseLedgerTokenLimit(entry?.[field])
}

/**
 * Read Ledger's advertised completion ceiling for one direct service model.
 * A missing field remains unknown; callers must retain their configured cap.
 */
export const findLedgerModelOutputTokenCap = (
  input: LedgerModelTokenLimitOptions,
): Promise<number | undefined> => findLedgerModelTokenLimit(input, 'max_output_tokens')

/**
 * Read Ledger's advertised input limit for one direct service model. A missing
 * field remains unknown; callers must retain their own context window.
 */
export const findLedgerModelInputTokenLimit = (
  input: LedgerModelTokenLimitOptions,
): Promise<number | undefined> => findLedgerModelTokenLimit(input, 'max_input_tokens')

/**
 * One exact model's real completion capacity and published USD token price (when
 * hosted on Ledger), read in one `/v1/models` fetch so worker runs can seed
 * missing `provider_default` pricing profiles without an extra network round-trip.
 */
export const resolveModelOutputCapacityAndPrice = async (input: {
  apiKey?: string
  baseUrl?: string
  capabilityMaxOutputTokens?: number
  model: string
  provider: string
  requestHeaders?: Record<string, string>
}): Promise<{ maxOutputTokens: number | undefined; price: LedgerModelServicePrice | null }> => {
  if (!input.baseUrl || !isLedgerEndpoint(input.baseUrl)) {
    return { maxOutputTokens: input.capabilityMaxOutputTokens, price: null }
  }
  const catalog = await loadLedgerModelCatalog({
    config: { apiKey: input.apiKey, baseUrl: input.baseUrl },
    ledgerPublicUrl: new URL(input.baseUrl).origin,
    ...(input.requestHeaders ? { requestHeaders: input.requestHeaders } : {}),
  })
  const entry = catalog.data.find((candidate) => (
    candidate.kind === 'service'
    && candidate.id === input.model
    && candidate.service?.id === input.provider
  ))
  return {
    maxOutputTokens: parseLedgerTokenLimit(entry?.max_output_tokens),
    price: entry ? parseLedgerModelServicePrice(entry) : null,
  }
}

/**
 * One exact model's real completion capacity: Ledger's advertised ceiling for
 * a model it hosts, otherwise the provider connector's capability snapshot.
 * Never another model's limit, and never a context window. `undefined` means
 * nobody published one, so the provider applies its own.
 */
export const resolveModelOutputTokenCap = async (input: {
  apiKey?: string
  baseUrl?: string
  capabilityMaxOutputTokens?: number
  model: string
  provider: string
  requestHeaders?: Record<string, string>
}): Promise<number | undefined> => (await resolveModelOutputCapacityAndPrice(input)).maxOutputTokens

/**
 * The token prices Ledger publishes for the models this deployment's key may
 * call, keyed the way the token ledger records usage: the service id as
 * `provider` (the worker writes `providerConfig.providerKey`, the same id) and
 * the model id. Every direct service model is included — an embedding model's
 * usage is recorded too — but only a US dollar per-token price with at least
 * one rate: budgets are in US dollars, and a price nobody published must stay
 * unknown rather than become $0.
 */
export const listLedgerModelServicePrices = async (
  input: ListLedgerAgentModelsOptions,
): Promise<LedgerModelServicePrice[]> => {
  const catalog = await loadLedgerModelCatalog(input)
  const prices = new Map<string, LedgerModelServicePrice>()
  for (const entry of catalog.data) {
    const parsed = parseLedgerModelServicePrice(entry)
    if (!parsed) continue
    prices.set(optionKey(parsed), parsed)
  }
  return [...prices.values()]
}

/**
 * Load only models that can power the agentic loop: those whose service grants
 * the endpoint agent turns are sent to (`ledgerAgentEndpoint` — Responses for
 * OpenAI's services, the region-locked `openai-us` / `openai-eu` included;
 * Messages for Anthropic's, `anthropic-us` and `bedrock-eu` included;
 * chat/completions elsewhere). Ledger also lists models for
 * embeddings, images, and incompatible protocols; those are excluded.
 */
export const listLedgerAgentModels = async (
  input: ListLedgerAgentModelsOptions,
): Promise<AgentModelOption[]> => toAgentModelOptions(await loadLedgerModelCatalog(input))

export const assertLedgerAgentModelSelection = async (input: {
  config: LedgerAgentModelCatalogConfig
  ledgerPublicUrl?: string
  model: string | undefined
  provider: string | undefined
  requestHeaders?:
    | Record<string, string>
    | (() => Promise<Record<string, string>>)
}): Promise<void> => {
  const model = trimmed(input.model)
  const provider = trimmed(input.provider)
  if (!model && !provider) {
    return
  }
  if (!model || !provider) {
    throw new LedgerAgentModelCatalogError(
      LEDGER_AGENT_MODEL_CATALOG_ERROR_CODES.MODEL_NOT_AVAILABLE,
      'Select a model from the available Ledger models.',
    )
  }

  const requestHeaders =
    typeof input.requestHeaders === 'function'
      ? await input.requestHeaders()
      : input.requestHeaders
  const availableModels = await listLedgerAgentModels({
    config: input.config,
    ledgerPublicUrl: input.ledgerPublicUrl,
    requestHeaders,
  })
  if (!availableModels.some((option) => option.model === model && option.provider === provider)) {
    throw new LedgerAgentModelCatalogError(
      LEDGER_AGENT_MODEL_CATALOG_ERROR_CODES.MODEL_NOT_AVAILABLE,
      'Select a model from the available Ledger models.',
    )
  }
}

/** Fresh raw cards for the UOA advisory rater; never serialize these to the browser. */
export const listLedgerAgentModelPriceCards = async (
  input: ListLedgerAgentModelsOptions,
): Promise<{ provider: string; model: string; pricing: unknown }[]> => {
  const catalog = await loadLedgerModelCatalog(input)
  const eligible = new Set(toAgentModelOptions(catalog).map(optionKey))
  return catalog.data.flatMap((entry) => {
    const provider = trimmed(entry.service?.id)
    const model = trimmed(entry.id)
    return provider && model && eligible.has(optionKey({ provider, model }))
      ? [{ provider, model, pricing: entry.pricing ?? null }] : []
  })
}
