import type { FastifyInstance } from 'fastify'

import { AGENT_DESIGNER_SLUG } from '@nessie/team-admin'
import { DesignerChatBodySchema, DesignerContinueBodySchema } from '../contracts/designer.js'
import { parseInput, sendApiError } from '../lib/api.js'
import { buildStreamCorsHeaders } from '../lib/server-context.js'
import { resolveDesignerModel, streamDesignerChat } from '../services/designer.js'
import { resolveDesignerOutputTokens } from '../services/designer-output-capacity.js'
import {
  continueDesignInChat,
  GlobalAgentChatError,
} from '../services/global-agent-chat.js'
import type { RouteDeps } from './types.js'

export const registerDesignerRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const {
    config,
    allowedCorsOrigins,
    ledgerIdentity,
    prisma,
    requireActorContext,
    sharedModelClient,
    teamHostBaseDomain,
  } = deps

  app.post('/api/v1/agents/designer/chat', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const body = parseInput(DesignerChatBodySchema, request.body, reply)
    if (!body) return reply

    if (!sharedModelClient) {
      sendApiError(reply, 500, 'MODEL_CLIENT_NOT_CONFIGURED', 'Model client not configured')
      return reply
    }

    // So the usage record names the model actually called.
    const designerModel = resolveDesignerModel(sharedModelClient)
    const maxOutputTokens = await resolveDesignerOutputTokens({
      actorContext, config: config.model, ledgerIdentity, model: designerModel, modelClient: sharedModelClient,
    })
    await streamDesignerChat(
      reply,
      body,
      sharedModelClient,
      {
        actorContext,
        designerModel,
        ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
        ledgerIdentity,
        modelProvider: config.model.provider,
        prisma,
      },
      buildStreamCorsHeaders({
        origin: request.headers.origin,
        allowedOrigins: allowedCorsOrigins,
        mode: config.mode,
        teamHostBaseDomain,
      }),
    )
    return reply
  })

  // The sidebar's doorway into the full conversation. It hands the current
  // draft over the way `agent_handoff` hands a brief over — one shared
  // delivery, a hidden server-authored `system` message — and answers with the
  // channel to navigate to.
  app.post('/api/v1/agents/designer/continue-in-chat', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const body = parseInput(DesignerContinueBodySchema, request.body, reply)
    if (!body) return reply

    try {
      const result = await continueDesignInChat(prisma, {
        actorContext,
        body,
        slug: AGENT_DESIGNER_SLUG,
      })
      return reply.send(result)
    } catch (error) {
      if (error instanceof GlobalAgentChatError) {
        sendApiError(reply, error.status, error.code, error.message)
        return reply
      }
      throw error
    }
  })
}
