import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import type { AuthorizedActionContext, FinanceNativeMutationResult, FinanceNativeReceipt } from '@nessie/schemas'
import { FinanceNativeLegalRecordCommandSchema, type FinanceNativeLegalArtifact,
  type FinanceNativeLegalRecordCommand, type FinanceNativeLegalSource } from '@nessie/schemas/finance-native-legal'
import { executeFinanceNativeMutation, financeNativeHash, type FinanceNativeTransaction } from '../finance-native-core/index.js'
import { financeNativeAttribution, lockFinanceNativeLedger } from '../finance-native-core/transaction.js'
import { prepareFinanceNativeAccess, type FinanceNativeRuntime } from '../finance-native-access.js'
import { prepareLegalEvidence, type PreparedLegalEvidence } from './evidence.js'
import { assertLegalTarget, loadLegalFacts, loadLegalAttemptFacts } from './storage.js'
import { requireFinanceNativePreparedDocument } from './preparation.js'
import { isSmtpLegalSource, type FinanceSmtpReceiptEvidence } from './smtp-receipt.js'
import { retainBytes } from './custody.js'
import { validateLegalAttempt } from './state.js'
import { refuseLegal as refuse } from './errors.js'
import type { FinanceProposalCommit } from '../finance-proposals.js'

/** Trusted composition only. Never accept these callbacks, or their results, from a request.
 * The original source fence must participate in canonical source ACL mutation locking.
 * Missing custody/fence implementations refuse; repeated ACL reads are not such a fence.
 */
