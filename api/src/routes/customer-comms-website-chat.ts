import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  isAdminActor,
  WebsiteChatCreateInputSchema,
  WebsiteChatCreateResponseSchema,
  WebsiteChatKeyRotationSchema,
  WebsiteChatSupportEnabledSchema,
  WebsiteChatWidgetPatchSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { CommsEndpointAgentError } from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { PublicOriginConfigError, resolvePublicOrigin } from '../lib/public-origin.js'
import { visibleCommsTeamIds } from '../services/comms/access.js'
import { findManagedCommsEndpoint } from '../services/comms/endpoint-manager.js'
import {
  admitWebsiteChatAnswerSources,
  listWebsiteChatFolderCandidates,
} from '../services/comms/website-chat/answer-sources.js'
import { WebsiteChatError, websiteChatNotFound } from '../services/comms/website-chat/errors.js'
import {
  createWebsiteChat,
  removeWebsiteChat,
  rotateWebsiteChatKey,
} from '../services/comms/website-chat/lifecycle.js'
import { patchWebsiteChat } from '../services/comms/website-chat/patch.js'
import { enableWebsiteChatSupport } from '../services/comms/website-chat/support.js'
import { readWebsiteChatWidget, websiteChatScriptUrl } from '../services/comms/website-chat/widget-record.js'
import { prepareWebsiteChatIdentity, assertWebsiteChatIdentity } from '../services/comms/website-chat/identity.js'
import { prepareWebsiteChatAuthority } from '../services/comms/website-chat/authority.js'
import { requireMailMutationRequest } from './connected-mail.js'
import { createKnowledgeAccess } from './knowledge-base-access.js'
import type { RouteDeps } from './types.js'

/*
 * The admin side of a website chat (docs/plans/2026-10-16-website-chat/api.md
 * → Admin routes): an organisation owner or admin makes one in the selected
 * team; its channel's managers read, design, rekey, remove it, pick the folders
 * its agent answers from and turn on the team's Support agent. Anyone else is
 * told it does not exist. Every write is a same-origin JSON mutation.
 */

const ParamsSchema = z.object({ endpointId: z.string().uuid() }).strict()
const RemoveInputSchema = z.object({ remove: z.literal(true) }).strict()

export const registerCustomerCommsWebsiteChatRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps
  const knowledge = createKnowledgeAccess(deps)

  const person = (request: FastifyRequest, reply: FastifyReply): AuthorizedActionContext | null => {
    const actor = requireActorContext(request, reply)
    return actor && requireUserActor(actor, reply) ? actor : null
  }

  const refuse = (reply: FastifyReply, error: unknown) => {
    if (error instanceof WebsiteChatError) {
      return sendApiError(reply, error.status, error.code, error.message, undefined, error.details)
    }
    if (error instanceof CommsEndpointAgentError) {
      return sendApiError(reply, error.status, error.code, error.message, undefined, error.details)
    }
    if (error instanceof PublicOriginConfigError) {
      return sendApiError(reply, 500, 'PUBLIC_ORIGIN_NOT_CONFIGURED',
        'The server cannot determine its public origin; set NESSIE_API_PUBLIC_URL')
    }
    throw error
  }

  /** The website chat this person manages, or null — which every route answers as not found. */
  const managed = async (actor: AuthorizedActionContext, request: FastifyRequest, reply: FastifyReply) => {
    const params = parseInput(ParamsSchema, request.params, reply, 'params')
    if (!params) return null
    const endpoint = await findManagedCommsEndpoint(prisma, actor, params.endpointId)
    if (endpoint?.provider !== 'web') {
      refuse(reply, websiteChatNotFound())
      return null
    }
    return endpoint
  }

  const scriptUrl = (request: FastifyRequest) => websiteChatScriptUrl(resolvePublicOrigin(request, deps.config))

  const actorIds = (actor: AuthorizedActionContext) => ({
    organizationId: actor.tenant.organizationId, actorUserId: actor.actor.actorId,
  })

  app.post('/api/comms/website-chat', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    if (!isAdminActor(actor)) {
      return sendApiError(reply, 403, 'FORBIDDEN', 'Only an administrator can add a website chat')
    }
    const input = parseInput(WebsiteChatCreateInputSchema, request.body, reply)
    if (!input) return reply
    const teamId = actor.tenant.teamId
    if (!teamId || !(await visibleCommsTeamIds(prisma, actor)).includes(teamId)) {
      return sendApiError(reply, 403, 'FORBIDDEN', 'Join this team before adding a website chat to it')
    }
    const created = await createWebsiteChat(prisma, { chat: input,
      authority: await prepareWebsiteChatAuthority(prisma, actor, deps.uoaEntitlementDeps) })
    return createApiResponse(WebsiteChatCreateResponseSchema.parse(created))
  })

  app.get('/api/comms/website-chat/:endpointId', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor) return reply
    const endpoint = await managed(actor, request, reply)
    if (!endpoint) return reply
    try {
      const identity = await prepareWebsiteChatIdentity(prisma, actor, endpoint.id, {
        entitlements: deps.uoaEntitlementDeps, roster: deps.uoaEntitlementDeps,
      })
      await assertWebsiteChatIdentity(prisma, identity)
      const widget = await readWebsiteChatWidget(prisma, {
        endpointId: endpoint.id, scriptUrl: scriptUrl(request), now: new Date(), identity,
      })
      return widget ? createApiResponse(widget) : refuse(reply, websiteChatNotFound())
    } catch (error) {
      return refuse(reply, error)
    }
  })

  app.patch('/api/comms/website-chat/:endpointId', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const endpoint = await managed(actor, request, reply)
    if (!endpoint) return reply
    const patch = parseInput(WebsiteChatWidgetPatchSchema, request.body, reply)
    if (!patch) return reply
    try {
      const answerSpaceIds = patch.answerSources
        ? await admitWebsiteChatAnswerSources(knowledge.provider, {
          organizationId: actor.tenant.organizationId,
          viewer: await knowledge.buildViewer(actor),
          spaceIds: patch.answerSources.map((source) => source.spaceId),
        })
        : undefined
      return createApiResponse(await patchWebsiteChat(prisma, {
        ...actorIds(actor),
        endpointId: endpoint.id,
        identity: await prepareWebsiteChatIdentity(prisma, actor, endpoint.id, {
          entitlements: deps.uoaEntitlementDeps, roster: deps.uoaEntitlementDeps,
        }),
        patch,
        ...(answerSpaceIds ? { answerSpaceIds } : {}),
        scriptUrl: scriptUrl(request),
        now: new Date(),
      }))
    } catch (error) {
      return refuse(reply, error)
    }
  })

  app.post('/api/comms/website-chat/:endpointId/key', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    const endpoint = await managed(actor, request, reply)
    if (!endpoint) return reply
    try {
      const url = scriptUrl(request)
      const rotated = await rotateWebsiteChatKey(prisma, { endpointId: endpoint.id,
        authority: await prepareWebsiteChatAuthority(prisma, actor, deps.uoaEntitlementDeps) })
      return createApiResponse(WebsiteChatKeyRotationSchema.parse({ ...rotated, scriptUrl: url }))
    } catch (error) {
      return refuse(reply, error)
    }
  })

  app.delete('/api/comms/website-chat/:endpointId', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const endpoint = await managed(actor, request, reply)
    if (!endpoint) return reply
    if (!parseInput(RemoveInputSchema, request.body, reply)) return reply
    try {
      return createApiResponse(await removeWebsiteChat(prisma, { endpointId: endpoint.id,
        authority: await prepareWebsiteChatAuthority(prisma, actor, deps.uoaEntitlementDeps) }))
    } catch (error) {
      return refuse(reply, error)
    }
  })

  app.get('/api/comms/website-chat/:endpointId/folder-candidates', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor) return reply
    const endpoint = await managed(actor, request, reply)
    if (!endpoint) return reply
    const spaces = await listWebsiteChatFolderCandidates(knowledge.provider, {
      organizationId: actor.tenant.organizationId, viewer: await knowledge.buildViewer(actor),
    })
    return createApiResponse({ spaces })
  })

  app.post('/api/comms/website-chat/:endpointId/support', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    const endpoint = await managed(actor, request, reply)
    if (!endpoint) return reply
    try {
      const enabled = await enableWebsiteChatSupport(
        { prisma, knowledge: await knowledge.createPublicationProvider(actor), fileService: deps.fileService,
          authorityDeps: deps.uoaEntitlementDeps, rosterDeps: deps.uoaEntitlementDeps }, actor, endpoint.id,
      )
      return createApiResponse(WebsiteChatSupportEnabledSchema.parse(enabled))
    } catch (error) {
      return refuse(reply, error)
    }
  })
}
