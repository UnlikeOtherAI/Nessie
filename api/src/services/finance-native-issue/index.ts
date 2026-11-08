import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceNativeInvoiceCommitSchema, type FinanceNativeInvoiceCommit } from '@nessie/schemas/finance-native-operations'
import { prepareFinanceNativeAccess, type FinanceNativeRuntime } from '../finance-native-access.js'
import { executeFinanceNativeMutation, financeNativeInputCommitment, financeNativeRuleContext,
  prepareFinanceNativeIssueEvidence, FinanceNativeCoreError, type FinanceNativeWriter } from '../finance-native-core/index.js'
import { freezeFinanceNativeIntent } from '../finance-native-core/commitment.js'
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
type Prepared = { ok: true; snapshot: FinanceNativeIssueSnapshot; sources: FinanceNativeInvoiceSources }
  | { ok: false; error: unknown }
const prepareSources = async (
  db: PrismaClient, source: AuthorizedActionContext,
  command: FinanceNativeInvoiceCommit, runtime?: FinanceNativeIssueRuntime,
): Promise<Extract<Prepared, { ok: true }>> => {
  const access = await prepareFinanceNativeAccess(db, source,
    { resourceType: 'finance_invoice', action: 'create' }, runtime?.authority)
  await access.recheckDelivery(db)
  try {
    const actor = await access.consume(db)
    await requireFinanceDraftAccess(db, actor)
    if (!runtime?.crm || runtime.crm.prisma !== db) return refuse('sources_unavailable')
    const snapshot = await readFinanceNativeIssueSnapshot(db, access, command)
    const sources = await prepareFinanceNativeInvoiceSources(db, actor, snapshot, runtime.crm)
    await requireFinanceDraftAccess(db, actor)
    await access.recheckDelivery(db)
    return { ok: true, snapshot, sources }
  } catch (error) { await access.recheckDelivery(db); return translateFinanceNativeIssueSourceError(error) }
}
const writerFor = (prepared?: Prepared): FinanceNativeWriter<FinanceNativeInvoiceCommit> => ({
  action: 'invoice.issue', schema: FinanceNativeInvoiceCommitSchema,
  prepare: async (context, command) => {
    if (!prepared) throw new SourcePreparationNeeded()
    if (!prepared.ok) throw prepared.error
    try {
      await requireFinanceDraftAccess(context.tx, context.actor)
      const snapshot = await readFinanceNativeIssueSnapshot(context.tx, context, command)
      if (!same(snapshot, prepared.snapshot)) return refuse('source_changed')
      await fenceFinanceNativeInvoiceSources(context.tx, prepared.sources)
      await requireFinanceDraftAccess(context.tx, context.actor)
      // Actual kernel-owned operation context; no fabricated human receipt or review UUID.
      await prepareFinanceNativeIssueEvidence(context, randomUUID(), {
        contractVersion: 1, context: financeNativeRuleContext(context),
        issuer: snapshot.issuer.configuration, draft: snapshot.saved.content, calculation: snapshot.saved.preview,
        facts: command.facts, numbering: { seriesId: snapshot.series.id,
          issuerId: snapshot.series.issuerId, policy: snapshot.series.numberingPolicy },
      })
      // Accepted country content is preparation only. The pinned base has no admitted availability,
      // durable retention/correction/artifact chain or serialized provider/file ACL fence.
      // Refuse before an operation, number, document, association or event is inserted.
      return refuse('legal_issue_unavailable')
    } catch (error) { return translateFinanceNativeIssueSourceError(error) }
  },
})

/** Strict original attempt through the real kernel. New legal issue remains unavailable at this base. */
export const issueFinanceNativeInvoice = async (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeIssueRuntime) => {
  const command = freezeFinanceNativeIntent(FinanceNativeInvoiceCommitSchema.parse(input))
  try { return await executeFinanceNativeMutation(db, actor, command, writerFor(), runtime?.authority) }
  catch (error) { if (!(error instanceof SourcePreparationNeeded)) throw error }
  // Replay/collision has already been checked without CRM/file/draft I/O. Source failure is deferred
  // into the next kernel attempt, where any concurrently committed matching receipt still wins.
  let prepared: Prepared
  try { prepared = await prepareSources(db, actor, command, runtime) }
  catch (error) { prepared = { ok: false, error } }
  return executeFinanceNativeMutation(db, actor, command, writerFor(prepared), runtime?.authority)
}

/** Review data only: no number reservation, native operation, rule evidence or customer issue is created. */
export const prepareFinanceNativeInvoice = async (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeIssueRuntime) => {
  const command = freezeFinanceNativeIntent(FinanceNativeInvoiceCommitSchema.parse(input))
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_invoice', action: 'create' }, runtime?.authority)
  await access.recheckDelivery(db)
  try {
    const prepared = await prepareSources(db, actor, command, runtime)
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
      inputHash: financeNativeInputCommitment('invoice.issue', command), draft: snapshot.saved.content,
      calculation: snapshot.saved.preview, issuer: snapshot.issuer, series: snapshot.series,
      countryEvaluation: 'requires_native_operation', issueReadiness: 'unavailable',
      customerAvailability: 'not_evidenced', blockers: [...FINANCE_NATIVE_ISSUE_BLOCKERS] })
    await access.recheckDelivery(db)
    return result
  } catch (error) { await access.recheckDelivery(db); return translateFinanceNativeIssueSourceError(error) }
}

/** Route/worker application DI. All authority remains on each original actor, never on this factory. */
export const createFinanceNativeIssueService = (crm: CrmProfileDeps) => ({
  issue: (actor: AuthorizedActionContext, input: unknown, authority?: FinanceNativeRuntime) =>
    issueFinanceNativeInvoice(crm.prisma, actor, input, { crm, authority }),
  prepare: (actor: AuthorizedActionContext, input: unknown, authority?: FinanceNativeRuntime) =>
    prepareFinanceNativeInvoice(crm.prisma, actor, input, { crm, authority }),
})
