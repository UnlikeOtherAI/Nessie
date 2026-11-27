import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z, ZodError } from 'zod'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { FinanceBooksConfigureSchema, FinanceBooksRetireSchema, FinanceBooksSetupSchema,
  FinanceBooksPreparationSchema, FinanceBooksMutationSchema, FinanceBooksOwnershipDecisionSchema,
  FinanceBooksOwnershipProposalSchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { createFinanceBooksService } from '../services/finance-books/service.js'
import { FinanceBooksError } from '../services/finance-books/errors.js'
import { prepareBooksAuthority, requireBooksAccess } from '../services/finance-books/access.js'
import { booksApprovalActions, createBooksOwnershipProposal, listBooksOwnershipProposals,
  readBooksOwnershipMap } from '../services/finance-books/proposals.js'
import { FinanceCashError } from '../services/finance-cash/values.js'
import { FinanceNativeAccessError } from '../services/finance-native-access.js'
import { requireMailMutationRequest } from './connected-mail.js'
import { verifyFinanceProposalOrigin } from './finance-proposals.js'
import type { RouteDeps } from './types.js'

const Base = '/api/finance/books/connections/:connectionId'
const Params = z.object({ connectionId: z.string().uuid(), proposalId: z.string().uuid().optional() }).strict()
const Empty = z.object({}).strict()
/** Provider identity, review and decisions use the person's own signed Apps session. */
export const registerFinanceBooksRoutes = (app: FastifyInstance, deps: RouteDeps,
  service = createFinanceBooksService({ prisma: deps.prisma,
    secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing) })) => {
  const context = async (request: FastifyRequest, reply: FastifyReply, mutation = false) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply) || !await deps.requireSuperAdmin(actor, reply)) return null
    if (mutation && !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return null
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params || !parseInput(Empty, request.query, reply, 'query')) return null
    return { actor, ...params }
  }
  const answer = async (reply: FastifyReply, work: () => Promise<unknown>) => {
    try { return createApiResponse(await work()) }
    catch (error) {
      if (error instanceof FinanceBooksError) return sendApiError(reply, error.status, error.code, error.code)
      if (error instanceof FinanceNativeAccessError)
        return sendApiError(reply, error.statusCode, error.message, error.message)
      if (error instanceof FinanceCashError) {
        const missing = error.code === 'not_found'
        const code = missing ? 'FINANCE_BOOKS_CONNECTION_MISSING' : 'FINANCE_BOOKS_BINDING_CHANGED'
        return sendApiError(reply, missing ? 404 : 409, code, code)
      }
      if (error instanceof ZodError) return sendApiError(reply, 400, 'FINANCE_BOOKS_INVALID', 'FINANCE_BOOKS_INVALID')
      return sendApiError(reply, 503, 'FINANCE_BOOKS_UNAVAILABLE', 'FINANCE_BOOKS_UNAVAILABLE')
    }
  }
  app.get(Base, async (request, reply) => {
    const ctx = await context(request, reply)
    if (!ctx) return reply
    return answer(reply, async () => FinanceBooksSetupSchema.parse(await service.read(ctx.actor, ctx.connectionId)))
  })
  app.get(Base + '/generations/:generationId', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply) || !await deps.requireSuperAdmin(actor, reply)) return reply
    const params = parseInput(Params.extend({ generationId: z.string().uuid() }).strict(), request.params, reply, 'params')
    if (!params || !parseInput(Empty, request.query, reply, 'query')) return reply
    return answer(reply, async () => FinanceBooksSetupSchema.parse(
      await service.resolve(actor, params.connectionId, params.generationId)))
  })
  app.post(Base + '/prepare', async (request, reply) => {
    const ctx = await context(request, reply, true)
    if (!ctx || !parseInput(Empty, request.body ?? {}, reply)) return reply
    return answer(reply, async () => FinanceBooksPreparationSchema.parse(
      await service.prepare(ctx.actor, ctx.connectionId)))
  })
  app.put(Base, async (request, reply) => {
    const ctx = await context(request, reply, true)
    if (!ctx) return reply
    const input = parseInput(FinanceBooksConfigureSchema, request.body, reply)
    if (!input) return reply
    return answer(reply, async () => FinanceBooksMutationSchema.parse(
      await service.configure(ctx.actor, ctx.connectionId, input)))
  })
  app.post(Base + '/retire', async (request, reply) => {
    const ctx = await context(request, reply, true)
    if (!ctx) return reply
    const input = parseInput(FinanceBooksRetireSchema, request.body, reply)
    if (!input) return reply
    return answer(reply, async () => FinanceBooksMutationSchema.parse(
      await service.retire(ctx.actor, ctx.connectionId, input)))
  })
  app.get(Base + '/proposals', async (request, reply) => {
    const ctx = await context(request, reply)
    if (!ctx) return reply
    return answer(reply, async () => {
      const rows = await listBooksOwnershipProposals(deps.prisma, ctx.actor, ctx.connectionId)
      if (rows.length) await readBooksOwnershipMap(deps.prisma, ctx.actor, ctx.connectionId)
      return FinanceBooksOwnershipProposalSchema.array().parse(rows)
    })
  })
  app.post(Base + '/proposals/:proposalId/decision', async (request, reply) => {
    const ctx = await context(request, reply, true)
    if (!ctx?.proposalId) return reply
    const { actor, connectionId, proposalId: id } = ctx
    const input = parseInput(FinanceBooksOwnershipDecisionSchema, request.body, reply)
    if (!input) return reply
    return answer(reply, async () => {
      await requireBooksAccess(deps.prisma, await prepareBooksAuthority(actor, true), true)
      const row = await deps.prisma.approvalRequest.findFirst({ where: {
        id, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
        requiredApproverUserId: actor.actor.actorId, action: { in: Object.values(booksApprovalActions) },
        resumeState: { path: ['intent', 'command', 'connectionId'], equals: connectionId },
      }, select: { action: true } })
      if (!row) throw new FinanceCashError('not_found')
      const operation = row.action === booksApprovalActions.declare ? 'declare' : 'retire'
      const proposal = createBooksOwnershipProposal(operation, input.decision === 'approved' ? {
        books: service, preparationId: input.preparationId,
        ...(input.exclusiveSalesOwnership ? { exclusiveSalesOwnership: true } : {}),
      } : undefined)
      return FinanceBooksOwnershipProposalSchema.parse(await proposal.decide(deps.prisma, actor, id,
        input.decision, input.intentHash, verifyFinanceProposalOrigin(deps, actor)))
    })
  })
}
