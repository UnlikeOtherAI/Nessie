import { createMcpSecretResolver } from '@nessie/mcp-manage'
import {
  CommsCustomerKeySchema, CommsCustomerLinkSchema, CommsCustomerLinksSchema,
} from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { loadCommsConversationAccess } from '../../services/comms/access.js'
import { listVisibleCustomerAuthorities } from '../../services/comms/customer-authority-access.js'
import { withCustomerAuthorityLock } from '../../services/comms/customer-authority-lock.js'
import { CustomerProviderError } from '../../services/comms/customer-provider.js'
import { resolveCustomerProvider } from '../../services/comms/customer-provider-resolution.js'
import type { RouteDeps } from '../types.js'
import { requireMailMutationRequest } from '../connected-mail.js'
import { sendCustomerProviderError } from './customer-read.js'

const Params = z.object({ id: z.string().uuid() })
const LinkBody = z.object({
  key: CommsCustomerKeySchema.extend({ recordId: z.string().min(1).max(200) }).strict(),
}).strict()

export const registerCommsCustomerLinkRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const secretResolver = createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing)

  app.get('/api/comms/conversations/:id/customer-links', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params) return reply
    const access = await loadCommsConversationAccess(deps.prisma, actor, params.id)
    if (!access) return sendApiError(reply, 404, 'CONVERSATION_NOT_FOUND', 'Conversation not found')
    const visible = await listVisibleCustomerAuthorities(deps.prisma, actor)
    const authorities = new Map(visible.map((authority) => [authority.id, authority]))
    const links = await deps.prisma.commsCustomerLink.findMany({
      where: { conversationId: params.id, revokedAt: null },
      orderBy: { linkedAt: 'asc' },
    })
    const results = []
    for (const link of links) {
      const authority = authorities.get(link.authorityId)
      if (!authority) {
        results.push({ id: link.id, status: 'restricted' as const })
        continue
      }
      try {
        const provider = await resolveCustomerProvider({
          prisma: deps.prisma, authority,
          userId: actor.actor.actorId, secretResolver,
          deepCrmMcpUrl: deps.config.integrations.deepCrmMcpUrl,
        })
        const customer = await provider.get(link.providerRecordId)
        results.push(customer
          ? { id: link.id, status: 'ready' as const, customer, verification: link.verification }
          : { id: link.id, status: 'restricted' as const })
      } catch (error) {
        if (!(error instanceof CustomerProviderError)) throw error
        results.push({ id: link.id, status: 'restricted' as const })
      }
    }
    return createApiResponse(CommsCustomerLinksSchema.parse({ links: results }))
  })

  app.post('/api/comms/conversations/:id/customer-links', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (!deps.requireUserActor(actor, reply) || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params) return reply
    const body = parseInput(LinkBody, request.body, reply)
    if (!body) return reply
    const access = await loadCommsConversationAccess(deps.prisma, actor, params.id)
    if (!access) return sendApiError(reply, 404, 'CONVERSATION_NOT_FOUND', 'Conversation not found')
    if (!access.permissions.canAssign) {
      return sendApiError(reply, 403, 'CRM_LINK_FORBIDDEN', 'Assign permission is required to link a customer.')
    }
    const authority = (await listVisibleCustomerAuthorities(deps.prisma, actor))
      .find((row) => row.provider === body.key.provider
        && (row.externalOrgId ?? row.organizationId) === body.key.orgId
        && (row.externalTeamId ?? row.teamId) === body.key.teamId)
    if (!authority) return sendApiError(reply, 404, 'CUSTOMER_NOT_FOUND', 'Customer not found')
    if (!access.conversation.streams.some((row) => row.stream.endpoint.teamId === authority.teamId)) {
      return sendApiError(reply, 403, 'CRM_SCOPE_MISMATCH', 'Choose the receiving team’s customer scope.')
    }
    try {
      const provider = await resolveCustomerProvider({
        prisma: deps.prisma, authority,
        userId: actor.actor.actorId, secretResolver,
        deepCrmMcpUrl: deps.config.integrations.deepCrmMcpUrl,
      })
      const customer = await provider.get(body.key.recordId)
      if (!customer) return sendApiError(reply, 404, 'CUSTOMER_NOT_FOUND', 'Customer not found')
      const link = await withCustomerAuthorityLock(deps.prisma, {
        organizationId: authority.organizationId, teamId: authority.teamId,
      }, async (tx) => {
        const current = await tx.commsCrmAuthority.findUnique({ where: { id: authority.id } })
        if (!current || current.provider !== authority.provider
          || current.connectionRef !== authority.connectionRef) return null
        return tx.commsCustomerLink.upsert({
        where: {
          conversationId_authorityId_recordType_providerRecordId: {
            conversationId: params.id,
            authorityId: authority.id,
            recordType: authority.objectType ?? 'contacts',
            providerRecordId: customer.key.recordId,
          },
        },
        create: {
          conversationId: params.id,
          authorityId: authority.id,
          recordType: authority.objectType ?? 'contacts',
          providerRecordId: customer.key.recordId,
          linkedByUserId: actor.actor.actorId,
          verification: 'linked',
        },
        update: {
          revokedAt: null,
          linkedByUserId: actor.actor.actorId,
          linkedAt: new Date(),
          verification: 'linked',
        },
        })
      })
      if (!link) {
        return sendApiError(reply, 409, 'CRM_AUTHORITY_CHANGED', 'CRM choice changed; search again before linking.')
      }
      return reply.code(201).send(createApiResponse(CommsCustomerLinkSchema.parse({
        id: link.id, status: 'ready', customer,
        verification: link.verification,
      })))
    } catch (error) {
      if (sendCustomerProviderError(reply, error)) return reply
      throw error
    }
  })
}
