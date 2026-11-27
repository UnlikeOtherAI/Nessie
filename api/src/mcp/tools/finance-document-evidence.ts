import { FinanceNativeEvidenceProposalSchema, FinanceNativeAvailabilityProposalCommandSchema,
  FinanceNativeRetentionProposalCommandSchema,
  FinanceNativeResponsibilityRequestSchema } from '@nessie/schemas/finance-native-legal'
import { z } from 'zod'
import { legalProposalServices } from '../../services/finance-native-proposals/legal.js'
import { admitAtRelease, financePageUrl, financeTool } from './finance-access.js'

const intent = z.discriminatedUnion('action', [
  z.object({ action: z.literal('availability.record'), command: FinanceNativeAvailabilityProposalCommandSchema }).strict(),
  z.object({ action: z.literal('retention.extend'), command: FinanceNativeRetentionProposalCommandSchema }).strict(),
  z.object({ action: z.literal('responsibility.request'), command: FinanceNativeResponsibilityRequestSchema }).strict(),
])

export const financeDocumentEvidenceTool = () => financeTool({
  name: 'nessie_finance_document_evidence_propose', title: 'Request approval for document evidence', effect: 'write',
  description: 'Offer an exact existing ticket original for availability or retention, or ask the named person '
    + 'to supply their own Czech responsibility declaration. Applies to numbered invoices and credits. '
    + 'Completed means the signed person retained evidence and the canonical receipt is available.',
  inputSchema: { intent }, scopes: ['finance_read', 'finance_write', 'clients_read'],
  run: async (session, input) => {
    const request = intent.parse(input.intent)
    const target = request.action === 'responsibility.request' ? request.command.target : request.command.statement.target
    const kind = target.documentKind
    const runtime = () => session.finance.reviewed().lifecycle
    const services = legalProposalServices(kind, runtime)
    const db = session.context.prisma
    const actor = session.actor
    const open = async () => {
      if (request.action === 'responsibility.request') {
        const service = services.responsibility
        admitAtRelease(session, service.views)
        session.beforeRelease(async () => { await runtime().readPreparation(actor, {
          ledgerId: request.command.ledgerId, documentId: target.documentId, kind,
        }) })
        return service.open(db, actor, request.command.key, request.command)
      }
      const subject = request.action === 'availability.record' ? 'availability' : 'retention'
      const service = services[subject]
      admitAtRelease(session, service.views)
      const opened = await service.open(db, actor, request.command.key, request.command)
      session.beforeRelease(() => service.verifyRead(db, actor, opened.id))
      if (opened.status === 'pending')
        session.beforeRelease(() => runtime().reviewLegalOriginal(actor, request.command))
      return opened
    }
    const proposal = FinanceNativeEvidenceProposalSchema.parse(await open())
    const page = await financePageUrl(session, kind === 'invoice' ? 'invoicePreparation' : 'creditPreparation',
      target.documentId)
    return { operation: proposal.operation, completedBy: 'person', performed: proposal.status === 'completed',
      handoff: 'approval', page: `${page}?evidenceProposal=${proposal.id}`, proposal,
      ...(proposal.status === 'pending' ? { code: 'FINANCE_PERSON_REQUIRED',
        error: 'Ask the person to review and record the evidence in Finance.' } : {}) }
  },
})
