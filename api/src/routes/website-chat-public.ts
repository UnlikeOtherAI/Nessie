import { createHash } from 'node:crypto'

import {
  WebsiteChatConversationSchema,
  WebsiteChatEventSchema,
  WebsiteChatMessageSchema,
  WebsiteChatPublicConfigSchema,
  WebsiteChatStartInputSchema,
  WebsiteChatVisitorMessageInputSchema,
  type WebsiteChatConversation,
} from '@nessie/schemas'
import type { ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { createModelClient } from '@nessie/runtime'
import type { ModelConfig } from '@nessie/config'
import {
  intakeCommsWebMessage,
  teamScope,
  type CommsWebIntakeRefusal,
  type CommsWebIntakeStored,
} from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { isDraining } from '../lifecycle.js'
import { parseInput, sendApiError } from '../lib/api.js'
import {
  decodeWebsiteChatCursor,
  encodeWebsiteChatCursor,
  findVisitorByToken,
  hashVisitorToken,
  isVisitorConversation,
  latestEventId,
  mintVisitorToken,
  readBearerToken,
  readConversationFacts,
  readVisitorMessages,
  toWebsiteChatMessages,
  VISITOR_MESSAGE_SELECT,
  type AuthenticatedVisitor,
} from '../services/comms/website-chat-public/conversation.js'
import { pollWebsiteChatEvents, WEBSITE_CHAT_MAX_WAIT_MS } from '../services/comms/website-chat-public/events.js'
import {
  createHeldPolls, WEBSITE_CHAT_HELD_POLLS, type HeldPolls,
} from '../services/comms/website-chat-public/held-polls.js'
import {
  countAddressMessage, countConversationStart, countVisitorMessage,
} from '../services/comms/website-chat-public/limits.js'
import {
  canonicalWebsiteChatLocale,
  translateWebsiteChatWelcome,
} from '../services/comms/website-chat-public/welcome-translation.js'
import {
  parseWebsiteOrigin,
  WEBSITE_CHAT_PREFLIGHT_HEADERS,
  websiteChatCorsHeaders,
  websiteChatHostAllowed,
} from '../services/comms/website-chat-public/origin.js'
import {
  findAutoAgent,
  readAvailability,
  snapshotOf,
  type AutoAgent,
} from '../services/comms/website-chat-public/responder.js'
import { isWidgetChosenId, visitorFactsFor } from '../services/comms/website-chat-public/start-input.js'
import {
  loadPublicWidget,
  stampRefusedOrigin,
  stampSeen,
  type PublicWidget,
} from '../services/comms/website-chat-public/widget.js'
import type { RouteDeps } from './types.js'

/*
 * The website chat's public routes (docs/plans/2026-10-16-website-chat/api.md
 * → "Public routes"): what a visitor's browser calls from the team's own
 * website, with no session and no cookie. The key in the path is public; the
 * lock is the widget's Allowed websites, checked on every request before
 * anything else, and a visitor's bearer token after it. Every input is
 * hostile until a schema says otherwise; nothing a visitor wrote, nor their
 * name or email, is ever logged.
 *
 * CORS is answered here, not by the API-wide admin-origin policy, which
 * cannot know a widget's websites: every route says `cors: false`, which
 * `@fastify/cors` honours by leaving the route alone, and the hook below
 * sets `Access-Control-Allow-Origin` to the admitted page's exact origin.
 */

const BASE = '/api/widget/v1/:key'
/** A visitor's message is at most 2000 characters; nothing a widget sends needs more than this. */
const BODY_LIMIT = 16 * 1024
const ROUTE = { config: { public: true, cors: false } } as const
const READ = { ...ROUTE, exposeHeadRoute: false } as const

const KeyParamsSchema = z.object({ key: z.string() }).passthrough()
const ConversationParamsSchema = z.object({ key: z.string(), id: z.string() }).strict()
const EventsQuerySchema = z.object({
  after: z.string().max(64).optional(),
  wait: z.coerce.number().int().min(0).max(WEBSITE_CHAT_MAX_WAIT_MS).optional(),
}).strict()
const EventsAnswerSchema = z.object({ events: z.array(WebsiteChatEventSchema), cursor: z.string() }).strict()
const ConfigQuerySchema = z.object({ language: z.string().max(64).optional() }).strict()

type Admission = { widget: PublicWidget; origin: string }

const REFUSALS: Readonly<Record<CommsWebIntakeRefusal, { status: number; message: string }>> = {
  UNAVAILABLE: { status: 404, message: 'Not found' },
  NOT_FOUND: { status: 404, message: 'Not found' },
  CONVERSATION_RESOLVED: { status: 409, message: 'This conversation has ended; start a new one' },
  TOO_MANY_OPEN_CONVERSATIONS: { status: 409, message: 'Too many conversations are open' },
  CLIENT_ID_REUSED: { status: 409, message: 'This message id was already used in another conversation' },
  VISITOR_TOKEN_REQUIRED: { status: 401, message: 'Visitor token is missing or invalid' },
}

const refuse = (reply: FastifyReply, code: CommsWebIntakeRefusal): FastifyReply => {
  const refusal = REFUSALS[code]
  const apiCode = code === 'UNAVAILABLE' ? 'NOT_FOUND'
    : code === 'VISITOR_TOKEN_REQUIRED' ? 'VISITOR_TOKEN_INVALID'
      : code
  return sendApiError(reply, refusal.status, apiCode, refusal.message)
}

const tooMany = (reply: FastifyReply, retryAfterSeconds: number): FastifyReply => {
  reply.header('retry-after', String(Math.max(1, retryAfterSeconds)))
  return sendApiError(reply, 429, 'RATE_LIMITED', 'Too many requests')
}

const notFound = (reply: FastifyReply): FastifyReply => sendApiError(reply, 404, 'NOT_FOUND', 'Not found')

/** What the public family uses: the store, the shared limiter, the realtime publisher and this server's drain state. */
export type WebsiteChatPublicDeps = Pick<RouteDeps, 'prisma' | 'lifecycle'>
  & Partial<Pick<RouteDeps, 'humanAuthority'>>
  & {
    modelConfig?: ModelConfig
    ledgerIdentity?: RouteDeps['ledgerIdentity']
    rateLimiter: Pick<RouteDeps['rateLimiter'], 'check'>
    realtimeHub: Pick<RouteDeps['realtimeHub'], 'publishWs'>
    /** This replica's open events waits; a test passes its own. */
    heldPolls?: HeldPolls
    waitForNextRead?: Parameters<typeof pollWebsiteChatEvents>[0]['waitForNextRead']
    /** Narrow test seams; production uses the configured egress-pinned runtime client. */
    welcomeTranslation?: {
      createClient?: typeof createModelClient
      authorityDeps?: ResolveLiveEntitlementsDeps
    }
  }

export const registerWebsiteChatPublicRoutes = (app: FastifyInstance, deps: WebsiteChatPublicDeps): void => {
  const { prisma, rateLimiter, realtimeHub, lifecycle } = deps
  const heldPolls = deps.heldPolls ?? createHeldPolls()

  app.register(async (scope) => {
    // What the admission hook decided, for the handler of the same request; gone with the request.
    const admitted = new WeakMap<FastifyRequest, Admission>()
    const admission = (request: FastifyRequest): Admission => {
      const found = admitted.get(request)
      if (!found) throw new Error('WEBSITE_CHAT_REQUEST_NOT_ADMITTED')
      return found
    }

    // Before the body is read: the widget by its key, then the page by its origin.
    scope.addHook('onRequest', async (request, reply) => {
      reply.header('cache-control', 'no-store')
      const params = KeyParamsSchema.safeParse(request.params)
      const widget = params.success ? await loadPublicWidget(prisma, params.data.key) : null
      if (!widget) return notFound(reply)
      const page = parseWebsiteOrigin(request.headers.origin)
      if (!page || !websiteChatHostAllowed(page.hostname, widget.limits.allowedDomains)) {
        if (page) {
          await stampRefusedOrigin(prisma, { endpointId: widget.endpointId, origin: page.origin, now: new Date() })
        }
        return sendApiError(reply, 403, 'ORIGIN_NOT_ALLOWED', 'This website may not load this chat')
      }
      reply.headers(websiteChatCorsHeaders(page.origin))
      // Turned off in the admin: refused after the CORS headers, so the widget can read why and take itself down.
      if (widget.limits.hiddenOnWebsites) {
        return sendApiError(reply, 404, 'WIDGET_TURNED_OFF', 'This chat is turned off')
      }
      admitted.set(request, { widget, origin: page.origin })
      return undefined
    })

    /** The visitor the bearer names, and the conversation theirs; null once the refusal is sent. */
    const visitorConversation = async (
      request: FastifyRequest,
      reply: FastifyReply,
      widget: PublicWidget,
    ): Promise<{ visitor: AuthenticatedVisitor; conversationId: string } | null> => {
      const token = readBearerToken(request.headers.authorization)
      const visitor = token ? await findVisitorByToken(prisma, { endpointId: widget.endpointId, token }) : null
      if (!visitor) {
        sendApiError(reply, 401, 'VISITOR_TOKEN_INVALID', 'This conversation is not available')
        return null
      }
      const params = ConversationParamsSchema.safeParse(request.params)
      const conversationId = params.success ? params.data.id : ''
      if (!await isVisitorConversation(prisma, { endpointId: widget.endpointId, visitor, conversationId })) {
        notFound(reply)
        return null
      }
      return { visitor, conversationId }
    }

    /** A conversation as the widget resumes it: newest event first, so nothing committed later is skipped. */
    const conversationAnswer = async (
      conversationId: string,
      visitorToken: string,
      agent: AutoAgent | null,
    ): Promise<WebsiteChatConversation | null> => {
      const eventId = await latestEventId(prisma, conversationId)
      const [facts, messages] = await Promise.all([
        readConversationFacts(prisma, conversationId),
        readVisitorMessages(prisma, conversationId),
      ])
      if (!facts) return null
      const snapshot = snapshotOf(facts, agent)
      return WebsiteChatConversationSchema.parse({
        conversationId, visitorToken, ...snapshot, messages,
        cursor: encodeWebsiteChatCursor({ eventId, ...snapshot }),
      })
    }

    /** The Inbox hears of it after commit, content-free, as every Clients change is announced. */
    const announce = async (request: FastifyRequest, stored: CommsWebIntakeStored): Promise<void> => {
      if (stored.outcome !== 'stored') return
      await realtimeHub.publishWs([teamScope(stored.organizationId, stored.teamId)], {
        event: 'comms.updated', data: { endpointId: stored.endpointId, conversationId: stored.conversationId },
      }).catch((error: unknown) => request.log.warn({ err: error }, 'website chat intake broadcast failed'))
    }

    scope.options(`${BASE}/*`, ROUTE, async (_request, reply) =>
      reply.code(204).headers(WEBSITE_CHAT_PREFLIGHT_HEADERS).send())

    scope.get(`${BASE}/config`, READ, async (request, reply) => {
      const { widget: admittedWidget, origin } = admission(request)
      const query = ConfigQuerySchema.safeParse(request.query)
      const locale = query.success ? canonicalWebsiteChatLocale(query.data.language) : null
      let translated: Awaited<ReturnType<typeof translateWebsiteChatWelcome>> = null
      if (locale && !admittedWidget.appearance.localization) {
        translated = await translateWebsiteChatWelcome(prisma, {
          ip: request.ip,
          key: admittedWidget.key,
          locale,
          origin,
          endpointId: admittedWidget.endpointId,
          ...(deps.modelConfig ? { modelConfig: deps.modelConfig } : {}),
          ledgerIdentity: deps.ledgerIdentity ?? null,
          humanAuthority: deps.humanAuthority,
          logger: request.log,
          rateLimiter,
          ...deps.welcomeTranslation,
        })
      }
      const widget = await loadPublicWidget(prisma, admittedWidget.key)
      if (!widget || widget.endpointId !== admittedWidget.endpointId) return notFound(reply)
      if (!websiteChatHostAllowed(new URL(origin).hostname, widget.limits.allowedDomains)) {
        return sendApiError(reply, 403, 'ORIGIN_NOT_ALLOWED', 'This website may not load this chat')
      }
      const now = new Date()
      const agent = await findAutoAgent(prisma, widget, { humanAuthority: deps.humanAuthority,
        assuranceResolver: deps.humanAuthority?.assuranceResolver })
      const availability = await readAvailability(prisma, { ...widget, agent, now })
      await stampSeen(prisma, { widget, origin, now })
      const appearance = translated && translated.welcomeRevision === widget.welcomeRevision
        && translated.sourceHash === createHash('sha256').update(widget.appearance.welcome).digest('hex')
        ? { ...widget.appearance, welcome: translated.welcome }
        : widget.appearance
      return WebsiteChatPublicConfigSchema.parse({
        key: widget.key,
        appearance,
        intake: widget.intake,
        // A name and nothing else: no avatar address, no id, nothing private to the team.
        responder: { displayName: widget.displayName, agent: agent ? { name: agent.name, avatarUrl: null } : null },
        availability,
      })
    })

    scope.post(`${BASE}/conversations`, { ...ROUTE, bodyLimit: BODY_LIMIT }, async (request, reply) => {
      const { widget, origin } = admission(request)
      const input = parseInput(WebsiteChatStartInputSchema, request.body, reply)
      if (!input) return reply
      const now = new Date()
      const checked = visitorFactsFor(input, { intake: widget.intake, appearance: widget.appearance, origin })
      if ('refused' in checked) {
        const { status, code, message, field } = checked.refused
        return sendApiError(reply, status, code, message, field)
      }
      const limit = await countConversationStart(rateLimiter, { endpointId: widget.endpointId, ip: request.ip })
      if (limit.limited) return tooMany(reply, limit.retryAfterSeconds)
      const fromAddress = await countAddressMessage(rateLimiter, { endpointId: widget.endpointId, ip: request.ip })
      if (fromAddress.limited) return tooMany(reply, fromAddress.retryAfterSeconds)
      const presented = readBearerToken(request.headers.authorization)
      const token = mintVisitorToken()
      const result = await intakeCommsWebMessage(prisma, {
        kind: 'start', endpointId: widget.endpointId, visitor: checked.facts, tokenHash: token.hash,
        presentedTokenHash: presented ? hashVisitorToken(presented) : null,
        text: input.message, now,
      })
      if (result.outcome === 'refused') return refuse(reply, result.code)
      await announce(request, result)
      const effectiveToken = result.reusedToken && presented ? presented : token.token
      const answer = await conversationAnswer(result.conversationId, effectiveToken,
        await findAutoAgent(prisma, widget, { humanAuthority: deps.humanAuthority,
        assuranceResolver: deps.humanAuthority?.assuranceResolver }))
      return answer ? reply.code(201).send(answer) : notFound(reply)
    })

    scope.get(`${BASE}/conversations/:id`, READ, async (request, reply) => {
      const { widget } = admission(request)
      const found = await visitorConversation(request, reply, widget)
      if (!found) return reply
      const token = readBearerToken(request.headers.authorization) ?? ''
      const answer = await conversationAnswer(found.conversationId, token,
        await findAutoAgent(prisma, widget, { humanAuthority: deps.humanAuthority,
        assuranceResolver: deps.humanAuthority?.assuranceResolver }))
      return answer ?? notFound(reply)
    })

    scope.post(`${BASE}/conversations/:id/messages`, { ...ROUTE, bodyLimit: BODY_LIMIT }, async (request, reply) => {
      const { widget } = admission(request)
      const found = await visitorConversation(request, reply, widget)
      if (!found) return reply
      const input = parseInput(WebsiteChatVisitorMessageInputSchema, request.body, reply)
      if (!input) return reply
      if (!isWidgetChosenId(input.clientId)) {
        return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Not a message id this chat makes', 'clientId')
      }
      const limit = await countVisitorMessage(rateLimiter, found.conversationId)
      if (limit.limited) return tooMany(reply, limit.retryAfterSeconds)
      const fromAddress = await countAddressMessage(rateLimiter, { endpointId: widget.endpointId, ip: request.ip })
      if (fromAddress.limited) return tooMany(reply, fromAddress.retryAfterSeconds)
      const result = await intakeCommsWebMessage(prisma, {
        kind: 'message', endpointId: widget.endpointId, visitorRowId: found.visitor.id,
        conversationId: found.conversationId, clientId: input.clientId, text: input.text,
      })
      if (result.outcome === 'refused') return refuse(reply, result.code)
      await announce(request, result)
      const row = await prisma.commsMessage.findUniqueOrThrow({
        where: { id: result.messageId }, select: VISITOR_MESSAGE_SELECT,
      })
      const [message] = await toWebsiteChatMessages(prisma, [row])
      return reply.code(result.outcome === 'stored' ? 201 : 200).send(WebsiteChatMessageSchema.parse(message))
    })

    scope.get(`${BASE}/conversations/:id/events`, READ, async (request, reply) => {
      const { widget } = admission(request)
      const found = await visitorConversation(request, reply, widget)
      if (!found) return reply
      const query = parseInput(EventsQuerySchema, request.query, reply, 'query')
      if (!query) return reply
      const after = query.after === undefined ? null : decodeWebsiteChatCursor(query.after)
      if (query.after !== undefined && !after) {
        return sendApiError(reply, 400, 'CURSOR_INVALID', 'The events position is not one this chat gave', 'after')
      }
      const waitMs = query.wait ?? 0
      const release = waitMs > 0 ? heldPolls.hold({ conversationId: found.conversationId, ip: request.ip }) : () => {}
      if (!release) return tooMany(reply, WEBSITE_CHAT_HELD_POLLS.retryAfterSeconds)
      // The visitor closing the page ends the wait: nothing is left holding a connection for nobody.
      const gone = new AbortController()
      const onClose = (): void => gone.abort()
      reply.raw.once('close', onClose)
      try {
        const answer = await pollWebsiteChatEvents({
          prisma,
          conversationId: found.conversationId,
          agent: await findAutoAgent(prisma, widget, { humanAuthority: deps.humanAuthority,
        assuranceResolver: deps.humanAuthority?.assuranceResolver }),
          after,
          waitMs,
          signal: gone.signal,
          draining: () => isDraining(lifecycle),
          waitForNextRead: deps.waitForNextRead,
        })
        return EventsAnswerSchema.parse(answer)
      } finally {
        reply.raw.off('close', onClose)
        release()
      }
    })
  })
}
