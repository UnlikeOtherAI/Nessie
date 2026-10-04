import { z } from 'zod'

/** Nessie reports only whether a source-authorised alert reached a live member. */
export const UoaBillingFundingRequestResultSchema = z.object({ delivered: z.boolean() }).strict()
export type UoaBillingFundingRequestResult = z.infer<typeof UoaBillingFundingRequestResultSchema>
