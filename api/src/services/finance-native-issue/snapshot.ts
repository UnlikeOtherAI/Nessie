import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { FinanceDraftContentSchema, FinanceDraftReferenceObservationSchema, FinanceDraftValidationSchema,
  FinanceNativeCalculationSchema, FinanceNativeSeriesSchema } from '@nessie/schemas'
import { FinanceNativeIssuerStateSchema, type FinanceNativeInvoiceCommit } from '@nessie/schemas/finance-native-operations'
import { FINANCE_NATIVE_NUMBERING_POLICY } from '@nessie/schemas/finance-native-rules'
import { financeDraftCalculation } from '../finance-drafts/content.js'
import { financeDraftHash } from '../finance-drafts/receipts.js'
import { canonicalFinanceNativeJson, financeNativeHash, FinanceNativeCoreError } from '../finance-native-core/index.js'
import { freezeFinanceNativeIntent } from '../finance-native-core/commitment.js'
import { refuseFinanceNativeIssue as refuse } from './errors.js'

export const sameFinanceNativeIssueValue = (a: unknown, b: unknown) =>
  canonicalFinanceNativeJson(a) === canonicalFinanceNativeJson(b)
const Saved = z.object({ content: FinanceDraftContentSchema,
  referenceObservations: z.array(FinanceDraftReferenceObservationSchema).min(1).max(3),
  preview: FinanceNativeCalculationSchema, validation: FinanceDraftValidationSchema }).strict()
export type FinanceNativeIssueScope = { organizationId: string; teamId: string }
/** Used before source I/O and again under the core's draft/ledger locks. No source/network calls. */
export const readFinanceNativeIssueSnapshot = async (tx: Prisma.TransactionClient,
  scope: FinanceNativeIssueScope, command: FinanceNativeInvoiceCommit) => {
  if (command.issuer.organizationId !== scope.organizationId || command.issuer.teamId !== scope.teamId)
    throw new FinanceNativeCoreError('scope_not_found')
  const ledger = await tx.financeNativeLedger.findFirst({ where: { id: command.ledgerId,
    organizationId: scope.organizationId, teamId: scope.teamId }, select: { id: true, entityKey: true } })
  if (!ledger) throw new FinanceNativeCoreError('scope_not_found')
  const draft = await tx.financeDraft.findFirst({ where: { id: command.draftId,
    organizationId: scope.organizationId, teamId: scope.teamId,
    revision: command.expectedDraftRevision, deletedAt: null } })
  const event = await tx.financeDraftEvent.findFirst({ where: { draftId: command.draftId,
    organizationId: scope.organizationId, teamId: scope.teamId,
    revision: command.expectedDraftRevision, contentHash: command.expectedDraftHash } })
  if (!draft || !event) throw new FinanceNativeCoreError('stale_draft')
  if (draft.entityKey !== ledger.entityKey) throw new FinanceNativeCoreError('scope_not_found')
  if (financeDraftHash(event.content) !== command.expectedDraftHash) throw new FinanceNativeCoreError('evidence_mismatch')
  const saved = Saved.parse(event.content)
  if (!sameFinanceNativeIssueValue(draft.content, saved.content)
    || !sameFinanceNativeIssueValue(draft.preview, saved.preview)
    || !sameFinanceNativeIssueValue(draft.validation, saved.validation)
    || !sameFinanceNativeIssueValue(draft.referenceObservations, saved.referenceObservations)
    || !sameFinanceNativeIssueValue(financeDraftCalculation(saved.content).preview, saved.preview))
    throw new FinanceNativeCoreError('evidence_mismatch')
  if (saved.content.billTo.reference.organizationId !== scope.organizationId
    || saved.content.billTo.reference.teamId !== scope.teamId) throw new FinanceNativeCoreError('scope_not_found')
  const existing = await tx.financeNativeDocument.findFirst({ where: { ledgerId: command.ledgerId,
    sourceDraftId: command.draftId, kind: 'invoice' }, select: { legalFinalization: { select: { documentId: true } } } })
  if (existing) return refuse(existing.legalFinalization ? 'draft_already_issued' : 'draft_already_prepared')
  const version = await tx.financeNativeIssuerVersion.findFirst({ where: { ledgerId: command.ledgerId,
    issuerId: command.issuer.issuerId }, orderBy: { version: 'desc' } })
  if (!version || version.version !== command.issuer.configurationVersion) throw new FinanceNativeCoreError('stale_issuer')
  const issuer = FinanceNativeIssuerStateSchema.parse({ configuration: version.configuration,
    configurationHash: version.configurationHash, commercialProfile: version.commercialProfile,
    ...(version.appearance !== null && version.appearance !== undefined ? { appearance: version.appearance } : {}),
    operationId: version.operationId, issueReadiness: 'unavailable' })
  if (!sameFinanceNativeIssueValue(issuer.configuration.reference, command.issuer)
    || financeNativeHash(issuer.configuration) !== issuer.configurationHash) throw new FinanceNativeCoreError('evidence_mismatch')
  const row = await tx.financeNativeSeries.findFirst({ where: { ledgerId: command.ledgerId,
    id: command.seriesId, issuerId: command.issuer.issuerId, kind: 'invoice' } })
  if (!row) throw new FinanceNativeCoreError('series_conflict')
  const series = FinanceNativeSeriesSchema.parse({ id: row.id, ledgerId: row.ledgerId, issuerId: row.issuerId,
    kind: row.kind, prefix: row.prefix, firstNumber: row.firstNumber.toString(), nextNumber: row.nextNumber.toString(),
    numberingPolicy: row.numberingPolicy })
  if (!sameFinanceNativeIssueValue(series.numberingPolicy, FINANCE_NATIVE_NUMBERING_POLICY))
    throw new FinanceNativeCoreError('unsupported_numbering')
  return freezeFinanceNativeIntent({ saved, issuer, series })
}
export type FinanceNativeIssueSnapshot = Awaited<ReturnType<typeof readFinanceNativeIssueSnapshot>>
