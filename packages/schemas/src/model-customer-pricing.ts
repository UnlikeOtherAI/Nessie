import { z } from 'zod'

const identifier = z.string().trim().min(1).max(256)
const creditRate = z.string().regex(/^(0|[1-9]\d*)(\.\d{1,6})?$/).nullable()

/** Customer-safe UOA model-price read model. No provider costs or private tariff terms. */
export const ModelCustomerPriceSchema = z.object({
  provider: identifier, model: identifier,
  status: z.enum(['available', 'unavailable']),
  reason: z.enum(['missing', 'invalid', 'currency', 'non_token', 'dynamic']).nullable(),
  input: creditRate, output: creditRate, cached_input: creditRate,
  updated_at: z.string().datetime().nullable(),
  dimensions: z.array(z.object({
    label: z.string().max(300), direction: z.enum(['input', 'output', 'unit']),
    unit: z.string().max(60), credits: creditRate, time_band: z.enum(['peak', 'offpeak']).nullable(),
    endpoint: z.string().nullable(), service_tier: z.string().nullable(), region: z.string().nullable(),
    context_min: z.number().nullable(), context_max: z.number().nullable(),
    requires_provider_receipt: z.boolean(), evidence_expires_at: z.string().datetime().nullable(),
  }).strict()).max(100),
}).strict()
export type ModelCustomerPrice = z.infer<typeof ModelCustomerPriceSchema>

export const ModelCustomerPricesRequestSchema = z.object({
  models: z.array(z.object({ provider: identifier, model: identifier }).strict()).min(1).max(100),
}).strict()

export const ModelCustomerPricesSchema = z.object({
  expiresAt: z.string().datetime(),
  paymentCollectionEnabled: z.boolean(),
  models: z.array(ModelCustomerPriceSchema).max(100),
}).strict()
