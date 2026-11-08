import { z } from 'zod'
import { BILLING_CONTEXT_MAX_LENGTH, BILLING_CUSTOMER_LOCALES } from '@unlikeotherai/billing-statement-protocol'

export const EmptyBodySchema = z.object({}).strict()
export const BillingActionBodySchema = z.object({
  billing_context: z.string().min(1).max(BILLING_CONTEXT_MAX_LENGTH).optional(),
}).strict()
export const FixedSeatCheckoutBodySchema = BillingActionBodySchema.extend({
  fixed_seat_quantity: z.number().int().min(1).max(1_000_000).optional(),
}).strict()
export const StatementQuerySchema = z
  .object({
    locale: z.enum(BILLING_CUSTOMER_LOCALES).default('en-US'),
    month: z
      .string()
      .regex(/^\d{4}-(?:0[1-9]|1[0-2])$/)
      .optional(),
  })
  .strict()
export const CreditPurchaseStatusQuerySchema = z.object({
  locale: z.enum(BILLING_CUSTOMER_LOCALES).default('en-US'),
  purchase_id: z.string().min(1).max(256),
}).strict()
export const AddonsQuerySchema = z.object({
  locale: z.enum(BILLING_CUSTOMER_LOCALES).default('en-US'),
  billing_organisation_id: z.string().min(1).max(256),
  billing_mode: z.enum(['live', 'sandbox']),
  billing_epoch: z.string().datetime(),
  billing_revision: z.string().regex(/^(0|[1-9]\d*)$/).transform(Number).pipe(z.number().int().safe().min(0)),
}).strict()
export const OfferParamsSchema = z.object({ offerId: z.string().min(1).max(256) }).strict()
export const OptionParamsSchema = z.object({ optionId: z.string().min(1).max(256) }).strict()
export const SubscriptionParamsSchema = z
  .object({ subscriptionId: z.string().min(1).max(256) })
  .strict()
export const AddonCancellationConfirmSchema = z.object({
  preview_token: z.string().min(32).max(256),
  idempotency_key: z.string().min(16).max(200),
  choice: z.literal('cancel_addon'),
}).strict()

