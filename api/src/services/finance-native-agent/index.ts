import type { PrismaClient } from '@prisma/client'
import { FinanceNativeReceiptSchema, type AuthorizedActionContext, type FinanceNativeReceipt } from '@nessie/schemas'
import { FinanceNativeAgentReadSchema, FinanceNativeAgentRecoverSchema,
  type FinanceNativeAgentRead, type FinanceNativeAgentRecover } from '@nessie/schemas/finance-native-agent'
import { financeNativeOperationRequirement } from '@nessie/schemas/finance-native-source'
import { createFinanceNativeSourceDelivery, financeNativeSourceBinding, retireFinanceNativeSourceDelivery,
  loadFinanceNativeSourceEvidence,
  type FinanceNativeSourceDelivery } from '@nessie/runtime/finance-native-source'
import type { FinanceNativeAgentAdapter, FinanceNativeAgentPreparedRead,
  FinanceNativeAgentResult } from '@nessie/runtime/finance-native-agent'
import { prepareFinanceNativeAccess, prepareFinanceNativeSourceRead, type PreparedFinanceNativeAccess } from '../finance-native-access.js'
import { readFinanceNativeIssuer, recoverFinanceNativeOperation } from '../finance-native-core/index.js'
import { financeNativeAttribution } from '../finance-native-core/transaction.js'
import { financeNativeHash } from '../finance-native-core/commitment.js'
import { createFinanceNativeReadService } from '../finance-native-read/index.js'

const preparedRead = (db: PrismaClient, access: PreparedFinanceNativeAccess,
  delivery: FinanceNativeSourceDelivery, work: () => Promise<FinanceNativeAgentResult>,
): FinanceNativeAgentPreparedRead => {
  const recheck = () => access.recheckDelivery(db, delivery)
  return Object.freeze({ delivery, recheck, read: async () => {
    await recheck()
    try { const result = await work(); await recheck(); return result }
    catch (error) { await recheck(); throw error }
  } })
}
/** API services stay canonical. The worker consumes delivery in its real sink before calling read. */
export const createFinanceNativeAgentAdapter = (db: PrismaClient): FinanceNativeAgentAdapter => {
  const reader = createFinanceNativeReadService(db)
  return Object.freeze({
    prepareRead: async (actor: AuthorizedActionContext, input: FinanceNativeAgentRead, runtime: { runId: string }) => {
      const query = FinanceNativeAgentReadSchema.parse(input)
      const resource = query.kind === 'document'
        ? query.documentKind === 'invoice' ? 'finance_invoice' : 'finance_credit' : 'finance_issuer'
      const selection = query.kind === 'document'
        ? { kind: query.kind, ledgerId: query.ledgerId, documentId: query.documentId }
        : { kind: query.kind, ledgerId: query.ledgerId, issuerId: query.issuerId, version: query.version }
      const p = await prepareFinanceNativeSourceRead(db, actor, resource, selection, runtime)
      return preparedRead(db, p.access, p.delivery, async () => {
        const current = { ...runtime, sourceDelivery: p.delivery }
        if (query.kind === 'issuer_configuration') {
          const issuer = await readFinanceNativeIssuer(db, actor,
            { ledgerId: query.ledgerId, version: query.version }, current)
          if (!issuer || issuer.configuration.reference.issuerId !== query.issuerId)
            throw new Error('FINANCE_NATIVE_SOURCE_CHANGED')
          return { kind: query.kind, issuer, labels: 'historical_issuer_configuration' }
        }
        const result = await reader.getDocument(actor, { snapshot: { ledgerId: query.ledgerId },
          kind: query.documentKind, documentId: query.documentId }, current)
        // The document source covers immutable commercial evidence only. Current association, balances,
        // coverage, CRM names and file bytes require separately admitted variants and are withheld.
        const { association: omittedAssociation, ...commercial } = result.document.value
        void omittedAssociation
        return { kind: query.kind, document: commercial, labels: 'historical_commercial_evidence',
          customerAvailability: 'not_asserted' }
      })
    },
    prepareRecovery: async (actor: AuthorizedActionContext, input: FinanceNativeAgentRecover,
      runtime: { runId: string }) => {
      const query = FinanceNativeAgentRecoverSchema.parse(input)
      const requirement = { resourceType: financeNativeOperationRequirement(query.action).resourceType,
        action: 'view' as const }
      const access = await prepareFinanceNativeAccess(db, actor, requirement, runtime)
      const delivery = await createFinanceNativeSourceDelivery(db, {
        binding: financeNativeSourceBinding(actor, runtime.runId), requirement,
        selection: { kind: 'operation_receipt', ...query, access: 'view' }, consumeAuthority: tx => access.consume(tx),
      })
      return preparedRead(db, access, delivery, () => recoverFinanceNativeOperation(db, actor, query,
        { ...runtime, sourceDelivery: delivery }))
    },
  })
}

/** Postcommit seam only. The kernel must hand off the exact original access and committed receipt.
 * It grants neither a precommit output placeholder nor a second view prerequisite.
 */
export const prepareFinanceNativeCommittedSource = async (db: PrismaClient, actor: AuthorizedActionContext,
  receipt: FinanceNativeReceipt, access: PreparedFinanceNativeAccess, runtime: { runId: string },
): Promise<FinanceNativeSourceDelivery> => {
  receipt = FinanceNativeReceiptSchema.parse(receipt)
  const requirement = financeNativeOperationRequirement(receipt.action)
  if (financeNativeHash(access.requirement) !== financeNativeHash(requirement)
    || financeNativeHash(financeNativeAttribution(actor)) !== financeNativeHash(receipt.actor))
    throw new Error('FINANCE_NATIVE_SOURCE_MISMATCH')
  const selection = { kind: 'operation_receipt' as const, ledgerId: receipt.ledgerId,
    key: receipt.key, action: receipt.action, access: 'original_action' as const }
  // Compare every immutable receipt field before issuing a process-local source capability.
  await access.consume(db)
  const evidence = await loadFinanceNativeSourceEvidence(db, access, selection)
  if (evidence.kind !== 'operation_receipt' || financeNativeHash(evidence.receipt) !== financeNativeHash(receipt))
    throw new Error('FINANCE_NATIVE_SOURCE_MISMATCH')
  const delivery = await createFinanceNativeSourceDelivery(db, {
    binding: financeNativeSourceBinding(actor, runtime.runId),
    requirement, selection, consumeAuthority: tx => access.consume(tx) })
  try { await access.consume(db); return delivery }
  catch (error) { retireFinanceNativeSourceDelivery(delivery); throw error }
}

/** A card stores references only. A later person uses their own current view grant, never the original closure. */
export const reopenFinanceNativeRetainedOperation = (db: PrismaClient, current: AuthorizedActionContext,
  input: unknown) =>
  recoverFinanceNativeOperation(db, current, FinanceNativeAgentRecoverSchema.parse(input))
