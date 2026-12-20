import { registerOwnPayrollRoutes } from './finance-own-payroll.js'
import { registerEmployeeReceiptRoutes } from './finance-employee.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { UoaRosterIdentityError, UoaRosterUnavailableError } from '@nessie/team-admin'
import { fileContentDisposition } from '@nessie/runtime'
import { FINANCE_CASH_RECEIPT_DETAIL_HEADER, FINANCE_CASH_RECEIPT_DETAIL_VERSION,
  FinanceCashDuplicateReceiptSchema, FinanceCashQuerySchema, FinanceCashRequestSchema, FinanceCashResultSchema,
  FinanceCashStatementInputSchema } from '@nessie/schemas/finance-cash'
import { sendApiError } from '../lib/api.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { canUseFinanceCashAction, readFinanceCash, saveFinanceCash } from '../services/finance-cash/service.js'
import { readBankStatementOriginal, reviewBankStatement } from '../services/finance-cash/statement-read.js'
import { FinanceCashError } from '../services/finance-cash/values.js'
import { FinanceSupplierConflict } from '../services/finance-cash/suppliers.js'
import { FinanceCashSupplierConflictSchema } from '@nessie/schemas/finance-cash'
import { readCashReceiptMatches } from '../services/finance-cash/receipt-matching.js'
import { readCashReceipt, readCashReceiptOriginal } from '../services/finance-cash/receipts.js'
import { legacyReceiptDetail, omitPrintedDetails } from '../services/finance-cash/receipt-contract.js'
import { registerFinanceReportingRoutes } from './finance-reporting.js'
import { registerFinanceCashReportRoutes } from './finance-cash-reports.js'
import { registerPayrollRoutes } from './finance-payroll.js'
import { registerFinancePayableRoutes } from './finance-payables.js'
import { readCashReportPayables } from '../services/finance-payables/service.js'
import type { RouteDeps } from './types.js'
import { registerFinanceCashClassificationRoutes } from './finance-cash-classification.js'
import { registerFinanceCashEffectRoutes } from './finance-cash-effects.js'
import { registerFinanceCashRecoveryRoutes } from './finance-cash-recovery.js'
import { registerFinanceReceiptProposalRoutes } from './finance-receipt-proposals.js'
import { registerFinanceScheduleProposalRoutes } from './finance-schedule-proposals.js'
import { registerFinanceProposalRoutes } from './finance-proposals.js'
import type { DocumentProposalPort } from '../services/finance-native-proposals/documents.js'
import type { MailProposalPort } from '../services/finance-native-proposals/mail.js'
import { organizationPersonNames } from '../services/organization-person-names.js'
import type { SettlementProposalPort } from '../services/finance-native-proposals/settlement.js'
import type { AssociationProposalPort } from '../services/finance-native-proposals/debt-adjustments.js'
import { registerFinanceReceiptCategoryRoutes } from './finance-cash-receipt-category.js'
import { registerFinanceBankProposalRoutes } from './finance-bank-proposals.js'
import { registerFinanceBankConnections } from './finance-bank-connections.js'
import {
  FinanceEntityError,
  extractFinanceEntityQuery,
  readFinanceEntityRef,
} from '../services/finance-entities/scope.js'

