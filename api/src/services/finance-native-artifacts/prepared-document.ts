import type { PrismaClient } from '@prisma/client'
import { FinanceNativeDocumentSchema, FinanceIssuerConfigurationSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { FinanceNativeInvoicePrepareSchema, FinanceNativeCreditPrepareSchema } from '@nessie/schemas/finance-native-legal'
import { financeNativeHash, financeNativeInputCommitment } from '../finance-native-core/commitment.js'
import { storedLegalDocumentEvidence } from '../finance-native-legal/storage.js'
import { refuseArtifact } from './contract.js'

export type PreparationQuery = { ledgerId: string; documentId: string; kind: 'invoice' | 'credit' }
/** The original numbered document and version-one association belong to the same preparation operation. */
export async function loadPreparedDocument(db: PrismaClient, actor: AuthorizedActionContext, input: PreparationQuery) {
  const row = await db.financeNativeDocument.findFirst({
    where: {
      id: input.documentId, ledgerId: input.ledgerId,
      kind: input.kind, operation: { ledger: { organizationId: actor.tenant.organizationId,
        teamId: actor.tenant.teamId! } }
    },
    include: {
      legalPreparation: true, legalEvidence: true, issuerConfiguration: true, operation: { include: { event: true } },
      associations: { where: { revision: 1 }, select: { id: true, documentId: true, revision: true,
        client: true, reason: true, operationId: true } }
    }
  })
  const p = row?.legalPreparation, op = row?.operation, a = row?.associations[0]
  const action = input.kind === 'invoice' ? 'invoice.prepare' : 'credit.prepare'
  if (!row?.legalEvidence || !p || !op?.event || !a || a.operationId !== op.id || p.operationId !== op.id ||
    op.action !== action || op.event.kind !== action || op.resultId !== row.id || op.event.entityId !== row.id)
    return refuseArtifact('not_found')
  const preparedCommand = (input.kind === 'invoice' ? FinanceNativeInvoicePrepareSchema : FinanceNativeCreditPrepareSchema).parse(p.command)
  if (preparedCommand.ledgerId !== input.ledgerId || p.inputHash !== op.inputHash ||
    financeNativeInputCommitment(action, preparedCommand) !== p.inputHash
      || financeNativeHash(preparedCommand) !== financeNativeHash(p.command))
    return refuseArtifact('integrity_failed')
  const evidence = storedLegalDocumentEvidence(row.legalEvidence)
  const issue = evidence.rules.kind === 'invoice' ? evidence.rules.input : evidence.rules.input.original
  const issuer = FinanceIssuerConfigurationSchema.parse(row.issuerConfiguration.configuration)
  const document = FinanceNativeDocumentSchema.parse({
    id: row.id, kind: row.kind, authority: {
      issuer: issuer.reference, ledger: { kind: 'native', ledgerId: input.ledgerId, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId }
    },
    issuerConfiguration: issuer, economicDebtor: row.economicDebtor,
    seriesId: row.seriesId, seriesNumber: row.seriesNumber.toString(), number: row.number,
      issueDate: row.issueDate.toISOString().slice(0, 10),
    content: row.content, calculation: row.calculation, policies: row.policies, evidenceHash: row.evidenceHash,
    operationId: op.id, association: a, ...(input.kind === 'invoice' ? {
      sourceDraftId: row.sourceDraftId,
      sourceDraftRevision: row.sourceDraftRevision
    } : { originalInvoiceId: row.originalInvoiceId, reason: row.reason })
  })
  const target = { kind: 'document' as const, documentKind: input.kind, documentId: row.id, version: 1 as const, evidenceHash: row.evidenceHash }
  return { document, evidence, issue, preparedCommand,
    preparation: { target, operationId: op.id, inputHash: op.inputHash } }
}
