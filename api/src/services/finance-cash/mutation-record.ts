import type { Prisma } from '@prisma/client'
import { FinanceCashRecoveryReferenceSchema, type FinanceCashRecoveryReference } from '@nessie/schemas/finance-cash-recovery'

type Target = FinanceCashRecoveryReference['target']
type Mutation = Pick<Prisma.FinanceCashMutationUncheckedCreateInput, 'bookId' | 'key' | 'actorId' | 'inputHash' | 'resultId'>

// Each compound effect has a record that already links its other effects in Finance.
const targets: Readonly<Partial<Record<string, Exclude<Target['kind'], 'bill' | 'report'>>>> = {
  account: 'account', renameAccount: 'account', archiveAccount: 'account', reactivateAccount: 'account',
  entry: 'entry', transfer: 'entry', reverseEntry: 'entry', postScheduled: 'entry',
  supplier: 'supplier', receipt: 'receipt', editReceipt: 'receipt', setReceiptLines: 'receipt',
  postReceipt: 'receipt', voidReceipt: 'receipt', matchReceipt: 'receipt', detachReceipt: 'receipt',
  categoriseReceipt: 'receipt',
  schedule: 'schedule', editSchedule: 'schedule', stopSchedule: 'schedule', skipSchedule: 'schedule',
  pauseSchedule: 'schedule', resumeSchedule: 'schedule',
  createTemplate: 'template', editTemplate: 'template', archiveTemplate: 'template',
  statementImport: 'statement', statementClose: 'statement', statementReopen: 'statement', statementCorrect: 'statement',
  match: 'bankLine', matchGroup: 'bankLine', import: 'account', preferences: 'settings',
}

export const cashMutationTarget = (action: string, id: string): Target | undefined => {
  const kind = Object.hasOwn(targets, action) ? targets[action] : undefined
  return kind ? { kind, id } : undefined
}

/** Attach the reference in the effect transaction. Existing idempotency records are never updated. */
export const recordCashMutation = (tx: Prisma.TransactionClient, mutation: Mutation, action: string, target?: Target) =>
  tx.financeCashMutation.create({ data: { ...mutation,
    ...(target && { recoveryRef: FinanceCashRecoveryReferenceSchema.parse({ action, target }) }),
  } })
