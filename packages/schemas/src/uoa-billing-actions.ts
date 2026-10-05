import { z } from 'zod'

const MinorAmountSchema = z.string().regex(/^\d+$/)

const CheckoutTariffSchema = z
  .object({
    collection_mode: z.enum(['stripe', 'manual', 'none']),
    monthly_subscription: z
      .object({
        amount_minor: MinorAmountSchema,
        currency: z.string().regex(/^[A-Z]{3}$/),
        charge_basis: z.enum(['flat', 'per_seat']),
        seat_policy: z.enum(['automatic', 'fixed']).nullable(),
        seat_timing: z.enum(['full_month', 'prorated']).nullable(),
        amount_role: z.enum(['monthly_total', 'per_seat_unit']),
      })
      .strict(),
    usage_billing_enabled: z.boolean(),
    usage_payment_mode: z.enum(['prepaid', 'pay_as_you_go']),
    payment_collection_enabled: z.boolean(),
    raw_usage_preserved: z.literal(true),
  })
  .strict()

export const UoaBillingCheckoutResponseSchema = z
  .object({
    checkout_session_id: z.string().min(1),
    checkout_url: z.string().url(),
    expires_at: z.string().datetime(),
    tariff: CheckoutTariffSchema,
  })
  .strict()

export const UoaBillingPortalResponseSchema = z
  .object({
    portal_url: z.string().url(),
  })
  .strict()
