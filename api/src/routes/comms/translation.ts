import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  CommsContactLanguagePolicySchema,
  CommsConversationTranslationStateSchema,
  CommsTranslationResultSchema,
  CommsTranslationSettingsSchema,
  TranslateCommsMessageInputSchema,
  TranslateCommsReplyInputSchema,
  UpdateCommsContactLanguagePolicySchema,
  UpdateCommsConversationTranslationStateSchema,
  UpdateCommsTranslationSettingsSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  ledgerAgentModelCatalogRequestHeaders,
  resolveSelectedTeamManagement,
  SelectedTeamManagementError,
} from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { emitAuditEvent } from '../../services/audit.js'
import { loadCommsConversationAccess } from '../../services/comms/access.js'
import {
  CommsTranslationError,
  conversationTranslationState,
  translateCommsMessage,
  translateCommsReply,
} from '../../services/comms/translation.js'
import { listTeamModelCatalog } from '../../services/team-inference-model-catalog.js'
import type { PrismaClient as WidenedPrismaClient } from '../../services/inference-control-plane-core.js'
import { contactStandings, loadVisibleContact, sendContactForbidden } from '../../services/comms/contacts/access.js'
import { publishContactChange } from '../../services/comms/contacts/realtime.js'
import type { RouteDeps } from '../types.js'
import { requireMailMutationRequest } from '../connected-mail.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const MessageParamsSchema = z.object({
  id: z.string().uuid(),
  messageId: z.string().uuid(),
}).strict()

const translationError = (reply: FastifyReply, error: unknown): boolean => {
  if (error instanceof CommsTranslationError) {
    sendApiError(reply, error.status, error.code, error.message)
    return true
  }
  if (error instanceof SelectedTeamManagementError) {
    sendApiError(reply, error.status, error.code, error.code === 'TEAM_REQUIRED'
      ? 'Select a team first.'
      : 'Team not found.')
    return true
  }
  return false
}

