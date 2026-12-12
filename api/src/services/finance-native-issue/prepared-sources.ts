import type { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { FinanceDraftContentSchema, FinanceDraftReferenceObservationSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { FinanceNativeInvoicePrepareSchema } from '@nessie/schemas/finance-native-legal'
import type { CrmProfileDeps } from '../comms/crm-records/access.js'
import { prepareFinanceNativeAccess, type FinanceNativeRuntime } from '../finance-native-access.js'
import { requireFinanceDraftAccess } from '../finance-drafts/access.js'
import { financeDraftFields } from '../finance-drafts/content.js'
import { financeDraftHash } from '../finance-drafts/receipts.js'
import { financeNativeHash, requireFinanceNativeIssuerVersion, type FinanceNativeTransaction } from '../finance-native-core/index.js'
import type { FinanceNativePreparedCommand } from '../finance-native-legal/preparation.js'
import { freezeFinanceNativeIntent } from '../finance-native-core/commitment.js'
import { canonicalFinanceCrmEndpoint } from '../finance-clients/namespace.js'
import { fenceFinanceNativeInvoiceSources, prepareFinanceNativeInvoiceSources } from './sources.js'
import { refuseFinanceNativeIssue as refuse } from './errors.js'

type SourceScope = { organizationId: string; teamId: string }
const immutableDraft = async (tx: Prisma.TransactionClient, scope: SourceScope,
  command: FinanceNativePreparedCommand) => {
  if (command.issuer.organizationId !== scope.organizationId || command.issuer.teamId !== scope.teamId)
    return refuse('source_not_found')
  let invoice
  if ('draftId' in command) invoice = command
  else {
    const original = await tx.financeNativeDocument.findFirst({ where: { id: command.originalInvoiceId,
      ledgerId: command.ledgerId, kind: 'invoice', legalFinalization: { isNot: null } },
      include: { legalPreparation: true } })
    if (!original?.legalPreparation) return refuse('source_not_found')
    invoice = FinanceNativeInvoicePrepareSchema.parse(original.legalPreparation.command)
  }
  const event = await tx.financeDraftEvent.findFirst({ where: { ...scope, draftId: invoice.draftId,
    revision: invoice.expectedDraftRevision, contentHash: invoice.expectedDraftHash } })
  if (!event || financeDraftHash(event.content) !== invoice.expectedDraftHash) return refuse('source_changed')
  const saved = z.object({ content: FinanceDraftContentSchema,
    referenceObservations: FinanceDraftReferenceObservationSchema.array() }).parse(event.content)
  return saved
}

export async function capturePreparedSources(db: PrismaClient, actor: AuthorizedActionContext,
  command: FinanceNativePreparedCommand, crm: CrmProfileDeps, authority?: FinanceNativeRuntime) {
  const access = await prepareFinanceNativeAccess(db, actor, {
    resourceType: 'draftId' in command ? 'finance_invoice' : 'finance_credit', action: 'create' }, authority)
  const current = await access.consume(db)
  await requireFinanceDraftAccess(db, current)
  if (!await db.financeNativeLedger.findFirst({ where: { id: command.ledgerId,
    organizationId: access.organizationId, teamId: access.teamId } })) return refuse('source_not_found')
  const saved = await immutableDraft(db, { organizationId: access.organizationId, teamId: access.teamId }, command)
  const expiresAt = Date.now() + 15000
  const sources = await prepareFinanceNativeInvoiceSources(db, current, { saved }, crm)
  await access.recheckDelivery(db)
  return freezeFinanceNativeIntent({ sources, commandHash: financeNativeHash(command),
    savedHash: financeNativeHash(saved), expiresAt })
}

export async function fencePreparedDraft(context: FinanceNativeTransaction) {
  await context.tx.$executeRaw`SELECT finance_native_lock_policy(${context.organizationId}::uuid, 'finance_draft', 'view')`
  await requireFinanceDraftAccess(context.tx, context.actor)
}

export function requireStableCommercialFields(content: z.infer<typeof FinanceDraftContentSchema>) {
  // DeepCRM has no transaction-scoped field authorization. Only human-entered or retained file values can be frozen.
  if (financeDraftFields(content).some(({ field }) => field.source.kind === 'crm')) return refuse('sources_unavailable')
}

export async function recheckPreparedSources(context: FinanceNativeTransaction, command: FinanceNativePreparedCommand,
  crm: CrmProfileDeps, captured: Awaited<ReturnType<typeof capturePreparedSources>>) {
  if (captured.commandHash !== financeNativeHash(command)
    || captured.sources.endpoint !== canonicalFinanceCrmEndpoint(crm.deepCrm.mcpUrl)) return refuse('source_changed')
  await fencePreparedDraft(context)
  await requireFinanceNativeIssuerVersion(context, command.issuer)
  const saved = await immutableDraft(context.tx,
    { organizationId: context.organizationId, teamId: context.teamId }, command)
  if (financeNativeHash(saved) !== captured.savedHash) return refuse('source_changed')
  requireStableCommercialFields(saved.content)
  await fenceFinanceNativeInvoiceSources(context.tx, captured.sources)
  if (Date.now() >= captured.expiresAt) return refuse('source_changed')
}
