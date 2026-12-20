import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { GeneralLedgerCloseQuerySchema, GeneralLedgerHistoryQuerySchema, GeneralLedgerReceiptSchema,
  GeneralLedgerRequestSchema, GeneralLedgerSequenceSchema,
  GeneralLedgerCounterpartsSchema, GeneralLedgerSourcePageQuerySchema, GeneralLedgerSourcePageSchema,
  GeneralLedgerSourceRefSchema } from '@nessie/schemas/finance-general-ledger'
import { sendApiError } from '../lib/api.js'
import { FinanceMoneyError } from '../services/finance-money/index.js'
import { GeneralLedgerError } from '../services/finance-general-ledger/errors.js'
import { listGeneralLedgerProposals } from '../services/finance-general-ledger/proposals.js'
import { readGeneralLedgerCloseReview, readGeneralLedgerHistory, readGeneralLedgerJournal,
  readGeneralLedgerWorkspace } from '../services/finance-general-ledger/read.js'
import { canReadGeneralLedgerCloseSources, generalLedgerCloseSourceAccess, generalLedgerCounterpartAccess,
  generalLedgerSourceAccess, readGeneralLedgerCounterparts, readGeneralLedgerSources }
  from '../services/finance-general-ledger/sources.js'
import { saveGeneralLedger } from '../services/finance-general-ledger/write.js'
import { registerFinanceGeneralLedgerStatementRoutes } from './finance-general-ledger-statements.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import {
  FinanceEntityError,
  extractFinanceEntityQuery,
  readFinanceEntityRef,
} from '../services/finance-entities/scope.js'
import type { RouteDeps } from './types.js'

const base = '/api/v1/finance/general-ledger'
const empty = z.object({}).strict()
const journalParams = z.object({ id: z.string().uuid() }).strict()
const journalQuery = z.object({ throughSequence: GeneralLedgerSequenceSchema.optional() }).strict()
const view = [{ resourceType: 'finance_cash', action: 'view' }] as const
const scope = (
  { organizationId, teamId }: { organizationId: string; teamId?: string | null },
  entityRef?: string,
) => ({
  organizationId,
  teamId: teamId!,
  ...(entityRef ? { entityId: entityRef } : {}),
})
const readQueryAndEntity = (request: {
  query?: unknown
  headers: Record<string, string | string[] | undefined>
}) => {
  const { entityRef, rest } = extractFinanceEntityQuery(request.query)
  return { entityRef: entityRef ?? readFinanceEntityRef(request), query: rest }
}

async function ledgerResponse<T>(reply: FastifyReply, work: () => Promise<T>) {
  try { return await work() }
  catch (error) {
    if (error instanceof FinanceEntityError && error.code === 'not_found') {
      return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
    }
    if (!(error instanceof GeneralLedgerError) && !(error instanceof FinanceMoneyError)) throw error
    const reason = error instanceof GeneralLedgerError ? error.reason : 'invalid'
    const code = 'FINANCE_GL_' + reason.toUpperCase()
    return sendApiError(reply, reason === 'not_found' ? 404 : reason === 'invalid' || reason === 'unbalanced' ? 400 : 409,
      code, code)
  }
}

export function registerGeneralLedgerRoutes(app: FastifyInstance, deps: RouteDeps) {
  registerFinanceGeneralLedgerStatementRoutes(app, deps)
  const run = createFinanceNativeRouteBoundary(deps)
  const db = deps.prisma
  const snapshot = { isolationLevel: 'RepeatableRead' as const, timeout: 15000 }
  app.get(base, (request, reply) => run(request, reply, false, async (actor, protect) => {
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    if (!parse(empty, rawQuery, reply)) return
    return ledgerResponse(reply, () =>
      protect(view, () => readGeneralLedgerWorkspace(db, actor, scope(actor.tenant, entityRef))))
  }))
  app.post(base, (request, reply) => run(request, reply, true, async actor => {
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    const input = parse(GeneralLedgerRequestSchema, request.body, reply)
    if (!input || !parse(empty, rawQuery, reply)) return
    return ledgerResponse(reply, async () =>
      GeneralLedgerReceiptSchema.parse(await saveGeneralLedger(db, actor, input, { entityId: entityRef })))
  }))
  app.get(base + '/history', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    const query = parse(GeneralLedgerHistoryQuerySchema, rawQuery, reply)
    if (!query) return
    return ledgerResponse(reply, () => protect(view, async () => {
      const canReadClose = await canReadGeneralLedgerCloseSources(db, actor)
      const read = () => db.$transaction(tx =>
        readGeneralLedgerHistory(tx, scope(actor.tenant, entityRef), query, canReadClose), snapshot)
      return canReadClose ? protect(generalLedgerCloseSourceAccess, read) : read()
    }))
  }))
  app.get(base + '/proposals', (request, reply) => run(request, reply, false, async actor => {
    if (!parse(empty, request.query, reply)) return
    return listGeneralLedgerProposals(db, actor)
  }))
  app.get(base + '/close-review', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    const query = parse(GeneralLedgerCloseQuerySchema, rawQuery, reply)
    if (!query) return
    return ledgerResponse(reply, () => protect([...view, ...generalLedgerCloseSourceAccess], () => db.$transaction(tx =>
      readGeneralLedgerCloseReview(tx, scope(actor.tenant, entityRef), query.until), snapshot)))
  }))
  app.get(base + '/journals/:id', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const params = parse(journalParams, request.params, reply)
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    const query = parse(journalQuery, rawQuery, reply)
    if (!params || !query) return
    return ledgerResponse(reply, () => protect(view, () => db.$transaction(tx =>
      readGeneralLedgerJournal(tx, scope(actor.tenant, entityRef), params.id, query.throughSequence), snapshot)))
  }))
  app.get(base + '/sources', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    const query = parse(GeneralLedgerSourcePageQuerySchema, rawQuery, reply)
    if (!query) return
    return ledgerResponse(reply, () => protect([...view, ...generalLedgerSourceAccess(query.kind)], async () =>
      GeneralLedgerSourcePageSchema.parse(await db.$transaction(tx =>
        readGeneralLedgerSources(tx, scope(actor.tenant, entityRef), query.kind, query.after, query), snapshot))))
  }))
  app.get(base + '/sources/:kind/:id/counterparts', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const ref = parse(GeneralLedgerSourceRefSchema, request.params, reply)
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    if (!ref || !parse(empty, rawQuery, reply)) return
    const sourceAccess = generalLedgerCounterpartAccess(ref.kind)
    return ledgerResponse(reply, () => protect([...view, ...sourceAccess], async () =>
      GeneralLedgerCounterpartsSchema.parse(await db.$transaction(tx =>
        readGeneralLedgerCounterparts(tx, scope(actor.tenant, entityRef), ref), snapshot))))
  }))
}
