import { isCreditsExhaustedError, isLedgerEndpoint, renderReceiptScanJpeg } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceReceiptScanSchema, isFinanceReceiptXml } from '@nessie/schemas/finance-cash'
import { FinanceNativeAccessError } from '../finance-native-access.js'
import { prepareCashActions } from './command-book.js'
import { readReceiptSource, receiptReadPlan, resolveReceiptModel, type ReceiptSuggestionDeps } from './receipt-reading.js'
import { FinanceCashError, receiptBytes } from './values.js'

/** Read a not-yet-saved receipt on explicit request. Only reviewed fields and the original are later submitted. */
export async function scanCashReceipt(deps: ReceiptSuggestionDeps, actor: AuthorizedActionContext,
  source: Parameters<typeof receiptBytes>[0]) {
  const accesses = await prepareCashActions(deps.prisma, actor, ['view', 'edit'])
  return scanReceiptOriginal(deps, actor, source, async () => {
    for (const access of accesses) await access.recheckDelivery(deps.prisma)
  })
}

/** Both receipt intake surfaces keep their own grants around every disclosure. */
export async function scanReceiptOriginal(deps: ReceiptSuggestionDeps, actor: AuthorizedActionContext,
  source: Parameters<typeof receiptBytes>[0], checkAccess: () => Promise<void>) {
  if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId || actor.actionContext.agentId)
    throw new FinanceNativeAccessError('person_required')
  await checkAccess()
  if (!actor.tenant.teamId) throw new FinanceNativeAccessError('scope_not_found')
  const scope = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId }
  if (isFinanceReceiptXml(source.mime)) throw new FinanceCashError('receipt_file')
  const bytes = receiptBytes(source)
  const model = await resolveReceiptModel(deps.prisma, deps.config, scope)
  const recheck = async () => {
    await checkAccess()
    const current = await resolveReceiptModel(deps.prisma, deps.config, scope)
    if (JSON.stringify(current) !== JSON.stringify(model)) throw new FinanceCashError('conflict')
  }
  try {
    if (!model || isLedgerEndpoint(deps.config.baseUrl) && !(actor.actionContext.uoaIdentity && deps.ledgerIdentity))
      return { ...scope, facts: null }
    const mime = source.mime === 'application/pdf' ? source.mime : 'image/jpeg'
    const plan = await receiptReadPlan(deps, actor, model, mime)
    if (!plan) return { ...scope, facts: null }
    const original = mime === 'application/pdf' ? bytes : await renderReceiptScanJpeg(bytes)
    const reading = await readReceiptSource(deps, actor, scope, model, plan, original,
      actor.actionContext.requestId, 'finance-receipt-scan', { description: '', supplier: null, categories: [] }, recheck)
    return FinanceReceiptScanSchema.parse({ ...scope,
      facts: reading.read && { ...reading.read, vatAmount: reading.vatAmount ?? null } })
  } catch (error) {
    if (isCreditsExhaustedError(error)) throw new FinanceCashError('receipt_credits')
    throw error
  } finally { await recheck() }
}
