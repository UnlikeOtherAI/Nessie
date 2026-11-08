import type { Prisma, PrismaClient } from '@prisma/client'
import { FinanceNativeSourceEvidenceSchema, FinanceNativeSourceSelectionSchema,
  type FinanceNativeSourceEvidence, type FinanceNativeSourceSelection } from '@nessie/schemas/finance-native-source'

export type FinanceNativeSourceDb = PrismaClient | Prisma.TransactionClient
export class FinanceNativeSourceError extends Error {
  constructor(readonly reason: 'unrepresentable' | 'retired' | 'mismatch' | 'source_changed' | 'destination_denied') {
    super('FINANCE_NATIVE_SOURCE_' + reason.toUpperCase())
    this.name = 'FinanceNativeSourceError'
  }
}
export const nativeSourceFailure = (reason: FinanceNativeSourceError['reason']): never => {
  throw new FinanceNativeSourceError(reason)
}
/** Reference-only lookup. The owning service must consume canonical Finance access before calling. */
export const loadFinanceNativeSourceEvidence = async (db: FinanceNativeSourceDb,
  scope: { organizationId: string; teamId: string }, selection: FinanceNativeSourceSelection,
): Promise<FinanceNativeSourceEvidence> => {
  const selected = FinanceNativeSourceSelectionSchema.parse(selection)
  const ledger = await db.financeNativeLedger.findFirst({ where: { id: selected.ledgerId,
    organizationId: scope.organizationId, teamId: scope.teamId },
    select: { id: true, lastSequence: true } })
  if (!ledger) return nativeSourceFailure('source_changed')
  if (selected.kind === 'document') {
    const row = await db.financeNativeDocument.findFirst({ where: { ledgerId: ledger.id, id: selected.documentId },
      select: { id: true, kind: true, operationId: true, evidenceHash: true } })
    if (!row) return nativeSourceFailure('source_changed')
    return FinanceNativeSourceEvidenceSchema.parse({ kind: selected.kind, ledgerId: ledger.id,
      documentId: row.id, documentKind: row.kind, operationId: row.operationId, evidenceHash: row.evidenceHash })
  }
  if (selected.kind === 'issuer_configuration') {
    const row = await db.financeNativeIssuerVersion.findFirst({ where: { ledgerId: ledger.id,
      issuerId: selected.issuerId, version: selected.version },
    select: { issuerId: true, version: true, operationId: true, configurationHash: true } })
    if (!row) return nativeSourceFailure('source_changed')
    return FinanceNativeSourceEvidenceSchema.parse({ kind: selected.kind, ledgerId: ledger.id, ...row })
  }
  const through = BigInt(selected.throughSequence)
  if (through > ledger.lastSequence || selected.mode === 'current' && through !== ledger.lastSequence)
    return nativeSourceFailure('source_changed')
  const boundary = through === 0n ? null : await db.financeNativeEvent.findUnique({
    where: { ledgerId_sequence: { ledgerId: ledger.id, sequence: through } }, select: { operationId: true },
  })
  if (through > 0n && !boundary) return nativeSourceFailure('source_changed')
  return FinanceNativeSourceEvidenceSchema.parse({ ...selected, boundaryOperationId: boundary?.operationId ?? null })
}
export const financeNativeSourceRequirement = (evidence: FinanceNativeSourceEvidence) => ({
  resourceType: evidence.kind === 'document' ? evidence.documentKind === 'invoice' ? 'finance_invoice' as const
    : 'finance_credit' as const : evidence.kind === 'issuer_configuration' ? 'finance_issuer' as const
      : 'finance_forecast' as const,
  action: 'view' as const,
})
