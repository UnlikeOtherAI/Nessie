import { fencePreparedDraft, requireStableCommercialFields } from './prepared-sources.js'
import { persistNumberedFinanceInvoice } from './document.js'
import { requireFinanceNativeLegalPreparation } from '../finance-native-legal/admission.js'
import { fenceFinanceLegalOriginal } from '../finance-native-legal/custody.js'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, FinanceNativeMutationResult, FinanceNativeReceipt } from '@nessie/schemas'
import { FinanceNativeInvoiceCommitSchema, type FinanceNativeInvoiceCommit } from '@nessie/schemas/finance-native-operations'
import { prepareFinanceNativeAccess, type FinanceNativeRuntime } from '../finance-native-access.js'
import { executeFinanceNativeMutation, financeNativeInputCommitment, financeNativeRuleContext,
  prepareFinanceNativeIssueEvidence, FinanceNativeCoreError, type FinanceNativeWriter } from '../finance-native-core/index.js'
import { freezeFinanceNativeIntent } from '../finance-native-core/commitment.js'
import { isPairedFinanceHuman } from '../finance-paired-access.js'
import type { FinanceProposalCommit } from '../finance-proposals.js'
import { lockFinanceNativeLedger } from '../finance-native-core/transaction.js'
import { requireFinanceDraftAccess } from '../finance-drafts/access.js'
import { lockFinanceDraftTeam } from '../finance-drafts/receipts.js'
import type { CrmProfileDeps } from '../comms/crm-records/access.js'
import { FinanceNativeIssuePreparationSchema, FINANCE_NATIVE_ISSUE_BLOCKERS,
  type FinanceNativeIssueRuntime } from './contracts.js'
import { refuseFinanceNativeIssue as refuse } from './errors.js'
import { readFinanceNativeIssueSnapshot, sameFinanceNativeIssueValue as same,
  type FinanceNativeIssueSnapshot } from './snapshot.js'
import { prepareFinanceNativeInvoiceSources, fenceFinanceNativeInvoiceSources, recheckFinanceNativeInvoiceFiles,
  translateFinanceNativeIssueSourceError, type FinanceNativeInvoiceSources } from './sources.js'

export { FinanceNativeIssuePreparationSchema, FINANCE_NATIVE_ISSUE_BLOCKERS } from './contracts.js'
export type { FinanceNativeIssueRuntime, FinanceNativeIssuePreparation } from './contracts.js'
export { FinanceNativeIssueError } from './errors.js'
export type { FinanceNativeIssueReason } from './errors.js'

// This private control exception rolls back an empty transaction. Only the real kernel checks key/replay.
class SourcePreparationNeeded extends FinanceNativeCoreError {
  constructor() { super('rules_refused') }
}
type Prepared = { ok: true; expiresAt: number;
  snapshot: FinanceNativeIssueSnapshot; sources: FinanceNativeInvoiceSources }
  | { ok: false; error: unknown }
const prepareSources = async (
  db: PrismaClient, source: AuthorizedActionContext,
  command: FinanceNativeInvoiceCommit, runtime?: FinanceNativeIssueRuntime,
  review = false,
): Promise<Extract<Prepared, { ok: true }>> => {
  const access = await prepareFinanceNativeAccess(db, source,
    { resourceType: 'finance_invoice', action: review && isPairedFinanceHuman(source) ? 'view' : 'create' }, runtime?.authority)
  await access.recheckDelivery(db)
  try {
    const actor = await access.consume(db)
    await requireFinanceDraftAccess(db, actor)
    if (!runtime?.crm || runtime.crm.prisma !== db) return refuse('sources_unavailable')
    const snapshot = await readFinanceNativeIssueSnapshot(db, access, command)
    const expiresAt = Date.now() + 15000
    const sources = await prepareFinanceNativeInvoiceSources(db, actor, snapshot, runtime.crm)
    await requireFinanceDraftAccess(db, actor)
    await access.recheckDelivery(db)
    return { ok: true, snapshot, sources: freezeFinanceNativeIntent(sources), expiresAt }
  } catch (error) { await access.recheckDelivery(db); return translateFinanceNativeIssueSourceError(error) }
}
const writerFor = (db: PrismaClient, runtime?: FinanceNativeIssueRuntime, prepared?: Prepared,
  reviewOnly = false): FinanceNativeWriter<FinanceNativeInvoiceCommit> => ({
  action: 'invoice.prepare', schema: FinanceNativeInvoiceCommitSchema,
  prepare: async (context, command) => {
    if (!prepared) throw new SourcePreparationNeeded()
    if (!prepared.ok) throw prepared.error
    try {
      await fencePreparedDraft(context)
      const snapshot = await readFinanceNativeIssueSnapshot(context.tx, context, command)
      if (!same(snapshot, prepared.snapshot)) return refuse('source_changed')
      requireStableCommercialFields(snapshot.saved.content)
      await fenceFinanceNativeInvoiceSources(context.tx, prepared.sources)
      await requireFinanceDraftAccess(context.tx, context.actor)
      // Actual kernel-owned operation context; no fabricated human receipt or review UUID.
      const documentId = randomUUID()
      const evidence = await prepareFinanceNativeIssueEvidence(context, documentId, {
        contractVersion: 1, context: financeNativeRuleContext(context),
        issuer: snapshot.issuer.configuration, draft: snapshot.saved.content, calculation: snapshot.saved.preview,
        facts: command.facts, numbering: { seriesId: snapshot.series.id,
          issuerId: snapshot.series.issuerId, policy: snapshot.series.numberingPolicy },
      })
      await requireFinanceNativeLegalPreparation(context, { kind: 'draft', draftId: command.draftId,
        revision: command.expectedDraftRevision, contentHash: command.expectedDraftHash }, command.facts,
        { fenceOriginalSource: async (tx, source) => { await fenceFinanceLegalOriginal(tx, source) } })
      if (Date.now() >= prepared.expiresAt) return refuse('source_changed')
      if (reviewOnly) return refuse('legal_issue_unavailable')
      return { resultId: documentId,
        apply: () => persistNumberedFinanceInvoice(db, context, command, evidence, runtime?.files) }
    } catch (error) { return translateFinanceNativeIssueSourceError(error) }
  },
})

