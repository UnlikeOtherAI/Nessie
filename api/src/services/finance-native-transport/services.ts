import type { PrismaClient } from '@prisma/client'
import type { z } from 'zod'
import type { AuthorizedActionContext, FinanceNativeMutationResult } from '@nessie/schemas'
import type { FinanceNativeInvoiceCommitSchema, FinanceNativeCreditCommitSchema,
  FinanceNativeSettlementRecordSchema, FinanceNativeAllocationCreateSchema,
  FinanceNativeAllocationReverseSchema, FinanceNativeRefundRecordSchema,
  FinanceNativeAssociationRemapSchema, FinanceNativeTransportInventoryQuery,
  FinanceNativeTransportSnapshot, FinanceNativeTransportSettlements,
  FinanceNativeTransportSettlement } from '@nessie/schemas/finance-native-transport'
import { configureFinanceNativeIssuer, createFinanceNativeSeries, readFinanceNativeIssuer,
  readFinanceNativeSeries, recoverFinanceNativeOperation, reconcileFinanceNativeSetup } from '../finance-native-core/index.js'
import { createFinanceNativeReadService } from '../finance-native-read/index.js'
import { readFinanceNativeTransportContext } from './context.js'

type Command<S extends z.ZodTypeAny> = (db: PrismaClient, actor: AuthorizedActionContext,
  input: z.output<S>) => Promise<FinanceNativeMutationResult>
/** Bind the actual reviewed services after integration. Absence refuses; there is no substitute writer. */
export type FinanceNativeTransportCommands = {
  issueFinanceNativeInvoice: Command<typeof FinanceNativeInvoiceCommitSchema>
  issueFinanceNativeCredit: Command<typeof FinanceNativeCreditCommitSchema>
  recordFinanceNativeSettlement: Command<typeof FinanceNativeSettlementRecordSchema>
  allocateFinanceNativeSource: Command<typeof FinanceNativeAllocationCreateSchema>
  reverseFinanceNativeAllocation: Command<typeof FinanceNativeAllocationReverseSchema>
  recordFinanceNativeRefund: Command<typeof FinanceNativeRefundRecordSchema>
  remapFinanceNativeAssociation: Command<typeof FinanceNativeAssociationRemapSchema>
}
export type FinanceNativeTransportSettlementReaders = {
  listSettlements(actor: AuthorizedActionContext,
    input: FinanceNativeTransportInventoryQuery): Promise<FinanceNativeTransportSettlements>
  getSettlement(actor: AuthorizedActionContext, input: { snapshot: FinanceNativeTransportSnapshot;
    settlementId: string }): Promise<FinanceNativeTransportSettlement>
}
export const createFinanceNativeTransportServices = (db: PrismaClient) => ({
  readContext: (actor: AuthorizedActionContext) => readFinanceNativeTransportContext(db, actor),
  configureFinanceNativeIssuer, createFinanceNativeSeries, readFinanceNativeIssuer,
  readFinanceNativeSeries, recoverFinanceNativeOperation, reconcileFinanceNativeSetup,
  readers: createFinanceNativeReadService(db),
})
export type FinanceNativeTransportServices = ReturnType<typeof createFinanceNativeTransportServices>
