import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { FinanceCashResultSchema } from '@nessie/schemas/finance-cash'
import { FinanceConversionPreviewSchema, FinanceConversionRequestSchema, FinanceReportingQuerySchema,
  FinanceReportingRequestSchema } from '@nessie/schemas/finance-reporting'
import { sendApiError } from '../lib/api.js'
import {
  FinanceEntityError,
  extractFinanceEntityQuery,
  readFinanceEntityRef,
} from '../services/finance-entities/scope.js'
import { previewFinanceConversion, readFinanceReporting, saveFinanceReporting } from '../services/finance-reporting/service.js'
import { createFinanceNativeRouteBoundary, financeNativeTransportOutput as output,
  parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

const base = '/api/v1/finance/cash/preferences'
const empty = z.object({}).strict()

const readQueryAndEntity = (request: {
  query?: unknown
  headers: Record<string, string | string[] | undefined>
}) => {
  const { entityRef, rest } = extractFinanceEntityQuery(request.query)
  return { entityRef: entityRef ?? readFinanceEntityRef(request), query: rest }
}

const mapEntityError = (reply: Parameters<typeof sendApiError>[0], error: unknown) => {
  if (error instanceof FinanceEntityError) {
    if (error.code === 'not_found') {
      return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
    }
    if (error.code === 'currency_locked') {
      return sendApiError(
        reply,
        409,
        'FINANCE_ENTITY_CURRENCY_LOCKED',
        'Entity currency cannot be changed after transactions or ledger entries exist',
      )
    }
  }
  throw error
}

export function registerFinanceReportingRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  app.get(base, (request, reply) => run(request, reply, false, async actor => {
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    const query = parse(FinanceReportingQuerySchema, rawQuery, reply)
    if (!query) return
    try {
      return await readFinanceReporting(
        deps.prisma,
        actor,
        query,
        undefined,
        entityRef ? { entityId: entityRef } : undefined,
      )
    } catch (error) { return mapEntityError(reply, error) }
  }))
  app.post(base, (request, reply) => run(request, reply, true, async actor => {
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    if (!parse(empty, rawQuery, reply)) return
    const input = parse(FinanceReportingRequestSchema, request.body, reply)
    if (!input) return
    try {
      const saved = await saveFinanceReporting(
        deps.prisma,
        actor,
        input.key,
        input.command,
        entityRef ? { entityId: entityRef } : undefined,
      )
      return output(FinanceCashResultSchema, saved)
    } catch (error) { return mapEntityError(reply, error) }
  }))
  app.post(base + '/conversion', (request, reply) => run(request, reply, true, async actor => {
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    if (!parse(empty, rawQuery, reply)) return
    const input = parse(FinanceConversionRequestSchema, request.body, reply)
    if (!input) return
    try {
      return output(
        FinanceConversionPreviewSchema,
        await previewFinanceConversion(
          deps.prisma,
          actor,
          input,
          entityRef ? { entityId: entityRef } : undefined,
        ),
      )
    } catch (error) { return mapEntityError(reply, error) }
  }))
}
