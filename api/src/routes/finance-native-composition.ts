import type { ConnectedMailDeps } from '@nessie/team-admin'
import { createFinanceClientService } from '../services/finance-clients/service.js'
import { createFinanceNativeMailDelivery } from '../services/finance-native-delivery/service.js'
import { prepareSmtpReceiptEvidence, fenceSmtpReceiptEvidence, readSmtpReceiptEvidence } from '../services/finance-native-delivery/evidence.js'
import type { FileService } from '@nessie/runtime'
import type { CrmProfileDeps } from '../services/comms/crm-records/access.js'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { deepCrmConnectionFor } from '../services/comms/customer-provider-resolution.js'
import { createFinanceNativeSettlementService } from '../services/finance-native-settlement/index.js'
import { remapFinanceNativeAssociation, reviewFinanceNativeAssociationProposal }
  from '../services/finance-native-association/index.js'
import type { AssociationProposalPort } from '../services/finance-native-proposals/debt-adjustments.js'
import { prepareFinanceNativeInvoice, prepareNumberedFinanceInvoice } from '../services/finance-native-issue/index.js'
import { readFinanceNativeCreditReview, prepareNumberedFinanceCredit } from '../services/finance-native-credit/index.js'
import { financeDocumentLifecycleFor } from '../services/finance-native-legal/lifecycle.js'
import type { DocumentLifecycleOperations } from './finance-document-lifecycle.js'
import type { RouteDeps } from './types.js'

/** Server-owned canonical CRM dependencies. No body field supplies admission or authority. */
export const createFinanceNativeReviewedServices = (deps: RouteDeps) => {
  const crm = { prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing,
    secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
    deepCrm: deepCrmConnectionFor(deps) }
  return financeReviewedFor(crm, deps.fileService, { encryptionSecret: deps.encryptionKeyRing })
}

export function financeReviewedFor(crm: CrmProfileDeps, files: FileService,
  mail: Pick<ConnectedMailDeps, 'encryptionSecret' | 'sendMailbox'>) {
  const lifecycle = financeDocumentOperations(crm, files)
  const delivery = createFinanceNativeMailDelivery({
    prisma: crm.prisma, files, clients: createFinanceClientService(crm),
    artifacts: lifecycle.artifacts, mail, record: lifecycle.recordSmtpReceipt })
  const association: AssociationProposalPort = {
    review: (actor, kind, input) => reviewFinanceNativeAssociationProposal(crm.prisma, actor, kind, input, { crm }),
    remap: (actor, input, approval, expectedKind) =>
      remapFinanceNativeAssociation(crm.prisma, actor, input, { crm }, approval, expectedKind),
  }
  return { settlements: createFinanceNativeSettlementService(crm), lifecycle, delivery, association }
}

export function financeDocumentOperations(crm: CrmProfileDeps, files: FileService):
  DocumentLifecycleOperations & Pick<ReturnType<typeof financeDocumentLifecycleFor>, 'recordSmtpReceipt'> {
  const runtime = { crm, files }
  const lifecycle = financeDocumentLifecycleFor(crm, files, {
    prepareSmtpReceiptEvidence, fenceSmtpReceiptEvidence, readSmtpReceiptEvidence,
  })
  return {
    ...lifecycle,
    reviewInvoice: (actor, input) => prepareFinanceNativeInvoice(crm.prisma, actor, input, runtime),
    reviewCredit: async (actor, input) => {
      const original = { ledgerId: input.ledgerId, documentId: input.originalInvoiceId, kind: 'invoice' as const }
      await lifecycle.readPreparation(actor, original)
      const review = await readFinanceNativeCreditReview(crm.prisma, actor, input)
      await lifecycle.readPreparation(actor, original)
      return review
    },
    prepareInvoice: (actor, input, approval) =>
      prepareNumberedFinanceInvoice(crm.prisma, actor, input, runtime, approval),
    prepareCredit: (actor, input, approval) =>
      prepareNumberedFinanceCredit(crm.prisma, actor, input, runtime, approval),
    record: (actor, input, approval) => lifecycle.record(actor, input, undefined, approval),
    finalize: (actor, input, approval) => lifecycle.finalize(actor, input, undefined, approval),
  }
}
