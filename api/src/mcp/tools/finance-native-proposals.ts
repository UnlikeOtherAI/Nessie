import { FinanceNativeAllocationCreateSchema, FinanceNativeAllocationReverseSchema, FinanceNativeRefundRecordSchema } from '@nessie/schemas'
import { FinanceNativeDisputeRecordCommandSchema, FinanceNativeDisputeResolveCommandSchema }
  from '@nessie/schemas/finance-native-disputes'
import { FinanceNativeApplicationProposalSchema, FinanceNativeSettlementCommitSchema,
  FinanceNativeSettlementProposalSchema } from '@nessie/schemas/finance-native-settlement'
import { FinanceAssociationProposalCommandSchema, FinanceDebtAdjustmentProposalSchema }
  from '@nessie/schemas/finance-native-transport'
import { z } from 'zod'
import { FinanceNativeAccessError } from '../../services/finance-native-access.js'
import { allocationCreationProposals, allocationReversalProposals, applicationProposalViews,
  observedRefundProposals } from '../../services/finance-native-proposals/application.js'
import { associationRemappingProposals, debtDocumentView, recordDisputeProposals, resolveDisputeProposals }
  from '../../services/finance-native-proposals/debt-adjustments.js'
import { settlementProposalView, settlementRecordingProposals } from '../../services/finance-native-proposals/settlement.js'
import type { McpToolDefinition } from '../tool-context.js'
import { financePageUrl, financeTool, guardFinance, type FinanceToolSession } from './finance-access.js'

const SettlementProposeActionSchema = z.enum([
  'settlement.record', 'allocation.create', 'allocation.reverse', 'refund.record',
  'dispute.record', 'dispute.resolve', 'association.remap',
])

const associationServices = (session: FinanceToolSession) => {
  const service = session.finance.association?.()
  if (!service) throw new FinanceNativeAccessError('authority_unavailable')
  return service
}

async function debtHandoff(session: FinanceToolSession, value: unknown) {
  const proposal = FinanceDebtAdjustmentProposalSchema.parse(value)
  const { document, action } = proposal.review
  const page = await financePageUrl(session, document.kind, document.id)
  return { operation: action, completedBy: 'person', performed: proposal.status === 'completed',
    handoff: 'approval', page: `${page}?debtProposal=${proposal.id}`, proposal,
    ...(proposal.status === 'pending' ? { code: 'FINANCE_PERSON_REQUIRED',
      error: 'Ask the person to review this change on the issued document.' } : {}) }
}

export const financeNativeProposalTools = (): McpToolDefinition[] => [
  financeTool({
    name: 'nessie_finance_settlement_propose', title: 'Propose a settlement, allocation, refund or dispute', effect: 'write',
    description: 'Open a person-approval proposal for settlements and debt adjustments: `action` settlement.record, '
      + 'allocation.create, allocation.reverse, refund.record, dispute.record, dispute.resolve or association.remap, '
      + 'with the action’s `command` payload. Keep the same command key on retry.',
    inputSchema: {
      action: SettlementProposeActionSchema,
      command: z.union([
        FinanceNativeSettlementCommitSchema, FinanceNativeAllocationCreateSchema, FinanceNativeAllocationReverseSchema,
        FinanceNativeRefundRecordSchema, FinanceNativeDisputeRecordCommandSchema,
        FinanceNativeDisputeResolveCommandSchema, FinanceAssociationProposalCommandSchema,
      ]),
    },
    scopes: (input) => (input.action === 'settlement.record' || input.action === 'association.remap')
      ? ['finance_read', 'finance_write', 'clients_read'] : ['finance_read', 'finance_write'],
    run: (session, input) => {
      const action = SettlementProposeActionSchema.parse(input.action)
      const { actor, context: { prisma } } = session

      if (action === 'settlement.record') {
        return guardFinance(session, [settlementProposalView], async () => {
          const command = FinanceNativeSettlementCommitSchema.parse(input.command)
          const service = settlementRecordingProposals(() => session.finance.reviewed().settlements)
          const opened = await service.open(prisma, actor, command.key, command)
          const proposal = FinanceNativeSettlementProposalSchema.parse(opened)
          const page = await financePageUrl(session, 'settlements')
          return { operation: action, completedBy: 'person', performed: proposal.status === 'completed', handoff: 'approval',
            page: `${page}?proposal=${proposal.id}`, proposal,
            ...(proposal.status === 'pending' ? { code: 'FINANCE_PERSON_REQUIRED',
              error: 'Ask the person to review this payment in Finance.' } : {}) }
        })
      }

      if (action === 'allocation.create' || action === 'allocation.reverse' || action === 'refund.record') {
        return guardFinance(session, applicationProposalViews, async () => {
          const proposal = FinanceNativeApplicationProposalSchema.parse(
            action === 'allocation.create'
              ? await (async () => {
                const command = FinanceNativeAllocationCreateSchema.parse(input.command)
                return allocationCreationProposals.open(prisma, actor, command.key, command)
              })()
              : action === 'allocation.reverse'
                ? await (async () => {
                  const command = FinanceNativeAllocationReverseSchema.parse(input.command)
                  return allocationReversalProposals.open(prisma, actor, command.key, command)
                })()
                : await (async () => {
                  const command = FinanceNativeRefundRecordSchema.parse(input.command)
                  return observedRefundProposals.open(prisma, actor, command.key, command)
                })(),
          )
          const page = await financePageUrl(session, 'settlements')
          return { operation: action, completedBy: 'person', performed: proposal.status === 'completed',
            handoff: 'approval', page: `${page}?applicationProposal=${proposal.id}`, proposal,
            ...(proposal.status === 'pending' ? { code: 'FINANCE_PERSON_REQUIRED',
              error: 'Ask the person to review the allocation or refund in Finance.' } : {}) }
        })
      }

      if (action === 'dispute.record' || action === 'dispute.resolve') {
        return guardFinance(session, [debtDocumentView('invoice')], async () => {
          const proposal = action === 'dispute.record'
            ? await (async () => {
              const command = FinanceNativeDisputeRecordCommandSchema.parse(input.command)
              return recordDisputeProposals.open(prisma, actor, command.key, command)
            })()
            : await (async () => {
              const command = FinanceNativeDisputeResolveCommandSchema.parse(input.command)
              return resolveDisputeProposals.open(prisma, actor, command.key, command)
            })()
          return debtHandoff(session, proposal)
        })
      }

      const command = FinanceAssociationProposalCommandSchema.parse(input.command)
      return guardFinance(session, [debtDocumentView(command.documentKind)], async () => {
        const service = associationRemappingProposals(command.documentKind, () => associationServices(session))
        return debtHandoff(session, await service.open(prisma, actor, command.key, command))
      })
    },
  }),
]
