import { z } from 'zod'
import { FinanceNativeTransportCoverageSchema } from '@nessie/schemas/finance-native-transport'
import { FinanceNativeDisputePrefixSchema } from '@nessie/schemas/finance-native-disputes'
import { FinanceScheduleOutputSchema } from '@nessie/schemas/finance-schedule'

export { FinanceNativeTransportPointSchema as NativeSummaryPointSchema,
  FinanceNativeTransportDocumentsSchema as NativeSummaryInventorySchema,
  FinanceNativeTransportBalanceSchema as NativeSummaryBalanceReadSchema } from '@nessie/schemas/finance-native-transport'
/** The schedule and dispute evidence must come from the same admitted snapshot. */
export const NativeSummaryScheduleReadSchema = z.object({ output: FinanceScheduleOutputSchema,
  disputePrefix: FinanceNativeDisputePrefixSchema.nullable(),
  coverage: FinanceNativeTransportCoverageSchema.extend({ disputes: z.enum(['complete', 'unavailable']) }) }).strict()
