import { ModelCustomerPriceSchema, ModelCustomerPricesRequestSchema, type ModelCustomerPrice } from '@nessie/schemas'
import { listLedgerAgentModelPriceCards } from '@nessie/team-admin'
import { z } from 'zod'
import type { DeploymentModelCatalogSource } from './inference-model-catalog.js'
import { createUoaBillingSubjectBody, invalidUoaBillingResponse, type UoaBillingClient } from './uoa-billing-client.js'

const UoaModelPricesSchema = z.object({
  product: z.literal('nessie'), organisation_id: z.string(), team_id: z.string(), user_id: z.string(),
  currency: z.literal('credits'), basis: z.literal('per_million_tokens'), advisory: z.literal(true),
  payment_collection_enabled: z.boolean(),
  issued_at: z.string().datetime(), expires_at: z.string().datetime(),
  models: z.array(ModelCustomerPriceSchema).max(100),
}).strict()

type Pair = Pick<ModelCustomerPrice, 'provider' | 'model'>
const pairKey = (pair: Pair) => JSON.stringify([pair.provider, pair.model])

/** Only backend-loaded Ledger cards reach UOA. The browser can supply identifiers alone. */
export const quoteModelCustomerPrices = async (input: {
  client: UoaBillingClient
  models: Pair[]
  cards: { provider: string; model: string; pricing: unknown }[]
  now?: number
}) => {
  const requested = ModelCustomerPricesRequestSchema.parse({ models: input.models }).models
  const byPair = new Map(input.cards.map((card) => [pairKey(card), card]))
  const cards = requested.map((pair) => byPair.get(pairKey(pair)))
  if (cards.some((card) => !card) || new Set(requested.map(pairKey)).size !== requested.length) {
    return invalidUoaBillingResponse('an unavailable model price selection')
  }
  const subject = createUoaBillingSubjectBody(input.client.subject)
  const value = await input.client.post('/billing/v1/model-prices', { ...subject, models: cards })
  const parsed = UoaModelPricesSchema.safeParse(value)
  if (!parsed.success) return invalidUoaBillingResponse('invalid model prices')
  const result = parsed.data
  const now = input.now ?? Date.now()
  const issued = Date.parse(result.issued_at)
  const expires = Date.parse(result.expires_at)
  if (result.organisation_id !== subject.organisation_id || result.team_id !== subject.team_id
    || result.user_id !== subject.user_id || expires <= now || issued > now + 5_000
    || expires <= issued || expires - issued > 300_000 || result.models.length !== requested.length
    || result.models.some((price, index) => pairKey(price) !== pairKey(requested[index]!))) {
    return invalidUoaBillingResponse('mismatched or expired model prices')
  }
  return { expiresAt: result.expires_at,
    paymentCollectionEnabled: result.payment_collection_enabled, models: result.models }
}

export const readModelCustomerPrices = async (
  source: DeploymentModelCatalogSource,
  client: UoaBillingClient,
  models: Pair[],
) => quoteModelCustomerPrices({ client, models, cards: await listLedgerAgentModelPriceCards(source) })
