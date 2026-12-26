import { Prisma, type PrismaClient } from '@prisma/client'
import { APPROVAL_ACTIONS, type AuthorizedActionContext } from '@nessie/schemas'
import { FinancePayableCommandSchema, FinancePayableEffectReceiptSchema, FinancePayableProposalReviewSchema,
  FinancePayableProposalSchema,
  type FinancePayableCommand } from '@nessie/schemas/finance-payables'
import { createFinanceProposalService } from '../finance-proposals.js'
import { normalizeFinanceMoney } from '../finance-money/index.js'
import { lockFinancePayableBook, readFinancePayableProposalReview, saveFinancePayable } from './service.js'

const approvals = {
  bill: APPROVAL_ACTIONS.financePayableBill,
  credit: APPROVAL_ACTIONS.financePayableCredit,
  payment: APPROVAL_ACTIONS.financePayablePayment,
  reversal: APPROVAL_ACTIONS.financePayableReversal,
  reverseCredit: APPROVAL_ACTIONS.financePayableReverseCredit,
  voidBill: APPROVAL_ACTIONS.financePayableVoidBill,
} as const

const normalize = (command: FinancePayableCommand): FinancePayableCommand => {
  if (command.action === 'bill') return { ...command, supplierId: command.supplierId.toLowerCase(),
    ...(command.sourceReceiptId && { sourceReceiptId: command.sourceReceiptId.toLowerCase() }),
    money: normalizeFinanceMoney(command.money) }
  const billId = command.billId.toLowerCase()
  switch (command.action) {
    case 'payment': return { ...command, billId, accountId: command.accountId.toLowerCase(),
      ...(command.existingEntryId && { existingEntryId: command.existingEntryId.toLowerCase() }),
      amount: new Prisma.Decimal(command.amount).toFixed() }
    case 'credit': return { ...command, billId, amount: new Prisma.Decimal(command.amount).toFixed() }
    case 'reversal': case 'reverseCredit': return { ...command, billId, adjustmentId: command.adjustmentId.toLowerCase() }
    case 'voidBill': return { ...command, billId }
  }
}

const proposalFor = (action: FinancePayableCommand['action']) => createFinanceProposalService({
  action: approvals[action],
  reason: 'A connected program asked you to change a supplier bill in Finance.',
  command: FinancePayableCommandSchema.refine(command => command.action === action),
  review: FinancePayableProposalReviewSchema,
  receipt: FinancePayableEffectReceiptSchema,
  view: { resourceType: 'finance_cash', action: 'view' },
  normalize,
  readReview: readFinancePayableProposalReview,
  lockReview: lockFinancePayableBook,
  // Named, not passed whole: the approval's confirmation follows these and is no business to save under.
  apply: (db, person, key, command, approval) => saveFinancePayable(db, person, key, command, approval),
})

export const financePayableProposalServices = {
  bill: proposalFor('bill'),
  credit: proposalFor('credit'),
  payment: proposalFor('payment'),
  reversal: proposalFor('reversal'),
  reverseCredit: proposalFor('reverseCredit'),
  voidBill: proposalFor('voidBill'),
}

export const openFinancePayableProposal = (db: PrismaClient, actor: AuthorizedActionContext, key: string,
  command: FinancePayableCommand) => financePayableProposalServices[command.action].open(db, actor, key, command)

export async function listFinancePayableProposals(db: PrismaClient, actor: AuthorizedActionContext,
  { supplierId, billId }: { supplierId: string; billId?: string }) {
  const { bill, ...adjustments } = financePayableProposalServices
  const services = billId ? Object.values(adjustments) : [bill]
  const filter = billId ? { path: ['intent', 'command', 'billId'], equals: billId.toLowerCase() }
    : { path: ['intent', 'command', 'supplierId'], equals: supplierId.toLowerCase() }
  const pages = await Promise.all(services.map(service => service.list(db, actor, filter)))
  return FinancePayableProposalSchema.array().parse(pages.flat()
    .filter(item => item.review.supplier.id === supplierId.toLowerCase())
    .sort((left, right) => left.expiresAt.localeCompare(right.expiresAt) || left.id.localeCompare(right.id))
    .slice(0, 25))
}
