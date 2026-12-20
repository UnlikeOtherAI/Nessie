import type { PrismaClient } from '@prisma/client'
import type { z } from 'zod'
import type { AuthorizedActionContext, FinanceNativeMutationResult } from '@nessie/schemas'
import type { FinanceNativeInvoiceCommitSchema, FinanceNativeCreditCommitSchema,
  FinanceNativeAllocationCreateSchema,
  FinanceNativeAllocationReverseSchema, FinanceNativeRefundRecordSchema,
  FinanceNativeAssociationRemapSchema } from '@nessie/schemas/finance-native-transport'
import type { FinanceNativeSettlementCommitSchema } from '@nessie/schemas/finance-native-settlement'
import { createFinanceNativeSettlementReadService } from '../finance-native-settlement/read.js'
import { configureFinanceNativeIssuer, createFinanceNativeSeries, readFinanceNativeIssuer,
  readFinanceNativeSeries, listFinanceNativeSeries, recoverFinanceNativeOperation, reconcileFinanceNativeSetup } from '../finance-native-core/index.js'
import { createFinanceNativeReadService } from '../finance-native-read/index.js'
import type { FinanceEntityRef } from '../finance-entities/scope.js'
import { readFinanceNativeTransportContext } from './context.js'

type Command<S extends z.ZodTypeAny> = (db: PrismaClient, actor: AuthorizedActionContext,
  input: z.output<S>) => Promise<FinanceNativeMutationResult>
/** Bind the actual reviewed services after integration. Absence refuses; there is no substitute writer. */
export type FinanceNativeTransportCommands = {
  issueFinanceNativeInvoice: Command<typeof FinanceNativeInvoiceCommitSchema>
  issueFinanceNativeCredit: Command<typeof FinanceNativeCreditCommitSchema>
  recordFinanceNativeSettlement: Command<typeof FinanceNativeSettlementCommitSchema>
  allocateFinanceNativeSource: Command<typeof FinanceNativeAllocationCreateSchema>
  reverseFinanceNativeAllocation: Command<typeof FinanceNativeAllocationReverseSchema>
  recordFinanceNativeRefund: Command<typeof FinanceNativeRefundRecordSchema>
  remapFinanceNativeAssociation: Command<typeof FinanceNativeAssociationRemapSchema>
}
export type FinanceNativeTransportSettlementReaders = ReturnType<typeof createFinanceNativeSettlementReadService>
export const createFinanceNativeTransportServices = (db: PrismaClient) => ({
  readContext: (actor: AuthorizedActionContext, entityRef?: FinanceEntityRef) =>
    readFinanceNativeTransportContext(db, actor, entityRef),
  configureFinanceNativeIssuer, createFinanceNativeSeries, readFinanceNativeIssuer,
  readFinanceNativeSeries, listFinanceNativeSeries, recoverFinanceNativeOperation, reconcileFinanceNativeSetup,
  readers: createFinanceNativeReadService(db), settlements: createFinanceNativeSettlementReadService(db),
})
export type FinanceNativeTransportServices = ReturnType<typeof createFinanceNativeTransportServices>
