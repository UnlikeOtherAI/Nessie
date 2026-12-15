import {
  FinanceAssociationProposalCommandSchema, FinanceNativeAssociationRemapSchema,
} from '@nessie/schemas/finance-native-transport'
import { FinanceNativeAccessError } from '../../services/finance-native-access.js'
import { debtDocumentView } from '../../services/finance-native-proposals/debt-adjustments.js'
import type { McpToolDefinition } from '../tool-context.js'
import { financeTool, guardFinance, type FinanceToolSession } from './finance-access.js'

const associationServices = (session: FinanceToolSession) => {
  const service = session.finance.association?.()
  if (!service) throw new FinanceNativeAccessError('authority_unavailable')
  return service
}

export const financeDebtAdjustmentProposalTools = (): McpToolDefinition[] => [
  financeTool({
    name: 'nessie_finance_association_save', title: 'Save client grouping', effect: 'write',
    description: 'Save the reviewed grouping of an issued invoice or credit. Use the revision and review hash '
      + 'from nessie_finance_billing_review (mode association). The original debtor and outstanding amounts stay fixed.',
    inputSchema: { command: FinanceAssociationProposalCommandSchema },
    scopes: ['finance_read', 'finance_write', 'clients_read'],
    run: (session, input) => {
      const { documentKind, ...command } = FinanceAssociationProposalCommandSchema.parse(input.command)
      return guardFinance(session, [debtDocumentView(documentKind)],
        () => associationServices(session).remap(session.actor, FinanceNativeAssociationRemapSchema.parse(command),
          undefined, documentKind))
    },
  }),
]
