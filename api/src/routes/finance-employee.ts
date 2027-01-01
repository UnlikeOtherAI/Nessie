import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { fileContentDisposition } from '@nessie/runtime'
import { EMPLOYEE_RECEIPT_HISTORY_HEADER, EmployeeReceiptFactsSchema, EmployeeReceiptSubmitSchema, FinanceReceiptOriginalSchema } from '@nessie/schemas/finance-cash'
import { z } from 'zod'
import { createApiResponse, isReplyAnswered } from '../lib/api.js'
import { prepareEmployeeAccess, type EmployeeAccess } from '../services/finance-employee/access.js'
import { employeeOriginal, listEmployeeReceipts, resendEmployeeReceipt, submitEmployeeReceipt } from '../services/finance-employee/receipts.js'
import { reviewEmployeeReceipt } from '../services/finance-employee/review.js'
import { scanReceiptOriginal } from '../services/finance-cash/receipt-scan.js'
import { interactivePresence } from '../services/secret-reveal-verification.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import { receiptSuggestionDeps } from './finance-cash-receipt-category.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse, sendFinanceNativeTransportError } from './finance-native-boundary.js'
import { readFinanceEntityQuery, resolveFinanceEntityKey } from '../services/finance-entities/scope.js'
import type { RouteDeps } from './types.js'

export const noFields = z.object({}).strict()
const params = z.object({ id: z.string().uuid() }).strict()
const page = z.object({ id: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).max(1000000).default(1) }).strict()
const revision = z.number().int().positive().max(2147483647)
const review = z.object({ revision, reason: z.string().trim().min(1).max(500).optional() }).strict()
const edit = z.object({ revision, facts: EmployeeReceiptFactsSchema }).strict()
export const employeeBoundary = (deps: RouteDeps, options: { emptyBody?: boolean } = {}) =>
  async (request: FastifyRequest, reply: FastifyReply,
  work: (access: EmployeeAccess) => Promise<unknown>) => {
  reply.header('Cache-Control', 'private, no-store').header('X-Content-Type-Options', 'nosniff')
  const source = deps.requireActorContext(request, reply)
  if (!source || !deps.requireUserActor(source, reply)) return reply
  if (request.method !== 'GET' && !requireMailMutationRequest(request, reply, deps, options)) return reply
  try {
    const access = await prepareEmployeeAccess(request, source)
    await access.check(deps.prisma)
    const value = await work(access)
    if (isReplyAnswered(reply) || value === reply) return reply
    await access.check(deps.prisma)
    return createApiResponse(value)
  } catch (error) { return sendFinanceNativeTransportError(reply, error) }
}

const deliver = (reply: FastifyReply, file: Awaited<ReturnType<typeof employeeOriginal>>) =>
  reply.type(file.mime).header('Content-Disposition', fileContentDisposition('attachment', file.filename))
    .header('Content-Security-Policy', "default-src 'none'; sandbox").header('Referrer-Policy', 'no-referrer')
    .send(file.original)

