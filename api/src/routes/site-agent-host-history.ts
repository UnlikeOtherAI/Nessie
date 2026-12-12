import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { SiteAgentChatInputSchema, SiteAgentHostResourceReferenceSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { createApiResponse, parseInput } from '../lib/api.js'
import { sendSiteAgentFailure } from './site-agent-conversation.js'
import { SiteAgentError } from '../services/site-agent-error.js'
import type { SiteAgentChatDeps } from '../services/site-agent-chat.js'
import { answerHostTurnRound, claimHostTurnAction, listHostConversations,
  markHostConversationRead, readHostConversation, recordHostTurnCards, startHostTurn, stopHostTurn } from '../services/site-agent-host-history.js'

type Context = { actor: AuthorizedActionContext; service: SiteAgentChatDeps }
const Instance = z.string().uuid()
/** Each history operation redeems a fresh host handoff and rechecks installation sponsorship. */
export const registerSiteAgentHostHistoryRoutes = (app: FastifyInstance,
  context: (request: FastifyRequest, reply: FastifyReply) => Promise<Context | null>): void => {
  const endpoint = <T>(suffix: string, schema: z.ZodType<T>, handle: (ctx: Context, body: T) => Promise<unknown>) => {
    app.post('/api/site-agent/host/:publicId/' + suffix,
      { config: { public: true }, bodyLimit: 192 * 1024 }, async (request, reply) => {
        try {
          const ctx = await context(request, reply)
          if (!ctx) return reply
          const body = parseInput(schema, request.body, reply)
          if (!body) return reply
          return createApiResponse(await handle(ctx, body))
        } catch (error) { return sendSiteAgentFailure(reply, error) }
      })
  }
  endpoint('conversations/list', z.object({ cursor: z.string().max(256).optional() }).strict(),
    ({ service, actor }, body) => listHostConversations(service, actor, body))
  endpoint('conversations/read', z.object({ conversationId: z.string().uuid(), instanceId: Instance, beforeTurnId: z.string().uuid().optional() }).strict(),
    ({ service, actor }, body) => readHostConversation(service, actor, body))
  endpoint('conversations/mark-read', z.object({ conversationId: z.string().uuid(),
    throughVersion: z.number().int().nonnegative() }).strict(),
  ({ service, actor }, body) => markHostConversationRead(service, actor, body))
  endpoint('turns/start', z.object({ conversationId: z.string().uuid().optional(),
    clientTurnId: z.string().uuid(), instanceId: Instance, text: z.string().trim().min(1).max(4000) }).strict(),
  ({ service, actor }, body) => startHostTurn(service, actor, body))
  endpoint('turns/round', z.object({ turnId: z.string().uuid(), roundIndex: z.number().int().min(0).max(23),
    input: SiteAgentChatInputSchema }).strict(), async ({ service, actor }, body) => {
    if (body.input.page.routeTemplate !== '/' || body.input.progress?.some((step) =>
      step.fromRouteTemplate !== '/' || step.toRouteTemplate !== '/')) {
      throw new SiteAgentError(
        'SITE_AGENT_ROUTE_UNSUPPORTED', 'Use the generic current-page surface.')
    }
    return answerHostTurnRound(service, actor, body)
  })
  endpoint('turns/claim', z.object({ turnId: z.string().uuid(), roundIndex: z.number().int().min(0).max(23),
    instanceId: Instance, actionDigest: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  ({ service, actor }, body) => claimHostTurnAction(service, actor, body))
  endpoint('turns/cards', z.object({ turnId:z.string().uuid(),roundIndex:z.number().int().min(0).max(23),
    instanceId:Instance,cards:z.array(SiteAgentHostResourceReferenceSchema).min(1).max(4) }).strict(),
  ({service,actor},body)=>recordHostTurnCards(service,actor,body))
  endpoint('turns/stop', z.object({ turnId: z.string().uuid(), instanceId: Instance,
    status: z.enum(['stopped','interrupted']) }).strict(),
  ({ service, actor }, body) => stopHostTurn(service, actor, body))
}
