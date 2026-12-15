import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceNativeRecoveredOperationSchema, FinanceNativeRecoveryQuerySchema } from '@nessie/schemas/finance-native-operations'
import { FinanceNativeAccessError, prepareFinanceNativeAccess, requireFinanceNativeReadSelection, type FinanceNativeRuntime } from '../finance-native-access.js'
import { FinanceNativeCoreError, refuseFinanceNativeCore as refuse } from './errors.js'
import { financeNativeReceipt, financeNativeRequirement, lockFinanceNativeLedger } from './transaction.js'

/** A successor reads with their own current view authority. This never resubmits an original command. */
export const recoverFinanceNativeOperation = async (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime) => {
  const query = FinanceNativeRecoveryQuerySchema.parse(input)
  requireFinanceNativeReadSelection(actor, runtime, { kind: 'operation_receipt', ...query, access: 'view' })
  const access = await prepareFinanceNativeAccess(db, actor,
    { resourceType: financeNativeRequirement(query.action).resourceType, action: 'view' }, runtime)
  await access.recheckDelivery(db)
  let result
  try {
    result = await db.$transaction(async tx => {
      await lockFinanceNativeLedger(tx, query.ledgerId)
      await access.consume(tx)
      if (!await tx.financeNativeLedger.findFirst({ where: { id: query.ledgerId,
        organizationId: access.organizationId, teamId: access.teamId }, select: { id: true } }))
        return refuse('scope_not_found')
      const operation = await tx.financeNativeOperation.findFirst({
        where: { ledgerId: query.ledgerId, key: query.key, action: query.action }, include: { event: true },
      })
      const recovered = FinanceNativeRecoveredOperationSchema.parse({
        receipt: operation ? financeNativeReceipt(operation) : null, customerAvailability: 'not_asserted',
      })
      await access.consume(tx)
      return recovered
    }, { isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 15000 })
  } catch (error) {
    await access.recheckDelivery(db)
    if (error instanceof FinanceNativeCoreError || error instanceof FinanceNativeAccessError) throw error
    throw new FinanceNativeCoreError('transaction_failed', error)
  }
  await access.recheckDelivery(db)
  return result
}
