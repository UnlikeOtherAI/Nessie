import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceNativeLegalReadSchema, type FinanceNativeLegalTarget } from '@nessie/schemas/finance-native-legal'
import { withFinanceNativeRead, type FinanceNativeRuntime } from '../finance-native-access.js'
import { financeNativeHash } from '../finance-native-core/index.js'
import { canReadLegalSourceFile } from './source-access.js'
import { financeDraftFileSource } from '../finance-drafts/files.js'
import { loadLegalFacts, storedLegalDocumentEvidence } from './storage.js'
import { legalAvailability, legalResponsibility, legalRetention, legalDocumentLifecycle, type LegalFact } from './state.js'
import { refuseLegal as refuse } from './errors.js'

async function requireSourceRead(db: PrismaClient, actor: AuthorizedActionContext, facts: readonly LegalFact[]) {
  for (const fact of facts) {
    const file = await db.attachment.findFirst({ where: { id: fact.source.attachmentId,
      organizationId: actor.tenant.organizationId } })
    const holder = file && financeDraftFileSource(file)
    if (!file || file.removedAt || holder?.kind !== fact.source.source.kind || holder.id !== fact.source.source.id
      || !await canReadLegalSourceFile(db, actor, file)) return refuse('source_unavailable')
  }
}
/** Selected-team, current human Finance and original file ACLs protect structured evidence too.
 * Agent source receipt variants do not yet cover legal statements; never reuse a document receipt for them.
 */
export async function readFinanceNativeLegalEvidence(db: PrismaClient, actor: AuthorizedActionContext,
  raw: unknown, runtime?: FinanceNativeRuntime) {
  const input = FinanceNativeLegalReadSchema.parse(raw), target = input.target
  if (actor.actor.actorType !== 'user' || actor.actionContext.agentId || actor.actionContext.toolId) return refuse('unsupported')
  const resource = target.kind === 'credit_preparation' || target.kind === 'document' && target.documentKind === 'credit' ? 'finance_credit' : 'finance_invoice'
  return withFinanceNativeRead(db, actor, resource, async current => {
    const ledger = await db.financeNativeLedger.findFirst({ where: { id: input.ledgerId,
      organizationId: current.tenant.organizationId, teamId: current.tenant.teamId } })
    if (!ledger) return refuse('not_found')
    const facts = await loadLegalFacts(db, ledger.id, target)
    await requireSourceRead(db, current, facts)
    const page = facts.filter(f => !input.afterId || f.id > input.afterId!).sort((a, b) => a.id < b.id ? -1 : 1)
      .slice(0, input.limit + 1)
    await requireSourceRead(db, current, page)
    return { target, records: page.slice(0, input.limit),
      nextAfterId: page.length > input.limit ? page[input.limit - 1]!.id : null,
      coverage: 'recorded_legal_evidence_only' as const, customerAvailability: legalAvailability(facts),
      taxRecognition: 'not_determined' as const }
  }, runtime)
}
export type FinanceNativeLegalReadback = Awaited<ReturnType<typeof readFinanceNativeLegalEvidence>>

/** Used by the authenticated renderer/issue service; incomplete history refuses rather than silently truncating. */
export async function readFinanceNativeLegalDocumentState(db: PrismaClient, actor: AuthorizedActionContext,
  input: { ledgerId: string; target: Extract<FinanceNativeLegalTarget, { kind: 'document' }> }, runtime?: FinanceNativeRuntime) {
  // The first pass validates request/scope and protects error delivery before reading original legal evidence.
  await readFinanceNativeLegalEvidence(db, actor, input, runtime)
  return withFinanceNativeRead(db, actor, input.target.documentKind === 'credit' ? 'finance_credit' : 'finance_invoice', async current => {
    const row = await db.financeNativeDocument.findFirst({ where: { ledgerId: input.ledgerId,
      id: input.target.documentId, kind: input.target.documentKind, evidenceHash: input.target.evidenceHash,
      issuerConfiguration: { issuer: { ledger: { organizationId: current.tenant.organizationId,
        teamId: current.tenant.teamId } } } },
    include: { legalEvidence: true, operation: true, legalPreparation: true, legalFinalization: true,
      originalInvoice: { include: { legalEvidence: true } } } })
    if (!row?.legalEvidence) return refuse('not_found')
    const evidence = storedLegalDocumentEvidence(row.legalEvidence)
    const issue = evidence.rules.kind === 'invoice' ? evidence.rules.input : evidence.rules.input.original
    const own = await loadLegalFacts(db, input.ledgerId, input.target)
    let preparationTarget: FinanceNativeLegalTarget | null = null
    if (row.kind === 'credit' && row.originalInvoiceId) preparationTarget = { kind: 'credit_preparation',
      originalInvoiceId: row.originalInvoiceId,
      commandHash: row.legalPreparation?.inputHash ?? row.operation.inputHash }
    if (row.sourceDraftId && row.sourceDraftRevision) {
      const event = await db.financeDraftEvent.findFirstOrThrow({ where: { draftId: row.sourceDraftId,
        revision: row.sourceDraftRevision } })
      preparationTarget = { kind: 'draft', draftId: row.sourceDraftId, revision: row.sourceDraftRevision, contentHash: event.contentHash }
    }
    const preparation = preparationTarget ? await loadLegalFacts(db, input.ledgerId, preparationTarget) : []
    let inherited: LegalFact[] = []
    if (row.originalInvoice) {
      inherited = await loadLegalFacts(db, input.ledgerId, { kind: 'document', documentKind: 'invoice',
        documentId: row.originalInvoice.id, version: 1, evidenceHash: row.originalInvoice.evidenceHash })
    }
    await requireSourceRead(db, current, [...own, ...inherited, ...preparation])
    return { target: input.target, evidenceHash: financeNativeHash(own), records: own,
      legalSequence: [...own, ...preparation].reduce((max, f) =>
        BigInt(f.sequence) > max ? BigInt(f.sequence) : max, 0n).toString(),
      ...legalDocumentLifecycle(Boolean(row.legalPreparation), Boolean(row.legalFinalization), own),
      issueOperationId: row.legalFinalization?.operationId ?? null,
      preparationOperationId: row.legalPreparation?.operationId ?? null,
      responsibilities: (() => {
        const direct = legalResponsibility(own, input.target, issue.facts.accountingResponsibilityReference)
        return direct.status === 'recorded' || !preparationTarget ? direct
          : legalResponsibility(preparation, preparationTarget, issue.facts.accountingResponsibilityReference)
      })(),
      preparationRecords: preparation,
      retention: legalRetention(evidence.minimumRetainThrough, evidence.legalHold, [...inherited, ...own]),
      customerAvailability: legalAvailability(own), taxRecognition: 'not_determined' as const,
      // A FileService source lease, archive/export/restore proof and current cutover admission are separate.
      issueReadiness: 'unavailable' as const, byteRetention: row.legalFinalization ? 'admitted_at_finalization' as const : 'not_verified' as const }
  }, runtime)
}
