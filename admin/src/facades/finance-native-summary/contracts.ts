import { z } from 'zod'
import { FinanceNativeTransportCoverageSchema } from '@nessie/schemas/finance-native-transport'
import { FinanceNativeDisputePrefixSchema } from '@nessie/schemas/finance-native-disputes'
import { FinanceScheduleOutputSchema } from '@nessie/schemas/finance-schedule'

export { FinanceNativeTransportPointSchema as NativeSummaryPointSchema,
  FinanceNativeTransportDocumentsSchema as NativeSummaryInventorySchema,
  FinanceNativeTransportBalanceSchema as NativeSummaryBalanceReadSchema } from '@nessie/schemas/finance-native-transport'
/** A parent-bound schedule port must carry actual admitted same-prefix output; there is no schedule HTTP route yet. */
export const NativeSummaryScheduleReadSchema = z.object({ output: FinanceScheduleOutputSchema,
  disputePrefix: FinanceNativeDisputePrefixSchema.nullable(),
  coverage: FinanceNativeTransportCoverageSchema.extend({ disputes: z.enum(['complete', 'unavailable']) }) }).passthrough()
