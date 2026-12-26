import { EmailMediaError } from '@nessie/team-admin/email-media'
import { emailMediaPersonForRequest, sendEmailMediaError } from '../services/email-media.js'
import type { FastifyInstance } from 'fastify'
import {
  CommsMarkSeenInputSchema, CommsMarkSeenResponseSchema, CommsReplyInputSchema, CommsTypingInputSchema,
  SmsConversationStartInputSchema, SmsConversationStartResultSchema,
  CommsEmailDraftInputSchema,
  CommsEmailStartInputSchema, CommsConversationStartResultSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { ClientsDraftPreviewError, readClientsDraftPreview,
  readConversationClientsDraftPreview } from '../services/comms/draft-preview.js'
import { prepareCommsEmailDraft } from '../services/comms/email-draft.js'
import { loadCommsConversationAccess } from '../services/comms/access.js'
import { authorizeReplier, CommsReplyFailure, sendHumanCommsReply } from '../services/comms/reply.js'
import { sendCommsTypingSignal } from '../services/comms/typing.js'
import { CommsSmsSendFailure, startHumanSmsConversation } from '../services/comms/sms-send.js'
import { startHumanEmailConversation } from '../services/comms/email-start.js'
import type { CommsMetaRuntime } from './comms/meta-runtime.js'
import { CommsMailboxReplyError, markCommsMetaSeen, type CommsSmsRuntime } from '@nessie/team-admin'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import { publishCommsTeamHint } from '../realtime/publish-invalidation.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()

export const registerCustomerCommsReplyRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  meta: CommsMetaRuntime | null = null,
  sms: CommsSmsRuntime | null = null,
  mail?: Pick<Parameters<typeof startHumanEmailConversation>[0], 'sendMailbox'>,
): void => {
  const metaReplies = meta
    ? { client: meta.client, humanAgentTag: meta.config.humanAgentTag } : null
  app.post('/api/v1/comms/email/conversations', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const input = parseInput(CommsEmailStartInputSchema, request.body, reply)
    if (!input) return reply
    try {
      return createApiResponse(CommsConversationStartResultSchema.parse(await startHumanEmailConversation({
        prisma: deps.prisma, uoaIdentityDirectory: deps.uoaIdentityDirectory, encryptionSecret: deps.encryptionKeyRing,
        threadTokenSecret: deps.authSecret, fileService: deps.fileService, personDisplays: deps.personDisplays,
        publicAssetUrl: deps.config?.storage?.publicAssetUrl,
        sendMailbox: mail?.sendMailbox,
      }, actor, input, emailMediaPersonForRequest(actor))))
    } catch (error) {
      if (error instanceof EmailMediaError) return sendEmailMediaError(reply, error)
      if (error instanceof CommsMailboxReplyError) return sendApiError(reply, error.status, error.code, error.message)
      throw error
    }
  })
  app.post('/api/v1/comms/conversations/:id/email-draft', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsEmailDraftInputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      return createApiResponse(await prepareCommsEmailDraft({
        prisma: deps.prisma, modelClient: deps.sharedModelClient,
      }, actor, params.id, input))
    } catch (error) {
      if (error instanceof CommsReplyFailure) return sendApiError(reply, error.status, error.code, error.message)
      throw error
    }
  })
  app.get('/api/v1/comms/approvals/:approvalId/draft', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (actor.actionContext.agentCredentialId) return sendApiError(reply, 404, 'NOT_FOUND', 'Draft not found')
    const params = parseInput(z.object({ approvalId: z.string().uuid() }).strict(), request.params, reply, 'params')
    if (!params) return reply
    try {
      const preview = await readClientsDraftPreview(deps.prisma, actor, params.approvalId, undefined, deps.fileService,
        { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver })
      return preview ? createApiResponse(preview) : sendApiError(reply, 404, 'NOT_FOUND', 'Draft not found')
    } catch (error) {
      if (error instanceof ClientsDraftPreviewError) return sendApiError(reply, error.status, error.code, error.message)
      throw error
    }
  })

  app.get('/api/v1/comms/conversations/:id/draft-approval', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (actor.actionContext.agentCredentialId) return sendApiError(reply, 404, 'NOT_FOUND', 'Draft not found')
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const preview = await readConversationClientsDraftPreview(deps.prisma, actor, params.id, deps.fileService,
        { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver })
      return preview ? createApiResponse(preview) : sendApiError(reply, 404, 'NOT_FOUND', 'Draft not found')
    } catch (error) {
      if (error instanceof ClientsDraftPreviewError) return sendApiError(reply, error.status, error.code, error.message)
      throw error
    }
  })

  app.post('/api/v1/comms/conversations/:id/replies', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsReplyInputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      const result = await sendHumanCommsReply({
        prisma: deps.prisma, uoaIdentityDirectory: deps.uoaIdentityDirectory,
        encryptionSecret: deps.encryptionKeyRing,
        assuranceResolver: deps.uoaAssuranceResolver,
        threadTokenSecret: deps.authSecret,
        meta: metaReplies,
        humanAuthority: deps.humanAuthority,
        personDisplays: deps.personDisplays,
        sms,
        fileService: deps.fileService, publicAssetUrl: deps.config?.storage?.publicAssetUrl,
        realtime: { realtimeHub: deps.realtimeHub, buildChannelRealtimeScopes: deps.buildChannelRealtimeScopes },
      }, actor, params.id, input, input.composeMode === 'draft' ? emailMediaPersonForRequest(actor) : undefined)
      publishCommsTeamHint(deps.realtimeHub, actor)
      return createApiResponse(result)
    } catch (error) {
      if (error instanceof EmailMediaError) return sendEmailMediaError(reply, error)
      if (error instanceof CommsReplyFailure) {
        return sendApiError(reply, error.status, error.code, error.message)
      }
      throw error
    }
  })

  // Text a customer first from the selected team's SMS channel: the reply's own send, opening the conversation.
  app.post('/api/v1/comms/sms/conversations', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const input = parseInput(SmsConversationStartInputSchema, request.body, reply)
    if (!input) return reply
    try {
      const started = await startHumanSmsConversation({
        prisma: deps.prisma, uoaIdentityDirectory: deps.uoaIdentityDirectory, sms,
        assuranceResolver: deps.uoaAssuranceResolver,
      }, actor, input)
      publishCommsTeamHint(deps.realtimeHub, actor)
      return createApiResponse(SmsConversationStartResultSchema.parse(started))
    } catch (error) {
      if (error instanceof CommsSmsSendFailure) return sendApiError(reply, error.status, error.code, error.message)
      throw error
    }
  })

  // The reader has a customer's newest message on screen. Telling the customer
  // it was seen is an act on the channel, so it takes the same authority a
  // reply does; anyone else's view, and every agent, tells nobody
  // (docs/standards/clients-meta-channels.md, "Receipts").
  app.post('/api/v1/comms/conversations/:id/seen', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsMarkSeenInputSchema, request.body, reply)
    if (!params || !input) return reply
    const access = await loadCommsConversationAccess(deps.prisma, actor, params.id)
    if (!access) return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found')
    const outcome = meta && access.permissions.canReply
      ? await markCommsMetaSeen(deps.prisma, {
        organizationId: actor.tenant.organizationId, conversationId: params.id, messageId: input.messageId,
        // Asked again with the channel's team, exactly as a reply asks before Meta is called.
        authorize: (teamId) => authorizeReplier(deps.prisma, actor, params.id, teamId, deps.uoaIdentityDirectory)(),
      }, { client: meta.client, encryptionSecret: deps.encryptionKeyRing })
      : { marked: false }
    return createApiResponse(CommsMarkSeenResponseSchema.parse(outcome))
  })

  // The typing bubble a Facebook or Instagram customer sees while the person
  // holding the conversation writes; allowed exactly where their reply is.
  app.post('/api/v1/comms/conversations/:id/typing', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsTypingInputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      return createApiResponse(await sendCommsTypingSignal({
        prisma: deps.prisma, uoaIdentityDirectory: deps.uoaIdentityDirectory,
        encryptionSecret: deps.encryptionKeyRing,
        meta: meta ? { client: meta.client } : null,
      }, actor, params.id, input))
    } catch (error) {
      if (error instanceof CommsReplyFailure) {
        return sendApiError(reply, error.status, error.code, error.message)
      }
      throw error
    }
  })
}
