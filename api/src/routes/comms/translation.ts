import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  TranslateCommsMessageInputSchema,
  TranslateCommsReplyInputSchema,
  UpdateCommsContactLanguagePolicySchema,
  UpdateCommsConversationTranslationStateSchema,
  UpdateCommsTranslationSettingsSchema,
} from '@nessie/schemas'
import { SelectedTeamManagementError } from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { sendContactActionError } from '../../services/comms/contacts/errors.js'
import { CommsTranslationError } from '../../services/comms/translation.js'
import { createCommsTranslationActions } from '../../services/comms/translation-actions.js'
import type { RouteDeps } from '../types.js'
import { requireMailMutationRequest } from '../connected-mail.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const MessageParamsSchema = IdParamsSchema.extend({ messageId: z.string().uuid() })

const translationResponse = async (reply: FastifyReply, work: () => Promise<unknown>) => {
  try {
    return createApiResponse(await work())
  } catch (error) {
    if (error instanceof CommsTranslationError) {
      return sendApiError(reply, error.status, error.code, error.message)
    }
    if (error instanceof SelectedTeamManagementError) {
      return sendApiError(reply, error.status, error.code, error.code === 'TEAM_REQUIRED'
        ? 'Select a team first.'
        : 'Team not found.')
    }
    if (sendContactActionError(reply, error)) return reply
    throw error
  }
}

export const registerCommsTranslationRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  actions = createCommsTranslationActions(deps, app.log),
): void => {
  const actorFor = (request: FastifyRequest, reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    return actor && deps.requireUserActor(actor, reply) ? actor : null
  }
  const mutatorFor = (request: FastifyRequest, reply: FastifyReply) => {
    const actor = actorFor(request, reply)
    return actor && requireMailMutationRequest(request, reply, deps) ? actor : null
  }

  app.get('/api/v1/comms/translation/settings', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    return translationResponse(reply, () => actions.readSettings(actor))
  })

  app.patch('/api/v1/comms/translation/settings', async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const body = actor && parseInput(UpdateCommsTranslationSettingsSchema, request.body, reply)
    if (!actor || !body) return reply
    return translationResponse(reply, () => actions.updateSettings(actor, body))
  })

  app.put('/api/v1/comms/contacts/:id/language-policy', async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const params = actor && parseInput(IdParamsSchema, request.params, reply, 'params')
    const body = params && parseInput(UpdateCommsContactLanguagePolicySchema, request.body, reply)
    if (!actor || !params || !body) return reply
    return translationResponse(reply, () => actions.setContactPolicy(actor, params.id, body))
  })

  app.patch('/api/v1/comms/conversations/:id/translation', async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const params = actor && parseInput(IdParamsSchema, request.params, reply, 'params')
    const body = params && parseInput(UpdateCommsConversationTranslationStateSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    return translationResponse(reply, () => actions.setConversation(actor, params.id, body))
  })

  app.post('/api/v1/comms/conversations/:id/messages/:messageId/translation', async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const params = actor && parseInput(MessageParamsSchema, request.params, reply, 'params')
    const body = params && parseInput(TranslateCommsMessageInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    return translationResponse(reply, () => actions.translateMessage(actor, params.id, params.messageId, body))
  })

  app.post('/api/v1/comms/conversations/:id/reply-translation', async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const params = actor && parseInput(IdParamsSchema, request.params, reply, 'params')
    const body = params && parseInput(TranslateCommsReplyInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    return translationResponse(reply, () => actions.translateReply(actor, params.id, body))
  })
}
