import { GeneralLedgerCommandSchema, GeneralLedgerProposalActions, GeneralLedgerProposalReviewSchema,
  GeneralLedgerReceiptSchema } from '@nessie/schemas/finance-general-ledger'
import { createFinanceProposalService } from '../finance-proposals.js'
import { FinanceCashError } from '../finance-cash/values.js'
import { protectFinanceNativeAction } from '../finance-native-access.js'
import { GeneralLedgerError } from './errors.js'
import { readGeneralLedgerProposalReview } from './proposal-review.js'
import { lockGeneralLedger, saveGeneralLedger } from './write.js'
import { canReadGeneralLedgerCloseSources, generalLedgerCloseSourceAccess, lockGeneralLedgerSources } from './sources.js'

async function proposalResult<T>(work: () => Promise<T>): Promise<T> {
  try { return await work() }
  catch (error) {
    if (!(error instanceof GeneralLedgerError)) throw error
    switch (error.reason) {
      case 'closed': throw new FinanceCashError('closed_period')
      case 'not_found': case 'conflict': throw new FinanceCashError(error.reason)
      default: throw new FinanceCashError('invalid')
    }
  }
}

function service(operation: keyof typeof GeneralLedgerProposalActions) {
  const binding = createFinanceProposalService({
    action: GeneralLedgerProposalActions[operation],
    reason: 'A program requested a change to the team general ledger.',
    command: GeneralLedgerCommandSchema.refine(input => input.action === operation),
    review: GeneralLedgerProposalReviewSchema,
    receipt: GeneralLedgerReceiptSchema,
    view: { resourceType: 'finance_cash', action: 'view' },
    followsBook: true,
    normalize: command => GeneralLedgerCommandSchema.parse(JSON.parse(JSON.stringify(command))),
    readReview: (db, scope, command) => proposalResult(() => readGeneralLedgerProposalReview(db, scope, command)),
    lockReview: async (tx, scope) => {
      await lockGeneralLedger(tx, scope)
      if (operation === 'close' || operation === 'post') await lockGeneralLedgerSources(tx, scope)
    },
    apply: (db, human, key, command, approval) =>
      proposalResult(() => saveGeneralLedger(db, human, { key, command },
        { approval, ...approval.entity })),
  })
  if (operation !== 'close') return binding
  return { ...binding,
    open: (...args: Parameters<typeof binding.open>) =>
      protectFinanceNativeAction(args[0], args[1], generalLedgerCloseSourceAccess, () => binding.open(...args)),
    read: (...args: Parameters<typeof binding.read>) =>
      protectFinanceNativeAction(args[0], args[1], generalLedgerCloseSourceAccess, () => binding.read(...args)),
    list: (...args: Parameters<typeof binding.list>) =>
      protectFinanceNativeAction(args[0], args[1], generalLedgerCloseSourceAccess, () => binding.list(...args)),
    cancel: (...args: Parameters<typeof binding.cancel>) =>
      protectFinanceNativeAction(args[0], args[1], generalLedgerCloseSourceAccess, () => binding.cancel(...args)),
    decide: (...args: Parameters<typeof binding.decide>) =>
      protectFinanceNativeAction(args[0], args[1], generalLedgerCloseSourceAccess, () => binding.decide(...args)),
  }
}

export const generalLedgerProposals = {
  setup: service('setup'),
  account: service('account'),
  post: service('post'),
  reverse: service('reverse'),
  close: service('close'),
}

export async function listGeneralLedgerProposals(db: Parameters<typeof generalLedgerProposals.post.list>[0],
  actor: Parameters<typeof generalLedgerProposals.post.list>[1], entityRef?: string) {
  const allSources = await canReadGeneralLedgerCloseSources(db, actor)
  const rows = (await Promise.all(Object.entries(generalLedgerProposals).flatMap(([name, service]) =>
    name === 'close' && !allSources ? [] : [service.list(db, actor, undefined, { entityRef })]))).flat()
  return rows.sort((left, right) => right.expiresAt.localeCompare(left.expiresAt) || right.id.localeCompare(left.id))
}