export type FinanceNativeLegalDependencies = {
  smtp?: FinanceSmtpReceiptEvidence
  files: FileService
  fenceOriginalSource(context: FinanceNativeTransaction, source: FinanceNativeLegalSource): Promise<void>
  recheckDocumentSources?(context: FinanceNativeTransaction, command: import('./preparation.js').FinanceNativePreparedCommand): Promise<void>
  requireFrozenArtifact(context: FinanceNativeTransaction, documentId: string,
    artifact: FinanceNativeLegalArtifact): Promise<void>
}
const actionFor = (c: FinanceNativeLegalRecordCommand) => {
  const s = c.statement, kind = s.target.kind === 'draft' ? 'invoice' : s.target.kind === 'credit_preparation' ? 'credit' : s.target.documentKind
  if (s.kind === 'availability') return kind === 'invoice' ? 'invoice.availability.record' : 'credit.availability.record'
  if (s.kind === 'responsibility') return kind === 'invoice' ? 'invoice.responsibility.record' : 'credit.responsibility.record'
  return kind === 'invoice' ? 'invoice.retention.extend' : 'credit.retention.extend'
}
export const financeNativeLegalAction = actionFor
/** Exact original retries enter the kernel before any source/artifact/domain validation. */
export async function recordFinanceNativeLegalEvidence(db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, dependencies: FinanceNativeLegalDependencies,
  runtime?: FinanceNativeRuntime, approval?: FinanceProposalCommit<FinanceNativeReceipt>,
): Promise<FinanceNativeMutationResult> {
  const command = FinanceNativeLegalRecordCommandSchema.parse(input), action = actionFor(command)
  const requirement = action.startsWith('invoice.') ? { resourceType: 'finance_invoice' as const, action: 'create' as const }
    : { resourceType: 'finance_credit' as const, action: 'create' as const }
  const access = await prepareFinanceNativeAccess(db, actor, requirement, runtime)
  await access.recheckDelivery(db)
  let prepared: PreparedLegalEvidence | undefined
  try {
    // This read only avoids preloading a withdrawn source for an already committed exact attempt.
    // The kernel alone decides collision/replay and owns every operation/event/effect.
    const exists = await db.$transaction(async tx => {
      await lockFinanceNativeLedger(tx, command.ledgerId)
      await access.consume(tx)
      const ledger = await tx.financeNativeLedger.findFirst({ where: { id: command.ledgerId,
        organizationId: access.organizationId, teamId: access.teamId } })
      if (!ledger) return refuse('not_found')
      return Boolean(await tx.financeNativeOperation.findFirst({ where: { ledgerId: command.ledgerId,
        key: command.key } }))
    })
    if (!exists) {
      const actor = await access.consume(db)
      prepared = isSmtpLegalSource(command.evidence)
        ? await (dependencies.smtp ?? refuse('unsupported')).prepareSmtpReceiptEvidence(db, actor, command.evidence, command.statement)
        : await prepareLegalEvidence(db, dependencies.files, actor, command.evidence, command.statement)
    }
    return await executeFinanceNativeMutation(db, actor, command, {
      schema: FinanceNativeLegalRecordCommandSchema, action,
      prepare: async (context, current) => {
        if (!prepared || !dependencies.fenceOriginalSource) return refuse('source_unavailable')
        const statement = current.statement, target = statement.target
        const preparedDocument = target.kind === 'document' ? await requireFinanceNativePreparedDocument(context, target) : null
        const document = preparedDocument ?? await assertLegalTarget(context, target)
        if (preparedDocument) await dependencies.recheckDocumentSources?.(context, preparedDocument.preparedCommand)
        if (isSmtpLegalSource(current.evidence)) {
          await (dependencies.smtp ?? refuse('unsupported')).fenceSmtpReceiptEvidence(context, current.evidence, current.statement)
        } else await dependencies.fenceOriginalSource(context, current.evidence)
        await prepared.consume(context.tx, context.actor)
        const previous = await loadLegalFacts(context.tx, context.ledgerId, target)
        const attempts = statement.kind === 'availability'
          ? await loadLegalAttemptFacts(context.tx, context.ledgerId, statement.attemptId) : previous
        const revision = validateLegalAttempt(attempts, statement, current.expectedAttemptRevision)
        const [clock] = await context.tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS now`
        if (!clock) return refuse('source_unavailable')
        const now = clock.now
        const occurred = statement.kind === 'responsibility' ? null : statement.occurredAt
        if (occurred && new Date(occurred) > now) return refuse('evidence_mismatch')
        if (statement.kind === 'availability') {
          if (!document || !dependencies.requireFrozenArtifact) return refuse('artifact_unavailable')
          if (statement.recipient.economicDebtorHash !== financeNativeHash(document.row.economicDebtor))
            return refuse('evidence_mismatch')
          await dependencies.requireFrozenArtifact(context, document.row.id, statement.artifact)
        }
        if (statement.kind === 'responsibility') {
          const subject = financeNativeAttribution(context.actor)
          if (context.actor.actor.actorType !== 'user' || subject.agentId || subject.humanSubject !== statement.subject)
            return refuse('unsupported')
          if (document && (document.issue.issuer.issuingCountryCode !== 'CZ'
            || document.issue.facts.accountingResponsibilityReference !== statement.referenceId)) return refuse('evidence_mismatch')
          if (previous.some(f => f.statement.kind === 'responsibility' && f.statement.referenceId === statement.referenceId
            && f.statement.role === statement.role)) return refuse('unsupported')
        }
        if (statement.kind === 'retention') {
          if (!document || statement.retainThrough && statement.retainThrough < document.evidence.minimumRetainThrough)
            return refuse('evidence_mismatch')
          if (statement.reason === 'unpaid_cz_claim' || statement.reason === 'cz_claim_settled') {
            if (document.issue.issuer.issuingCountryCode !== 'CZ') return refuse('unsupported')
            const related = previous.filter(f => f.statement.kind === 'retention'
              && f.statement.claimReference === statement.claimReference)
            if (related.some(f => f.statement.kind === 'retention' && (f.statement.reason === 'cz_claim_settled'
              || new Date(f.statement.occurredAt) > new Date(statement.occurredAt)))) return refuse('unsupported')
            if (statement.reason === 'cz_claim_settled' && !related.some(f => f.statement.kind === 'retention'
              && f.statement.reason === 'unpaid_cz_claim')) return refuse('unsupported')
          }
        }
        const id = randomUUID()
        return { resultId: id, apply: async () => {
          await prepared!.consume(context.tx, context.actor)
          if (!isSmtpLegalSource(current.evidence)) await retainBytes(context.tx, current.evidence.attachmentId, 'ticket', current.evidence.source.id,
            current.evidence.sha256, prepared!.bytes)
          await context.tx.financeNativeLegalRecord.create({ data: { id, ledgerId: context.ledgerId,
            documentId: target.kind === 'document' ? target.documentId : target.kind === 'credit_preparation' ? target.originalInvoiceId : null,
            draftId: target.kind === 'draft' ? target.draftId : null,
            draftRevision: target.kind === 'draft' ? target.revision : null,
            targetHash: financeNativeHash(target), recordKind: statement.kind,
            attemptId: statement.kind === 'availability' ? statement.attemptId : null, attemptRevision: revision,
            statement: statement as Prisma.InputJsonValue, source: current.evidence as Prisma.InputJsonValue,
            sourceAttachmentId: current.evidence.attachmentId, operationId: context.operationId } })
        } }
      } }, runtime, approval)
  } finally { await access.recheckDelivery(db) }
}
