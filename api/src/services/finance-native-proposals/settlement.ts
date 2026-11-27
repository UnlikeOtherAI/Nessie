import { APPROVAL_ACTIONS, FinanceNativeReceiptSchema } from '@nessie/schemas'
import { FinanceNativeSettlementCommitSchema, FinanceNativeSettlementProposalReviewSchema }
  from '@nessie/schemas/finance-native-settlement'
import type { FinanceNativeSettlementCommit } from '@nessie/schemas/finance-native-settlement'
import { FinanceNativeAccessError } from '../finance-native-access.js'
import { financeNativeHash } from '../finance-native-core/commitment.js'
import { refuseFinanceNativeCore } from '../finance-native-core/errors.js'
import { lockFinanceNativeLedger } from '../finance-native-core/transaction.js'
import { refuseSettlement } from '../finance-native-settlement/errors.js'
import { reviewFinanceNativeSettlementState, type createFinanceNativeSettlementService } from '../finance-native-settlement/index.js'
import { createFinanceProposalService, type FinanceProposalDb } from '../finance-proposals.js'

export type SettlementProposalPort = Pick<ReturnType<typeof createFinanceNativeSettlementService>,
  'recordFinanceNativeSettlement' | 'reviewSettlementProposalSources'>

export const settlementProposalView = { resourceType: 'finance_settlement', action: 'view' } as const

async function readReview(db: FinanceProposalDb, scope: { organizationId: string; teamId: string },
  command: FinanceNativeSettlementCommit) {
  const { ledgerId, settlementId, issuer, debtor, payer, money, receivedDate, evidence, reviewed } = command
  if (!await db.financeNativeLedger.findFirst({ where: { id: ledgerId, ...scope }, select: { id: true } }))
    return refuseFinanceNativeCore('scope_not_found')
  if (await db.financeNativeOperation.findFirst({ where: { ledgerId, key: command.key }, select: { id: true } }))
    return refuseFinanceNativeCore('operation_collision')
  const issuerConfigurationHash = await reviewFinanceNativeSettlementState({ tx: db, ...scope, ledgerId }, command)
  return FinanceNativeSettlementProposalReviewSchema.parse({ ledgerId, settlementId, issuer, debtor, payer,
    money, receivedDate, evidence, reviewed, issuerConfigurationHash })
}

export const settlementRecordingProposals = (service?: () => SettlementProposalPort) => {
  const writer = () => {
    if (!service) throw new FinanceNativeAccessError('authority_unavailable')
    return service()
  }
  return createFinanceProposalService({
    action: APPROVAL_ACTIONS.financeNativeRecordSettlement,
    reason: 'A connected program asked you to record received money in Finance.',
    command: FinanceNativeSettlementCommitSchema,
    review: FinanceNativeSettlementProposalReviewSchema,
    receipt: FinanceNativeReceiptSchema,
    view: settlementProposalView,
    extraProgramScopes: ['clients_read'],
    normalize: command => command,
    keyOf: command => command.key,
    verifyOpen: async (actor, { reviewed, ...command }) => {
      const fresh = await writer().reviewSettlementProposalSources(actor, command)
      if (financeNativeHash(fresh) !== financeNativeHash(reviewed)) return refuseSettlement('source_changed')
    },
    readReview,
    lockReview: (tx, _scope, command) => lockFinanceNativeLedger(tx, command.ledgerId),
    apply: (_db, actor, _key, command, approval) =>
      writer().recordFinanceNativeSettlement(actor, command, undefined, approval),
  })
}
