import { FinanceNativeSeriesCreateSchema } from '@nessie/schemas'
import { FinanceNativeIssuerProposalSchema, FinanceNativeIssuerSetupSchema } from '@nessie/schemas/finance-native-operations'
import { FinanceNativeSetupReconciliationSchema } from '@nessie/schemas/finance-native-setup'
import { z } from 'zod'
import { issuerConfigurationProposals, issuerProposalView,
  seriesCreationProposals } from '../../services/finance-native-proposals/issuer.js'
import type { McpToolDefinition } from '../tool-context.js'
import { financePageUrl, financeTool, guardFinance } from './finance-access.js'

const intent = z.discriminatedUnion('action', [
  z.object({ action: z.literal('issuer.configure'), command: FinanceNativeIssuerSetupSchema }).strict(),
  z.object({ action: z.literal('series.create'), command: FinanceNativeSeriesCreateSchema }).strict(),
])

export const financeIssuerProposalTool = (): McpToolDefinition => financeTool({
  name: 'nessie_finance_issuer_propose', title: 'Request issuer or numbering approval', effect: 'write',
  description: 'Ask the named person to save exact issuer details or create an invoice or credit numbering series. '
    + 'Use the same command key for retry. Read the proposal and issuer to verify the completed effect.',
  inputSchema: { intent }, scopes: ['finance_read', 'finance_write'],
  run: (session, input) => guardFinance(session, [issuerProposalView], async () => {
    const { action, command } = intent.parse(input.intent)
    const { prisma } = session.context
    const proposal = FinanceNativeIssuerProposalSchema.parse(action === 'issuer.configure'
      ? await issuerConfigurationProposals.open(prisma, session.actor, command.key, command)
      : await seriesCreationProposals.open(prisma, session.actor, command.key, command))
    const page = await financePageUrl(session, 'issuer')
    return { operation: action, completedBy: 'person', performed: proposal.status === 'completed', handoff: 'approval',
      page: `${page}?proposal=${proposal.id}`, proposal,
      ...(proposal.status === 'pending' ? { code: 'FINANCE_PERSON_REQUIRED',
        error: 'Ask the person to review these exact issuer or numbering details in Finance.' } : {}) }
  }),
})

export const financeIssuerReconcileTool = (): McpToolDefinition => financeTool({
  name: 'nessie_finance_issuer_reconcile', title: 'Reconcile the original issuer setup', effect: 'read',
  description: 'Check whether the exact setup command lost to a different canonical issuer or ledger. '
    + 'Unresolved is not proof of refusal. Check the original operation receipt before starting another setup.',
  inputSchema: { command: FinanceNativeIssuerSetupSchema }, scopes: ['finance_read'],
  run: (session, input) => guardFinance(session,
    [issuerProposalView, { resourceType: 'finance_issuer', action: 'admin' }], async () =>
      FinanceNativeSetupReconciliationSchema.parse(await session.finance.native().reconcileFinanceNativeSetup(
        session.context.prisma, session.actor, FinanceNativeIssuerSetupSchema.parse(input.command))),
    { inspectIssuerNamespace: true }),
})
