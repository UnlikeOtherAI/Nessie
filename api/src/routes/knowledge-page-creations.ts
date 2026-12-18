import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { KnowledgePageCreationReceipt } from '@prisma/client'
import type { AuthorizedActionContext, PolicyDecision } from '@nessie/schemas'
import { supportsKnowledgeCreationReceipts, type KnowledgePageRecord } from '@nessie/knowledge'
import { CreateKnowledgePageBodySchema, KnowledgePageCreationKeySchema } from '../contracts/knowledge-base.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { createKnowledgePageWithReceipt, findKnowledgeCreationReceipt,
  readKnowledgeCreationReceipt, knowledgeCreationEnvelope, knowledgeCreationHashes } from '../services/knowledge-page-creations.js'
import { actorAuthorType, attachPageEnvelope, createKnowledgeAccess, requireKnowledgePolicy,
  requestIds, type KnowledgeRouteDeps } from './knowledge-base-access.js'
import { sendKnowledgeMutationError } from './knowledge-base-errors.js'

export const registerKnowledgePageCreationRoutes = (
  app: FastifyInstance, deps: KnowledgeRouteDeps, access: ReturnType<typeof createKnowledgeAccess>,
): void => {
  const { prisma, requireActorContext } = deps
  const { provider, buildViewer, accessPageSpace, accessSpaceForPageCreate } = access
  const sendReceipt = async (
    actor: AuthorizedActionContext, receipt: KnowledgePageCreationReceipt, decision: PolicyDecision,
    reply: FastifyReply, body?: Record<string, unknown>, suppliedPage?: KnowledgePageRecord | null,
  ) => {
    const page = suppliedPage === undefined
      ? receipt.pageId ? await provider.getPage(actor.tenant.organizationId, receipt.pageId) : null : suppliedPage
    if (!page) return sendApiError(reply, 410, 'KNOWLEDGE_CREATION_GONE', 'The created page is no longer available')
    const viewer = await buildViewer(actor)
    if (!(await accessPageSpace(actor, page, viewer, 'read', reply))) return reply
    const creation = knowledgeCreationEnvelope(receipt)
    if (body && receipt.inputHash !== knowledgeCreationHashes(body).inputHash) {
      return sendApiError(reply, 409, 'KNOWLEDGE_CREATION_CONFLICT',
        'This creation key already belongs to a different submitted draft', undefined, { pageId: page.id, creation })
    }
    if (body) return reply.code(201).send(createApiResponse(attachPageEnvelope(page, decision)))
    return createApiResponse({ page: attachPageEnvelope(page, decision), creation })
  }
  const readKey = (request: FastifyRequest, reply: FastifyReply): string | null | undefined => {
    const raw = request.headers['idempotency-key']
    if (raw === undefined) return undefined
    return parseInput(KnowledgePageCreationKeySchema, raw, reply, 'idempotency-key')
  }

  app.get('/api/v1/knowledge/spaces/:spaceId/page-creations/:key', { config: { guest: true } }, async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const { spaceId, key: rawKey } = routeParams(request.params, 'spaceId', 'key')
    const key = parseInput(KnowledgePageCreationKeySchema, rawKey, reply, 'key')
    if (!key) return reply
    const decision = await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', 'view')
    if (!decision) return reply
    const receipt = await readKnowledgeCreationReceipt(prisma, actor, spaceId, key)
    if (!receipt) return sendApiError(reply, 404, 'KNOWLEDGE_CREATION_NOT_FOUND', 'No page has been created with this key')
    return sendReceipt(actor, receipt, decision, reply)
  })

  app.post('/api/v1/knowledge/spaces/:spaceId/pages', { config: { guest: true } }, async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const body = parseInput(CreateKnowledgePageBodySchema, request.body, reply)
    if (!body) return reply
    const key = readKey(request, reply)
    if (key === null) return reply
    const decision = await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', 'create')
    if (!decision) return reply
    const { spaceId } = routeParams(request.params, 'spaceId')
    if (key) {
      const existing = await findKnowledgeCreationReceipt(prisma, actor, spaceId, key)
      if (existing) return sendReceipt(actor, existing, decision, reply, body)
      if (!supportsKnowledgeCreationReceipts(provider)) {
        return sendApiError(reply, 400, 'KNOWLEDGE_CREATION_UNSUPPORTED', 'This provider cannot retain creation receipts')
      }
    }
    const viewer = await buildViewer(actor)
    const space = await accessSpaceForPageCreate(actor, spaceId, viewer, body.parentPageId, reply)
    if (!space) return reply
    if (body.projectId !== undefined && body.projectId !== space.projectId) {
      return sendApiError(reply, 400, 'KNOWLEDGE_PAGE_INVALID', 'Knowledge pages inherit their project from the destination space')
    }
    const input = { ...body, organizationId: actor.tenant.organizationId, projectId: space.projectId, spaceId,
      authorId: actor.actor.actorId, authorType: actorAuthorType(actor), createdBy: actor.actor.actorId }
    const audit = (tx: Parameters<typeof emitAuditEvent>[0], page: KnowledgePageRecord) => emitAuditEvent(tx, {
      actorContext: actor, action: 'kb.page.created', resourceType: 'knowledge_page', resourceId: page.id,
      outcome: 'success', metadata: { spaceId, title: page.title }, ...requestIds(request),
    })
    try {
      if (key && supportsKnowledgeCreationReceipts(provider)) {
        const result = await createKnowledgePageWithReceipt(prisma, provider, actor, key, body, input, audit)
        return sendReceipt(actor, result.receipt, decision, reply, body, result.page)
      }
      const page = await provider.createPage(input)
      await audit(prisma, page)
      return reply.code(201).send(createApiResponse(attachPageEnvelope(page, decision)))
    } catch (error) {
      return sendKnowledgeMutationError(request, reply, error, {
        code: 'KNOWLEDGE_PAGE_INVALID', message: 'Knowledge page could not be created', statusCode: 400,
      })
    }
  })
}