/** Number, freeze and retain the reviewed draft in one transaction. */
const submit = async (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeIssueRuntime, reviewOnly = false,
  approval?: FinanceProposalCommit<FinanceNativeReceipt>) => {
  const command = freezeFinanceNativeIntent(FinanceNativeInvoiceCommitSchema.parse(input))
  try {
    return await executeFinanceNativeMutation(db, actor, command, writerFor(db, runtime), runtime?.authority, approval)
  }
  catch (error) { if (!(error instanceof SourcePreparationNeeded)) throw error }
  // Replay/collision has already been checked without CRM/file/draft I/O. Source failure is deferred
  // into the next kernel attempt, where any concurrently committed matching receipt still wins.
  let prepared: Prepared
  try { prepared = await prepareSources(db, actor, command, runtime) }
  catch (error) { prepared = { ok: false, error } }
  return executeFinanceNativeMutation(db, actor, command, writerFor(db, runtime, prepared, reviewOnly),
    runtime?.authority, approval)
}

/** Review data only: no number reservation, native operation, rule evidence or customer issue is created. */
export const prepareFinanceNativeInvoice = async (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeIssueRuntime) => {
  const command = freezeFinanceNativeIntent(FinanceNativeInvoiceCommitSchema.parse(input))
  const access = await prepareFinanceNativeAccess(db, actor, {
    resourceType: 'finance_invoice', action: isPairedFinanceHuman(actor) ? 'view' : 'create',
  }, runtime?.authority)
  await access.recheckDelivery(db)
  try {
    const prepared = await prepareSources(db, actor, command, runtime, true)
    const snapshot = await db.$transaction(async tx => {
      await lockFinanceDraftTeam(tx, access.organizationId, access.teamId)
      await lockFinanceNativeLedger(tx, command.ledgerId)
      const current = await access.consume(tx)
      await requireFinanceDraftAccess(tx, current)
      const locked = await readFinanceNativeIssueSnapshot(tx, access, command)
      if (!same(locked, prepared.snapshot)) return refuse('source_changed')
      await fenceFinanceNativeInvoiceSources(tx, prepared.sources)
      await requireFinanceDraftAccess(tx, current)
      await access.consume(tx)
      return locked
    }, { isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 15000 })
    const current = await access.consume(db)
    await requireFinanceDraftAccess(db, current)
    await recheckFinanceNativeInvoiceFiles(db, current, prepared.sources)
    // No provider I/O while locks are held. Re-resolve the original sources for protected review delivery.
    const deliveredSources = await prepareFinanceNativeInvoiceSources(db, current, snapshot, runtime!.crm!)
    if (!same(deliveredSources.files, prepared.sources.files)) return refuse('source_changed')
    await requireFinanceDraftAccess(db, current)
    const result = FinanceNativeIssuePreparationSchema.parse({ kind: 'reviewed_saved_intent', command,
      inputHash: financeNativeInputCommitment('invoice.prepare', command), draft: snapshot.saved.content,
      calculation: snapshot.saved.preview, issuer: snapshot.issuer, series: snapshot.series,
      countryEvaluation: 'requires_native_operation', issueReadiness: 'unavailable',
      customerAvailability: 'not_evidenced', blockers: [...FINANCE_NATIVE_ISSUE_BLOCKERS] })
    await access.recheckDelivery(db)
    return result
  } catch (error) { await access.recheckDelivery(db); return translateFinanceNativeIssueSourceError(error) }
}

export const prepareNumberedFinanceInvoice = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeIssueRuntime, approval?: FinanceProposalCommit<FinanceNativeReceipt>) =>
  submit(db, actor, input, runtime, false, approval)

// Legacy callers submit only a draft. They still receive source and country validation errors.
export async function issueFinanceNativeInvoice(db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeIssueRuntime): Promise<FinanceNativeMutationResult> {
  await submit(db, actor, input, runtime, true)
  return refuse('legal_issue_unavailable')
}
export { capturePreparedSources, recheckPreparedSources } from './prepared-sources.js'

/** Route/worker application DI. All authority remains on each original actor, never on this factory. */
export const createFinanceNativeIssueService = (crm: CrmProfileDeps) => ({
  issue: (actor: AuthorizedActionContext, input: unknown, authority?: FinanceNativeRuntime) =>
    issueFinanceNativeInvoice(crm.prisma, actor, input, { crm, authority }),
  prepare: (actor: AuthorizedActionContext, input: unknown, authority?: FinanceNativeRuntime) =>
    prepareFinanceNativeInvoice(crm.prisma, actor, input, { crm, authority }),
})
