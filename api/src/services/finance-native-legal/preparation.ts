import type { Prisma } from '@prisma/client'
import { FinanceNativeInvoicePrepareSchema, FinanceNativeCreditPrepareSchema,
  type FinanceNativeLegalTarget } from '@nessie/schemas/finance-native-legal'
import { financeNativeHash, financeNativeInputCommitment, type FinanceNativeTransaction } from '../finance-native-core/index.js'
import { assertLegalTarget } from './storage.js'
import { refuseLegal as refuse } from './errors.js'

export type FinanceNativePreparedCommand = ReturnType<typeof FinanceNativeInvoicePrepareSchema.parse>
  | ReturnType<typeof FinanceNativeCreditPrepareSchema.parse>
/** Called by the invoice/credit preparation writer in the SAME numbered-document transaction.
 * Full original command is durable before rendering, recording an attempt or returning its receipt.
 */
export async function persistFinanceNativeLegalPreparation(context: FinanceNativeTransaction, documentId: string) {
  const kind = context.action === 'invoice.prepare' ? 'invoice' : context.action === 'credit.prepare' ? 'credit' : null
  if (!kind) return refuse('unsupported')
  const command = kind === 'invoice' ? FinanceNativeInvoicePrepareSchema.parse(context.command)
    : FinanceNativeCreditPrepareSchema.parse(context.command)
  if (command.ledgerId !== context.ledgerId
    || financeNativeInputCommitment(context.action, command) !== context.inputHash)
    return refuse('evidence_mismatch')
  await context.tx.financeNativeDocumentPreparation.create({ data: { documentId, ledgerId: context.ledgerId,
    operationId: context.operationId, command: command as Prisma.InputJsonValue, inputHash: context.inputHash } })
}
export async function requireFinanceNativePreparedDocument(context: FinanceNativeTransaction,
  target: Extract<FinanceNativeLegalTarget, { kind: 'document' }>) {
  const document = await assertLegalTarget(context, target)
  if (!document) return refuse('not_found')
  const preparation = await context.tx.financeNativeDocumentPreparation.findFirst({ where: {
    ledgerId: context.ledgerId, documentId: target.documentId }, include: { operation: true } })
  if (!preparation || preparation.operationId !== document.row.operationId
    || preparation.operation.action !== target.documentKind + '.prepare') return refuse('not_found')
  const command = target.documentKind === 'invoice' ? FinanceNativeInvoicePrepareSchema.parse(preparation.command)
    : FinanceNativeCreditPrepareSchema.parse(preparation.command)
  if (command.ledgerId !== context.ledgerId
    || preparation.inputHash !== preparation.operation.inputHash
    || financeNativeInputCommitment(preparation.operation.action as 'invoice.prepare' | 'credit.prepare', command)
      !== preparation.inputHash || financeNativeHash(command) !== financeNativeHash(preparation.command))
    return refuse('evidence_mismatch')
  return { ...document, preparation, preparedCommand: command }
}