const base = '/api/v1/finance/cash'
const empty = z.object({}).strict()
const receiptParams = z.object({ id: z.string().uuid() }).strict()
const historyQuery = z.object({ page: z.coerce.number().int().min(1).max(1000000).default(1) }).strict()
const receiptReadAccess = [{ resourceType: 'finance_cash', action: 'view' }] as const
const bookScope = (
  tenant: { organizationId: string; teamId?: string | null },
  entityRef?: string,
) => ({
  organizationId: tenant.organizationId,
  teamId: tenant.teamId!,
  ...(entityRef ? { entityId: entityRef } : {}),
})
const entityNotFound = (reply: Parameters<typeof sendApiError>[0], error: unknown) => {
  if (error instanceof FinanceEntityError && error.code === 'not_found') {
    return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
  }
  throw error
}
const readQueryAndEntity = (request: {
  query?: unknown
  headers: Record<string, string | string[] | undefined>
}) => {
  const { entityRef, rest } = extractFinanceEntityQuery(request.query)
  return { entityRef: entityRef ?? readFinanceEntityRef(request), query: rest }
}
export function registerFinanceCashRoutes(app: FastifyInstance, deps: RouteDeps,
  settlement?: () => SettlementProposalPort, lifecycle?: () => DocumentProposalPort, mail?: () => MailProposalPort,
  association?: () => AssociationProposalPort) {
  registerOwnPayrollRoutes(app, deps)
  registerEmployeeReceiptRoutes(app, deps)
  registerFinanceReportingRoutes(app, deps)
  registerFinanceCashReportRoutes(app, deps, readCashReportPayables)
  registerFinancePayableRoutes(app, deps)
  registerPayrollRoutes(app, deps)
  registerFinanceCashClassificationRoutes(app, deps)
  registerFinanceCashEffectRoutes(app, deps)
  registerFinanceCashRecoveryRoutes(app, deps)
  registerFinanceReceiptProposalRoutes(app, deps)
  registerFinanceScheduleProposalRoutes(app, deps)
  registerFinanceProposalRoutes(app, deps, settlement, lifecycle, mail, association)
  registerFinanceReceiptCategoryRoutes(app, deps)
  registerFinanceBankProposalRoutes(app, deps)
  registerFinanceBankConnections(app, deps)
  const run = createFinanceNativeRouteBoundary(deps)
  app.get(base, (request, reply) => run(request, reply, false, async actor => {
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    const query = parse(FinanceCashQuerySchema, rawQuery, reply)
    if (!query) return
    try {
      return await readFinanceCash(deps.prisma, actor, query, entityRef ? { entityId: entityRef } : undefined)
    } catch (error) {
      return entityNotFound(reply, error)
    }
  }))
  app.post(base, { bodyLimit: 14 * 1024 * 1024 }, (request, reply) =>
    run(request, reply, true, async (actor, protect) => {
      const { entityRef, query: rawQuery } = readQueryAndEntity(request)
      if (!parse(empty, rawQuery, reply)) return
      const input = parse(FinanceCashRequestSchema, request.body, reply)
      if (!input) return
      try {
        return FinanceCashResultSchema.parse(
          await saveFinanceCash(
            deps.prisma,
            actor,
            input.key,
            input.command,
            deps.fileService,
            undefined,
            entityRef ? { entityId: entityRef } : undefined,
          ),
        )
      } catch (error) {
        if (error instanceof FinanceEntityError && error.code === 'not_found') {
          return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
        }
        if (error instanceof FinanceCashError && error.code === 'storage_quota') {
          return sendApiError(reply, 507, 'STORAGE_QUOTA_EXCEEDED', 'STORAGE_QUOTA_EXCEEDED')
        }
        if (error instanceof FinanceSupplierConflict && error.supplierId) {
          const supplierId = error.supplierId
          const details = await protect([{ resourceType: 'finance_cash', action: 'view' }], async () =>
            FinanceCashSupplierConflictSchema.parse({ ...bookScope(actor.tenant), supplierId }))
          const code = 'FINANCE_CASH_' + error.code.toUpperCase()
          return sendApiError(reply, 409, code, code, undefined, details)
        }
        if (!(error instanceof FinanceCashError) || error.code !== 'duplicate_receipt' || !error.relatedReceiptId) {
          throw error
        }
        const receiptId = error.relatedReceiptId
        const details = await protect(receiptReadAccess, async () =>
          FinanceCashDuplicateReceiptSchema.parse({ ...bookScope(actor.tenant), receiptId }))
        const code = 'FINANCE_CASH_DUPLICATE_RECEIPT'
        return sendApiError(reply, 409, code, code, undefined, details)
      }
    }))
  app.post(base + '/statements/review', { bodyLimit: 1024 * 1024 }, (request, reply) =>
    run(request, reply, true, async (actor, protect) => {
      const { entityRef, query: rawQuery } = readQueryAndEntity(request)
      if (!parse(empty, rawQuery, reply)) return
      const input = parse(FinanceCashStatementInputSchema, request.body, reply)
      if (!input) return
      try {
        return await protect(receiptReadAccess, () =>
          reviewBankStatement(deps.prisma, bookScope(actor.tenant, entityRef), input))
      } catch (error) {
        return entityNotFound(reply, error)
      }
    }))
  app.get(base + '/statements/:id/original', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    if (!parse(empty, rawQuery, reply)) return
    const params = parse(z.object({ id: z.string().uuid() }).strict(), request.params, reply)
    if (!params) return
    let file: Awaited<ReturnType<typeof readBankStatementOriginal>>
    try {
      file = await protect([{ resourceType: 'finance_cash', action: 'view' }],
        () => readBankStatementOriginal(deps.prisma, bookScope(actor.tenant, entityRef), params.id, deps.fileService))
    } catch (error) {
      return entityNotFound(reply, error)
    }
    reply.type('text/csv; charset=utf-8').header('Content-Disposition', "attachment; filename*=UTF-8''" +
      encodeURIComponent(file.filename).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16)))
    return reply.send(Buffer.from(file.original))
  }))
  app.get(base + '/receipt-matches/:source/:id', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const params = parse(receiptParams.extend({ source: z.enum(['receipt', 'entry']) }), request.params, reply)
    if (!params) return
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    const query = parse(historyQuery, rawQuery, reply)
    if (!query) return
    try {
      return await protect(receiptReadAccess, async () =>
        readCashReceiptMatches(deps.prisma, bookScope(actor.tenant, entityRef), params.source, params.id, query.page))
    } catch (error) {
      return entityNotFound(reply, error)
    }
  }))
  app.get(base + '/receipts/:id', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const params = parse(receiptParams, request.params, reply)
    if (!params) return
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    const query = parse(historyQuery, rawQuery, reply)
    if (!query) return
    const version = request.headers[FINANCE_CASH_RECEIPT_DETAIL_HEADER]
    if (version !== undefined && version !== '2' && version !== FINANCE_CASH_RECEIPT_DETAIL_VERSION) {
      return sendApiError(reply, 400, 'FINANCE_CASH_RECEIPT_CONTRACT_INVALID', 'FINANCE_CASH_RECEIPT_CONTRACT_INVALID')
    }
    try {
      return await protect(receiptReadAccess, async () => {
        const scope = bookScope(actor.tenant, entityRef)
        const [write, post, revoke, link] = await Promise.all([
          canUseFinanceCashAction(deps.prisma, actor, 'edit'), canUseFinanceCashAction(deps.prisma, actor, 'create'),
          canUseFinanceCashAction(deps.prisma, actor, 'revoke'), canUseFinanceCashAction(deps.prisma, actor, 'link'),
        ])
        const detail = await readCashReceipt(deps.prisma, scope, params.id, query.page, {
          write, post, void: revoke, link,
        })
        if (version === undefined) return legacyReceiptDetail(omitPrintedDetails(detail))
        const current = version === '2' ? { ...omitPrintedDetails(detail), contractVersion: 2 as const }
          : { ...detail, contractVersion: 3 as const }
        if (!deps.personDisplays) return current
        const actorIds = [...new Set(detail.history.flatMap(event => event.actorId ? [event.actorId] : []))]
        try {
          const names = await organizationPersonNames(deps.prisma,
            {
              organizationId: scope.organizationId,
              teamId: scope.teamId,
              uoaIdentity: actor.actionContext.uoaIdentity,
            }, deps.personDisplays)(actorIds)
          return { ...current, history: current.history.map(event => {
            const actorName = event.actorId && names.get(event.actorId)
            return actorName ? { ...event, actorName } : event
          }) }
        } catch (error) {
          if (error instanceof UoaRosterIdentityError || error instanceof UoaRosterUnavailableError) return current
          throw error
        }
      })
    } catch (error) {
      return entityNotFound(reply, error)
    }
  }))
  app.get(base + '/receipts/:id/original', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    if (!parse(empty, rawQuery, reply)) return
    const params = parse(receiptParams, request.params, reply)
    if (!params) return
    let file: Awaited<ReturnType<typeof readCashReceiptOriginal>>
    try {
      file = await protect(receiptReadAccess,
        async () => readCashReceiptOriginal(
          deps.prisma, bookScope(actor.tenant, entityRef), params.id, deps.fileService,
        ))
    } catch (error) {
      return entityNotFound(reply, error)
    }
    const filename = Buffer.from(file.filename, 'utf8').toString('utf8')
    reply.type(file.mime).header('Content-Disposition', fileContentDisposition('attachment', filename))
      .header('Content-Security-Policy', "default-src 'none'; sandbox").header('Referrer-Policy', 'no-referrer')
    return reply.send(Buffer.from(file.original))
  }))
}