export const registerCommsTranslationRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { prisma } = deps
  const widenedPrisma = prisma as unknown as WidenedPrismaClient
  const actorFor = (request: FastifyRequest, reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    return actor && deps.requireUserActor(actor, reply) ? actor : null
  }
  const mutatorFor = (request: FastifyRequest, reply: FastifyReply) => {
    const actor = actorFor(request, reply)
    return actor && requireMailMutationRequest(request, reply, deps) ? actor : null
  }
  const teamForConversation = (
    actor: AuthorizedActionContext,
    access: NonNullable<Awaited<ReturnType<typeof loadCommsConversationAccess>>>,
  ): string => {
    const teamIds = [...new Set(access.conversation.streams.map(
      ({ stream }) => stream.endpoint.teamId,
    ))]
    if (teamIds.length !== 1 || teamIds[0] !== actor.tenant.teamId) {
      throw new CommsTranslationError(409, 'TRANSLATION_TEAM_MISMATCH',
        'This conversation does not belong to one selected team.')
    }
    return teamIds[0]!
  }
  const modelOptions = async (actor: AuthorizedActionContext, teamId: string) => {
    const page = await listTeamModelCatalog(widenedPrisma, {
      config: deps.config.model,
      ...(process.env.LEDGER_PUBLIC_URL ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL } : {}),
      organizationId: actor.tenant.organizationId,
      requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
        actorContext: actor,
        ledgerIdentity: deps.ledgerIdentity,
      }),
      teamId,
      limit: 500,
    })
    return page.data.filter((option) => option.enabled).map((option) => ({
      provider: option.provider,
      model: option.model,
      providerDisplayName: option.providerDisplayName,
      displayName: option.displayName,
    }))
  }

  app.get('/api/comms/translation/settings', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    try {
      const management = await resolveSelectedTeamManagement(prisma, actor,
        { assuranceResolver: deps.uoaAssuranceResolver })
      const [policy, availableModels] = await Promise.all([
        prisma.commsTranslationPolicy.findUnique({ where: { teamId: management.teamId } }),
        management.canManageTeam ? modelOptions(actor, management.teamId) : [],
      ])
      return createApiResponse(CommsTranslationSettingsSchema.parse({
        teamId: management.teamId,
        enabled: policy?.enabled ?? false,
        provider: policy?.provider ?? null,
        model: policy?.model ?? null,
        revision: policy?.revision ?? 1,
        canManage: management.canManageTeam,
        availableModels,
      }))
    } catch (error) {
      if (translationError(reply, error)) return reply
      throw error
    }
  })

  app.patch('/api/comms/translation/settings', async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const body = actor && parseInput(UpdateCommsTranslationSettingsSchema, request.body, reply)
    if (!actor || !body) return reply
    try {
      const management = await resolveSelectedTeamManagement(prisma, actor,
        { assuranceResolver: deps.uoaAssuranceResolver })
      if (!management.canManageTeam) {
        return sendApiError(reply, 403, 'FORBIDDEN', 'Team administrator access is required.')
      }
      if (body.provider && body.model) {
        const available = await modelOptions(actor, management.teamId)
        if (!available.some((option) =>
          option.provider === body.provider && option.model === body.model)) {
          return sendApiError(reply, 409, 'TRANSLATION_MODEL_UNAVAILABLE',
            'That model is not available to this team.')
        }
      }
      const current = await prisma.commsTranslationPolicy.findUnique({
        where: { teamId: management.teamId },
      })
      if ((current?.revision ?? 1) !== body.expectedRevision) {
        return sendApiError(reply, 409, 'TRANSLATION_SETTINGS_CHANGED',
          'Translation settings changed; reload them.')
      }
      const policy = current
        ? await prisma.commsTranslationPolicy.update({
          where: { teamId: management.teamId },
          data: {
            enabled: body.enabled,
            provider: body.provider,
            model: body.model,
            revision: { increment: 1 },
            updatedByActorId: actor.actor.actorId,
          },
        })
        : await prisma.commsTranslationPolicy.create({
          data: {
            teamId: management.teamId,
            enabled: body.enabled,
            provider: body.provider,
            model: body.model,
            revision: 2,
            updatedByActorId: actor.actor.actorId,
          },
        })
      await emitAuditEvent(prisma, {
        actorContext: actor,
        action: 'comms.translation.settings_updated',
        resourceType: 'comms_translation_policy',
        resourceId: management.teamId,
        outcome: 'success',
        metadata: { enabled: policy.enabled, provider: policy.provider, model: policy.model },
      })
      return createApiResponse(CommsTranslationSettingsSchema.parse({
        teamId: management.teamId,
        enabled: policy.enabled,
        provider: policy.provider,
        model: policy.model,
        revision: policy.revision,
        canManage: true,
        availableModels: await modelOptions(actor, management.teamId),
      }))
    } catch (error) {
      if (translationError(reply, error)) return reply
      throw error
    }
  })

  app.put('/api/comms/contacts/:id/language-policy', async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const params = actor && parseInput(IdParamsSchema, request.params, reply, 'params')
    const body = params && parseInput(UpdateCommsContactLanguagePolicySchema, request.body, reply)
    if (!actor || !params || !body) return reply
    const contact = await loadVisibleContact(prisma, actor, params.id)
    if (!contact) return sendApiError(reply, 404, 'NOT_FOUND', 'Contact not found.')
    const standing = (await contactStandings(prisma, actor, [contact.id])).get(contact.id)!
    if (!standing.canAct) {
      sendContactForbidden(reply, standing)
      return reply
    }
    const current = await prisma.commsContactLanguagePolicy.findUnique({
      where: { contactId: contact.id },
    })
    if ((current?.revision ?? 1) !== body.revision) {
      return sendApiError(reply, 409, 'CONTACT_LANGUAGE_POLICY_CHANGED',
        'The client language settings changed; reload them.')
    }
    const changed = current
      ? await prisma.commsContactLanguagePolicy.updateMany({
        where: { contactId: contact.id, revision: body.revision },
        data: {
          languages: body.languages,
          preferredLanguage: body.preferredLanguage,
          handling: body.handling,
          revision: { increment: 1 },
          updatedByUserId: actor.actor.actorId,
        },
      })
      : await prisma.commsContactLanguagePolicy.createMany({
        data: [{ contactId: contact.id, languages: body.languages,
          preferredLanguage: body.preferredLanguage, handling: body.handling,
          revision: 2, updatedByUserId: actor.actor.actorId }],
        skipDuplicates: true,
      })
    if (changed.count !== 1) return sendApiError(reply, 409, 'CONTACT_LANGUAGE_POLICY_CHANGED',
      'The client language settings changed; review them before saving.')
    const policy = await prisma.commsContactLanguagePolicy.findUniqueOrThrow({
      where: { contactId: contact.id },
    })
    await emitAuditEvent(prisma, {
      actorContext: actor,
      action: 'comms.translation.contact_policy_updated',
      resourceType: 'comms_contact_language_policy',
      resourceId: contact.id,
      outcome: 'success',
      metadata: {
        languages: policy.languages,
        preferredLanguage: policy.preferredLanguage,
        handling: policy.handling,
      },
    })
    try { await publishContactChange(deps.realtimeHub, contact.organizationId, contact.teamId) }
    catch (error) { app.log.warn({ error }, 'Contact language update broadcast failed') }
    return createApiResponse(CommsContactLanguagePolicySchema.parse({
      languages: policy.languages,
      preferredLanguage: policy.preferredLanguage,
      handling: policy.handling,
      revision: policy.revision,
    }))
  })

  app.patch('/api/comms/conversations/:id/translation', async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const params = actor && parseInput(IdParamsSchema, request.params, reply, 'params')
    const body = params && parseInput(
      UpdateCommsConversationTranslationStateSchema,
      request.body,
      reply,
    )
    if (!actor || !params || !body) return reply
    const access = await loadCommsConversationAccess(prisma, actor, params.id)
    if (!access) return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found.')
    try {
      const teamId = teamForConversation(actor, access)
      await prisma.commsConversationTranslationPreference.upsert({
        where: { conversationId_userId: {
          conversationId: params.id,
          userId: actor.actor.actorId,
        } },
        create: {
          conversationId: params.id,
          userId: actor.actor.actorId,
          mode: body.mode,
          targetLanguage: body.targetLanguage,
        },
        update: { mode: body.mode, targetLanguage: body.targetLanguage },
      })
      return createApiResponse(CommsConversationTranslationStateSchema.parse(
        await conversationTranslationState(prisma, {
          conversationId: params.id,
          teamId,
          userId: actor.actor.actorId,
        }),
      ))
    } catch (error) {
      if (translationError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/comms/conversations/:id/messages/:messageId/translation', async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const params = actor && parseInput(MessageParamsSchema, request.params, reply, 'params')
    const body = params && parseInput(TranslateCommsMessageInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    const access = await loadCommsConversationAccess(prisma, actor, params.id)
    if (!access) return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found.')
    try {
      const result = await translateCommsMessage(prisma, {
        actor,
        config: deps.config.model,
        ledgerIdentity: deps.ledgerIdentity,
        logger: app.log,
        conversationId: params.id,
        messageId: params.messageId,
        targetLanguage: body.targetLanguage,
        teamId: teamForConversation(actor, access),
      })
      return createApiResponse(CommsTranslationResultSchema.parse(result))
    } catch (error) {
      if (translationError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/comms/conversations/:id/reply-translation', async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const params = actor && parseInput(IdParamsSchema, request.params, reply, 'params')
    const body = params && parseInput(TranslateCommsReplyInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    const access = await loadCommsConversationAccess(prisma, actor, params.id)
    if (!access?.permissions.canReply) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found.')
    }
    try {
      const result = await translateCommsReply(prisma, {
        actor,
        body: body.body,
        config: deps.config.model,
        ledgerIdentity: deps.ledgerIdentity,
        logger: app.log,
        targetLanguage: body.targetLanguage,
        teamId: teamForConversation(actor, access),
      })
      return createApiResponse(CommsTranslationResultSchema.parse(result))
    } catch (error) {
      if (translationError(reply, error)) return reply
      throw error
    }
  })
}
