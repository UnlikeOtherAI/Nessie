import type { Prisma, PrismaClient } from '@prisma/client'
import { FinanceNativeAssociationSchema } from '@nessie/schemas'
import { FinanceNativeCoreError } from '../finance-native-core/errors.js'
import { FinanceNativeAssociationDocumentAnchorSchema, type FinanceNativeAssociationReviewQuery } from './contracts.js'
import { refuseFinanceNativeAssociation as refuse } from './errors.js'

type Scope = { organizationId: string; teamId: string }
/** Load only immutable financial anchors and the exact current linkage; no current CRM values. */
export const readFinanceNativeAssociationState = async (db: PrismaClient | Prisma.TransactionClient,
  scope: Scope, query: FinanceNativeAssociationReviewQuery) => {
  if (query.target.organizationId !== scope.organizationId || query.target.teamId !== scope.teamId)
    return refuse('target_not_found')
  const ledger = await db.financeNativeLedger.findFirst({
    where: { id: query.ledgerId, organizationId: scope.organizationId, teamId: scope.teamId }, select: { id: true },
  })
  if (!ledger) throw new FinanceNativeCoreError('scope_not_found')
  const row = await db.financeNativeDocument.findFirst({ where: { ledgerId: query.ledgerId,
    id: query.documentId, legalFinalization: { isNot: null } },
    select: { id: true, kind: true, issuerId: true, issuerVersion: true, economicDebtor: true, evidenceHash: true,
      associations: { where: { ledgerId: query.ledgerId }, orderBy: { revision: 'desc' }, take: 1 } } })
  if (!row) throw new FinanceNativeCoreError('scope_not_found')
  const current = row.associations[0]
  if (!current) throw new FinanceNativeCoreError('evidence_mismatch')
  if (current.revision !== query.expectedRevision || current.revision >= 2147483647)
    return refuse('stale_association')
  const previous = FinanceNativeAssociationSchema.parse({ id: current.id, documentId: row.id,
    revision: current.revision, client: current.client, reason: current.reason, operationId: current.operationId })
  const document = FinanceNativeAssociationDocumentAnchorSchema.parse({ id: row.id, kind: row.kind,
    issuerId: row.issuerId, issuerVersion: row.issuerVersion,
    economicDebtor: row.economicDebtor, evidenceHash: row.evidenceHash })
  for (const ref of [previous.client, document.economicDebtor])
    if (ref.organizationId !== scope.organizationId || ref.teamId !== scope.teamId)
      throw new FinanceNativeCoreError('evidence_mismatch')
  return { document, previous }
}
