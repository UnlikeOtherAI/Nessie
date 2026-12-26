import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FinanceCashQuery } from '@nessie/schemas/finance-cash'
import { FinanceCashRecoveryCapabilitySchema, FinanceCashRecoveryReferenceSchema, FinanceCashRecoveryResultSchema,
  type FinanceCashRecoveryReference } from '@nessie/schemas/finance-cash-recovery'
import { protectFrozenCashReportSources } from '../finance-cash-reports/service.js'
import { FinanceNativeAccessError, isFinanceNativePermissionRefusal,
  prepareFinanceNativeAccess, requireFinanceNativeSourceDelivery } from '../finance-native-access.js'
import { readFinancePayables } from '../finance-payables/service.js'
import { readFinanceReporting } from '../finance-reporting/service.js'
import { checkFinanceCashRecoveryPolicy } from '../policy.js'
import { readCashClassification } from './classification-read.js'
import { readCashReceipt } from './receipts.js'
import { readFinanceCash } from './service.js'
import { FinanceCashError } from './values.js'
import { financeBookKeyWhere, financeBookScope, type FinanceEntityRef } from '../finance-entities/scope.js'

type Target = FinanceCashRecoveryReference['target']
type Scope = { organizationId: string; teamId: string; entityKey: string }
type Register = (check: () => Promise<void>) => void
const missing = (): never => { throw new FinanceCashError('not_found') }
const inaccessible = (error: unknown) => isFinanceNativePermissionRefusal(error)
  || error instanceof FinanceNativeAccessError && error.reason === 'scope_not_found'
  || error instanceof FinanceCashError && error.code === 'not_found'

async function prepareRecovery(db: PrismaClient, actor: AuthorizedActionContext) {
  requireFinanceNativeSourceDelivery(actor)
  const cash = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action: 'view' })
  const check = async () => {
    const admitted = await cash.consume(db)
    if (!(await checkFinanceCashRecoveryPolicy(db, admitted)).allowed) missing()
  }
  await check()
  return { scope: { organizationId: cash.organizationId, teamId: cash.teamId }, check }
}

export async function readFinanceCashRecoveryCapability(db: PrismaClient, actor: AuthorizedActionContext) {
  try {
    const { scope, check } = await prepareRecovery(db, actor)
    await check()
    return FinanceCashRecoveryCapabilitySchema.parse({ ...scope, available: true })
  } catch (error) {
    if (!inaccessible(error)) throw error
    return FinanceCashRecoveryCapabilitySchema.parse({ organizationId: actor.tenant.organizationId,
      teamId: actor.tenant.teamId, available: false })
  }
}

function targetQuery(target: Target): Partial<FinanceCashQuery> | undefined {
  const id = target.id
  switch (target.kind) {
    case 'account': return { area: 'accounts', accountId: id }
    case 'entry': return { area: 'transactions', entryId: id }
    case 'bankLine': return { area: 'reconciliation', lineId: id }
    case 'statement': return { area: 'reconciliation', statementView: 'statements', statementId: id }
    case 'schedule': return { area: 'schedules', scheduleId: id }
    case 'template': return { area: 'templates', templateId: id }
  }
}

async function requireTarget(db: PrismaClient, actor: AuthorizedActionContext,
  scope: Scope, bookId: string, target: Target) {
  const { id, kind } = target
  const entityRef = { entityKey: scope.entityKey }
  if (kind === 'receipt') {
    await readCashReceipt(db, scope, id, 1, { write: false, post: false, void: false, link: false })
    return
  }
  if (kind === 'bill' || kind === 'supplier') {
    const supplierId = kind === 'bill' ? target.supplierId : id
    const page = await readFinancePayables(db, actor, { supplierId, billId: kind === 'bill' ? id : undefined, page: 1 },
      entityRef)
    if (kind === 'bill' && page.selectedBill?.id !== id) missing()
    return
  }
  if (kind === 'label') {
    const page = await readCashClassification(db, actor, undefined, undefined, entityRef)
    if (!('labels' in page) || !page.labels.some(label => label.id === id)) missing()
    return
  }
  if (kind === 'rate') {
    const page = await readFinanceReporting(db, actor, { page: 1 }, id, entityRef)
    if (!page.rates.some(rate => rate.record.id === id)) missing()
    return
  }
  if (kind === 'settings') {
    if (id !== bookId) missing()
    return
  }
  const query = targetQuery(target)
  if (!query?.area) return missing()
  const result = await readFinanceCash(db, actor, { page: 1, search: '', ...query, area: query.area }, entityRef)
  if (result.selectedEntry?.id !== id && !result.rows.some(row => row.id === id)) missing()
}

/** A read-only, exact-key receipt. Keep ambiguous and untyped legacy receipts opaque. */
export async function readFinanceCashSuccessorOperation(db: PrismaClient, actor: AuthorizedActionContext,
  key: string, beforeRelease?: Register, entityRef?: FinanceEntityRef) {
  try {
    const { scope, check } = await prepareRecovery(db, actor)
    const bookScope = await financeBookScope(db, scope, entityRef?.entityId ?? entityRef?.entityKey)
    const book = await db.financeCashBook.findUnique({
      where: financeBookKeyWhere(bookScope), select: { id: true },
    })
    if (!book) return missing()
    const [mutation, exports] = await Promise.all([
      db.financeCashMutation.findUnique({ where: { bookId_key: { bookId: book.id, key } },
        select: { recoveryRef: true, createdAt: true } }),
      db.financeCashReportExport.findMany({ where: { bookId: book.id, commandKey: key },
        select: { id: true, savedAt: true, payload: true }, take: 2 }),
    ])
    if (Number(Boolean(mutation)) + exports.length !== 1) return missing()
    const frozen = exports[0]
    let reference: FinanceCashRecoveryReference
    let at: Date
    let recheckSource: (() => Promise<void>) | undefined
    if (frozen) {
      await protectFrozenCashReportSources(db, bookScope, actor, frozen.payload, recheck => { recheckSource = recheck })
      reference = { action: 'report.export', target: { kind: 'report', id: frozen.id } }
      at = frozen.savedAt
    } else {
      const typed = FinanceCashRecoveryReferenceSchema.safeParse(mutation?.recoveryRef)
      if (!mutation || !typed.success) return missing()
      reference = typed.data
      at = mutation.createdAt
      recheckSource = () => requireTarget(db, actor, bookScope, book.id, typed.data.target)
    }
    const recheck = async () => {
      try {
        await check()
        await recheckSource?.()
        await check()
      } catch (error) {
        if (inaccessible(error)) missing()
        throw error
      }
    }
    await recheck()
    // Re-evaluate the same selected-team grant and source after any transport audit write.
    beforeRelease?.(recheck)
    return FinanceCashRecoveryResultSchema.parse({ ...scope, key, committedAt: at.toISOString(), effect: reference })
  } catch (error) {
    if (inaccessible(error)) return missing()
    throw error
  }
}
