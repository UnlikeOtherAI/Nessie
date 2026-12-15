import { z } from 'zod'

/** UOA's current admission projection. No balance, card or invoice information belongs here. */
export const BillingAccessSchema = z.object({
  schema_version: z.literal(1),
  generated_at: z.string().datetime(),
  subject: z.object({ product: z.literal('nessie'), organisation_id: z.string().min(1),
    team_id: z.string().min(1).nullable(), user_id: z.string().min(1) }).strict(),
  can_manage_billing: z.boolean(),
  access: z.object({ allowed: z.boolean(),
    status: z.enum(['paid', 'agreement', 'transition', 'renewal_grace', 'payment_required']),
    deadline: z.string().datetime().nullable() }).strict(),
  consumables: z.object({ available: z.boolean() }).strict(),
  manager_reason: z.enum(['setup_required', 'transition_ended', 'payment_required', 'payment_action_required', 'card_expired'])
    .nullable().optional(),
}).strict().superRefine((value, context) => {
  if ((!value.can_manage_billing && value.manager_reason !== undefined)
    || value.access.allowed === (value.access.status === 'payment_required')
    || (!value.access.allowed && value.consumables.available)
    || (['transition', 'renewal_grace'].includes(value.access.status) && !value.access.deadline)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Inconsistent billing admission' })
  }
})
export type BillingAccess = z.infer<typeof BillingAccessSchema>
