import type { Prisma } from '@prisma/client'
import { FinanceNativeInvoicePrepareSchema, FinanceNativeLegalStatementSchema, FinanceNativeLegalSourceSchema, type FinanceNativeLegalTarget } from '@nessie/schemas/finance-native-legal'
import { financeNativeHash, verifyFinanceNativeDocumentEvidence } from '../finance-native-core/index.js'
import type { FinanceNativeTransaction } from '../finance-native-core/index.js'
import { refuseLegal as refuse } from './errors.js'
import type { LegalFact } from './state.js'

export async function loadLegalFacts(tx: Prisma.TransactionClient, ledgerId: string,
  target: FinanceNativeLegalTarget): Promise<LegalFact[]> {
  const rows = await tx.financeNativeLegalRecord.findMany({ where: { ledgerId, targetHash: financeNativeHash(target) },
    orderBy: [{ knownAt: 'asc' }, { id: 'asc' }], include: { operation: { include: { event: true } } }, take: 1001 })
  if (rows.length > 1000) return refuse('history_incomplete')
  for (const row of rows) {
    const parsed = FinanceNativeLegalStatementSchema.safeParse(row.statement)
    if (!parsed.success || financeNativeHash(parsed.data.target) !== financeNativeHash(target))
      return refuse('evidence_mismatch')
  }
  return rows.map(row => ({ sequence: row.operation.event?.sequence.toString() ?? refuse('history_incomplete'),
    id: row.id, operationId: row.operationId, revision: row.attemptRevision,
    statement: FinanceNativeLegalStatementSchema.parse(row.statement),
    source: FinanceNativeLegalSourceSchema.parse(row.source),
    knownAt: row.operation.event?.knownAt.toISOString() ?? refuse('history_incomplete'),
    effectiveAt: row.operation.event?.effectiveAt.toISOString() ?? refuse('history_incomplete') }))
    .sort((a, b) => BigInt(a.sequence) < BigInt(b.sequence) ? -1 : 1)
}
export async function assertLegalTarget(context: Pick<FinanceNativeTransaction, 'tx' | 'ledgerId' | 'organizationId' | 'teamId'>,
  target: FinanceNativeLegalTarget) {
  const { tx, ledgerId, organizationId, teamId } = context
  if (target.kind === 'draft') {
    const ledger = await tx.financeNativeLedger.findFirst({
      where: { id: ledgerId, organizationId, teamId },
      select: { entityKey: true },
    })
    if (!ledger) return refuse('not_found')
    const draft = await tx.financeDraft.findFirst({ where: { id: target.draftId, organizationId, teamId,
      entityKey: ledger.entityKey, deletedAt: null, revision: target.revision } })
    const event = draft && await tx.financeDraftEvent.findFirst({ where: { draftId: draft.id,
      organizationId, teamId, revision: target.revision, contentHash: target.contentHash } })
    if (!event) return refuse('not_found')
    return null
  }
  const row = await tx.financeNativeDocument.findFirst({ where: { ledgerId,
    id: target.kind === 'credit_preparation' ? target.originalInvoiceId : target.documentId,
    kind: target.kind === 'credit_preparation' ? 'invoice' : target.documentKind,
    ...(target.kind === 'document' ? { evidenceHash: target.evidenceHash } : {}) }, include: { legalEvidence: true } })
  if (!row?.legalEvidence) return refuse('not_found')
  const evidence = storedLegalDocumentEvidence(row.legalEvidence)
  const issue = evidence.rules.kind === 'invoice' ? evidence.rules.input : evidence.rules.input.original
  if (evidence.documentId !== row.id || evidence.operationId !== row.operationId
    || evidence.evidenceHash !== row.evidenceHash || issue.context.organizationId !== organizationId
    || issue.context.teamId !== teamId) return refuse('evidence_mismatch')
  return { row, evidence, issue }
}

export function storedLegalDocumentEvidence(row: { documentId: string; operationId: string; rules: unknown;
  evidenceHash: string; minimumRetainThrough: Date; legalHold: boolean; preparation: unknown }) {
  return verifyFinanceNativeDocumentEvidence({ documentId: row.documentId, operationId: row.operationId,
    rules: row.rules, evidenceHash: row.evidenceHash,
    minimumRetainThrough: row.minimumRetainThrough.toISOString().slice(0, 10),
    legalHold: row.legalHold, preparation: row.preparation })
}

export async function loadLegalAttemptFacts(tx: Prisma.TransactionClient, ledgerId: string, attemptId: string) {
  const rows = await tx.financeNativeLegalRecord.findMany({ where: { ledgerId, attemptId },
    orderBy: { attemptRevision: 'asc' }, include: { operation: { include: { event: true } } }, take: 1001 })
  if (rows.length > 1000) return refuse('history_incomplete')
  return rows.map(row => ({ id: row.id, operationId: row.operationId,
    sequence: row.operation.event?.sequence.toString() ?? refuse('history_incomplete'),
    revision: row.attemptRevision, statement: FinanceNativeLegalStatementSchema.parse(row.statement),
    source: FinanceNativeLegalSourceSchema.parse(row.source),
    knownAt: row.operation.event?.knownAt.toISOString() ?? refuse('history_incomplete'),
    effectiveAt: row.operation.event?.effectiveAt.toISOString() ?? refuse('history_incomplete') }))
}


export async function loadOriginalInvoiceHistory(tx: Prisma.TransactionClient, ledgerId: string, documentId: string) {
  const original = await tx.financeNativeDocument.findFirst({ where: { ledgerId, id: documentId, kind: 'invoice' },
    include: { legalPreparation: true, legalFinalization: true, legalEvidence: true } })
  if (!original?.legalPreparation || !original.legalFinalization || !original.legalEvidence) return refuse('history_incomplete')
  const command = FinanceNativeInvoicePrepareSchema.parse(original.legalPreparation.command)
  const facts = await loadLegalFacts(tx, ledgerId, { kind:'document', documentKind:'invoice',
    documentId, version:1, evidenceHash:original.evidenceHash })
  const draft = await loadLegalFacts(tx, ledgerId, { kind:'draft', draftId:command.draftId,
    revision:command.expectedDraftRevision, contentHash:command.expectedDraftHash })
  return { facts:[...facts,...draft], evidence:storedLegalDocumentEvidence(original.legalEvidence) }
}
