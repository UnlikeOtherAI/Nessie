import { z } from 'zod'
import { FinanceClientRefSchema } from './finance-clients.js'
import { FinanceNativeIdSchema, FinanceNativeSequenceSchema } from './finance-native-ledger.js'
import { FinanceScheduleInstantSchema } from './finance-schedule.js'

const Sequence = z.union([z.literal('0'), FinanceNativeSequenceSchema])
export const FinanceNativeReadSnapshotSchema = z.object({ ledgerId: FinanceNativeIdSchema,
  throughSequence: Sequence.optional(), knownThrough: FinanceScheduleInstantSchema.optional(),
  effectiveThrough: FinanceScheduleInstantSchema.optional() }).strict()
export const FinanceNativeReadPointSchema = FinanceNativeReadSnapshotSchema.required().extend({
  organizationId: FinanceNativeIdSchema, teamId: FinanceNativeIdSchema,
}).strict()
export const FinanceNativeReadFilterSchema = z.object({
  basis: z.enum(['reviewed_association', 'economic_debtor']), client: FinanceClientRefSchema,
}).strict()