export function registerEmployeeReceiptRoutes(app: FastifyInstance, deps: RouteDeps) {
  const own = employeeBoundary(deps)
  const staff = createFinanceNativeRouteBoundary(deps)
  const me = '/api/v1/finance/me/receipts'
  const queue = '/api/v1/finance/expense-review'
  // A list follows the business it is asked for; one receipt is found by its own id anywhere in the team.
  // Generic so the ids keep the types the caller's tenant gives them.
  type Tenant = { organizationId: string; teamId?: string | null }
  const queueScope = async <T extends Tenant>(tenant: T, entityRef?: string, options?: { includeArchived: true }) => {
    const team = { organizationId: tenant.organizationId as T['organizationId'],
      teamId: tenant.teamId as NonNullable<T['teamId']> }
    const named = entityRef ? await resolveFinanceEntityKey(deps.prisma, team, entityRef, options) : undefined
    return { ...team, entityKey: named?.entityKey }
  }
  // Opening the original or deciding acts on one receipt. The business the request names must hold it, and may
  // have been archived since; an app that names none reaches the receipt in its own books.
  const receiptScope = <T extends Tenant>(tenant: T, entityRef?: string) =>
    queueScope(tenant, entityRef, { includeArchived: true })
  const grants = [{ resourceType: 'finance_cash', action: 'view' }, { resourceType: 'finance_cash', action: 'edit' }] as const
  const upload = { bodyLimit: 14 * 1024 * 1024 + 1024 }
  app.get(me, (req, res) => own(req, res, async access => {
    const query = parse(page, req.query, res)
    if (query) return listEmployeeReceipts(deps.prisma, access.scope, access.uoaSubject, query.page, query.id,
      req.headers[EMPLOYEE_RECEIPT_HISTORY_HEADER] === '1')
  }))
  app.post(me, upload, (req, res) => own(req, res, async access => {
    if (!parse(noFields, req.query, res)) return
    const input = parse(EmployeeReceiptSubmitSchema, req.body, res)
    if (input) return submitEmployeeReceipt(deps.prisma, deps.fileService, access, input)
  }))
  app.get(me + '/requests/:key', (req, res) => own(req, res, async access => {
    const ref = parse(z.object({ key: z.string().uuid() }).strict(), req.params, res)
    if (!ref || !parse(noFields, req.query, res)) return
    return { receipt: await deps.prisma.financeEmployeeReceipt.findFirst({ where: { book: access.scope,
      uoaSubject: access.uoaSubject, requestKey: ref.key }, select: { id: true } }) }
  }))
  app.post(me + '/scan', upload, (req, res) => own(req, res, async access => {
    if (!parse(noFields, req.query, res)) return
    const source = parse(FinanceReceiptOriginalSchema, req.body, res)
    if (source) return scanReceiptOriginal(receiptSuggestionDeps(deps, req.log), access.actor, source,
      () => access.check(deps.prisma))
  }))
  app.post(me + '/:id/resend', (req, res) => own(req, res, async access => {
    const ref = parse(params, req.params, res)
    if (!ref || !parse(noFields, req.query, res)) return
    const input = parse(edit, req.body, res)
    if (input) return resendEmployeeReceipt(deps.prisma, access, ref.id, input.revision, input.facts)
  }))
  app.get(me + '/:id/original', (req, res) => own(req, res, async access => {
    const ref = parse(params, req.params, res)
    if (!ref || !parse(noFields, req.query, res)) return
    const file = await employeeOriginal(deps.prisma, deps.fileService, access.scope, ref.id, access.uoaSubject)
    await access.check(deps.prisma)
    return deliver(res, file)
  }))
  app.get(queue, (req, res) => staff(req, res, false, async (actor, protect) => {
    interactivePresence(req, actor)
    const { entityRef, query: raw } = readFinanceEntityQuery(req)
    const query = parse(page, raw, res)
    if (query) return protect(grants, async () => listEmployeeReceipts(deps.prisma,
      await queueScope(actor.tenant, query.id ? undefined : entityRef), undefined, query.page, query.id,
      req.headers[EMPLOYEE_RECEIPT_HISTORY_HEADER] === '1'))
  }))
  app.get(queue + '/count', (req, res) => staff(req, res, false, async (actor, protect) => {
    interactivePresence(req, actor)
    const { entityRef, query } = readFinanceEntityQuery(req)
    if (!parse(noFields, query, res)) return
    return protect(grants, async () => ({ organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!,
      pending: await deps.prisma.financeEmployeeReceipt.count({
        where: { book: await queueScope(actor.tenant, entityRef), state: 'sent' },
      }) }))
  }))
  app.get(queue + '/:id/original', (req, res) => staff(req, res, false, async (actor, protect) => {
    interactivePresence(req, actor)
    const ref = parse(params, req.params, res)
    const { entityRef, query } = readFinanceEntityQuery(req)
    if (!ref || !parse(noFields, query, res)) return
    const file = await protect(grants, async () => employeeOriginal(deps.prisma, deps.fileService,
      await receiptScope(actor.tenant, entityRef), ref.id))
    return deliver(res, file)
  }))
  app.post(queue + '/:id', (req, res) => staff(req, res, true, async (actor, protect) => {
    interactivePresence(req, actor)
    const ref = parse(params, req.params, res)
    const { entityRef, query } = readFinanceEntityQuery(req)
    if (!ref || !parse(noFields, query, res)) return
    const input = parse(review, req.body, res)
    if (input) return protect(grants, async () => reviewEmployeeReceipt(deps.prisma, actor, ref.id, input,
      (await receiptScope(actor.tenant, entityRef)).entityKey))
  }))
}
