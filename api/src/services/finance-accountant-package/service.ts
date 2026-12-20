import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FileService } from '@nessie/runtime'
import { accountantPeriod, type AccountantPackageModel } from '@nessie/schemas/finance-cash-reports'
import { cashBusinessDate } from '@nessie/schemas/finance-cash'
import { prepareReceivableExport } from '../finance-cash-reports/sections.js'
import { readBankStatementOriginal } from '../finance-cash/statement-read.js'
import { readCashReceiptOriginal } from '../finance-cash/receipts.js'
import { cashOriginalSha256 } from '../finance-cash/original.js'
import {
  financeBookKeyWhere,
  resolveFinanceEntityKey,
  type FinanceEntityRef,
} from '../finance-entities/scope.js'
import type { ArtifactSourceDeps } from '../finance-native-artifacts/source.js'
import { collectDocumentFiles } from './document-files.js'
import { collectPeriodFiles } from './period-evidence.js'
import { collectCash } from './cash.js'
import { collectJournal, collectNativeDocuments } from './ledgers.js'
import { emptyEvidence } from './evidence.js'
import { stagePayrollPapers } from './payroll.js'
import type { EmployeeAccess } from '../finance-employee/access.js'
import type { AddMember } from './spool.js'
import { accountantOriginalIndex, renderAccountantPackage } from './archive.js'

/** Caller protects cash view and export creation through delivery. Every original is located by its scoped parent. */
export async function downloadAccountantPackage(db: PrismaClient, actor: AuthorizedActionContext,
  files: FileService | null | undefined,
  model: AccountantPackageModel, month: string, clients: () => ArtifactSourceDeps['clients'], add: AddMember,
  prepareOwn?: () => Promise<EmployeeAccess>, entityRef?: FinanceEntityRef) {
  const baseScope = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }
  const resolved = await resolveFinanceEntityKey(db, baseScope, entityRef?.entityId ?? entityRef?.entityKey)
  const scope = { ...baseScope, entityKey: resolved.entityKey, entityId: resolved.entityId }
  const resolvedRef: FinanceEntityRef = {
    ...(resolved.entityId ? { entityId: resolved.entityId } : {}),
    entityKey: resolved.entityKey,
  }
  const period = accountantPeriod(month)
  const included = new Set(model.parts.map(part => part.source))
  const documentsIncluded = included.has('invoices') || included.has('credits')
  const native = documentsIncluded ? await prepareReceivableExport(db, actor) : null
  try {
    const { data, cashBookId } = await db.$transaction(async tx => {
      const book = await tx.financeCashBook.findUnique({ where: financeBookKeyWhere(scope),
        select: { id: true, currency: true, reportingTimezone: true } })
      const now = new Date()
      const result = emptyEvidence(scope, period, now, book?.reportingTimezone ?? 'UTC')
      if (cashBusinessDate(now, result.timezone) <= period.until) result.gaps.push({ source: 'period', reason: 'month_not_finished' })
      if (book) await collectCash(tx, book, result, included)
      else for (const source of ['accounts', 'movements', 'receipts', 'statements', 'bankLines', 'payables'] as const)
        result.gaps.push({ source, reason: 'no_cash_book' })
      if (included.has('journal') || included.has('trialBalance')) await collectJournal(tx, result, included)
      for (const access of native ?? []) await access.consume(tx)
      if (documentsIncluded) await collectNativeDocuments(tx, result, Boolean(native), included)
      return { data: result, cashBookId: book?.id ?? null }
    }, { isolationLevel: 'RepeatableRead', timeout: 30000 })
    const originals = accountantOriginalIndex(add)
    const documents = await collectDocumentFiles(db, actor, model, data, clients, originals.stage)
    const linked = model.originals
      ? await collectPeriodFiles(db, actor, month, originals.stage, { bookId: cashBookId, entityRef: resolvedRef })
      : undefined
    if (linked?.unavailable) data.gaps.push({ source: 'period', reason: 'period_evidence_unavailable' })
    const payroll = prepareOwn ? await stagePayrollPapers(db, actor, { month }, prepareOwn, add, resolvedRef) : null
    await renderAccountantPackage(model, data, async original => {
      try {
        if (original.source === 'statements') {
          const entry = await readBankStatementOriginal(db, scope, original.id, files)
          return entry.contentHash === original.hash ? entry.original : null
        }
        const entry = await readCashReceiptOriginal(db, scope, original.id, files)
        return entry.mime === original.mime && cashOriginalSha256(entry.original) === original.hash
          ? entry.original : null
      } catch { return null }
    }, add, originals.entries, Boolean(payroll))
    return async () => {
      for (const access of native ?? []) await access.recheckDelivery(db)
      await documents.recheck()
      await linked?.recheck()
      await payroll?.recheck()
    }
  } finally {
    for (const access of native ?? []) await access.recheckDelivery(db)
  }
}
