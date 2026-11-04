import type { AuthorizedActionContext } from '@nessie/schemas'
import { OutreachError, type CommsSmsRuntime, type OutreachScope } from '@nessie/team-admin'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { sendApiError } from '../../lib/api.js'
import { createContactServiceDeps } from '../../services/comms/contacts/deps.js'
import { resolveCommsConversationScope } from '../../services/comms/conversation-query.js'
import type { resolveCustomerProvider } from '../../services/comms/customer-provider-resolution.js'
import { OutreachForbiddenError } from '../../services/comms/outreach/authority.js'
import { createOutreachQuoter } from '../../services/comms/outreach/quote.js'
import type { OutreachAudienceLimits, OutreachServices } from '../../services/comms/outreach/services.js'
import { createOutreachTranslator } from '../../services/comms/outreach/translate.js'
import { CommsTranslationError } from '../../services/comms/translation.js'
import { requireMailMutationRequest } from '../connected-mail.js'
import type { RouteDeps } from '../types.js'
import { deepCrmConnectionFor, sendCustomerProviderError } from './customer-read.js'

/**
 * What every outreach route starts from (docs/standards/outreach.md → "Who
 * may do what"): the person, the team they have selected while they are a live
 * member of it, and the one way a refusal is answered.
 */

export const OUTREACH_ROOT = '/api/comms/outreach'

/** One refusal mapper for batches, templates and WhatsApp submission. */
export const outreachRouteFailure = (reply: FastifyReply, error: unknown): FastifyReply => {
  if (error instanceof OutreachError) {
    return sendApiError(reply, error.status, error.code, error.message, undefined, error.details)
  }
  if (error instanceof OutreachForbiddenError) return sendApiError(reply, 403, 'FORBIDDEN', error.message)
  if (error instanceof CommsTranslationError) return sendApiError(reply, error.status, error.code, error.message)
  if (sendCustomerProviderError(reply, error)) return reply
  throw error
}

export const OutreachIdParams = z.object({ id: z.string().uuid() }).strict()

export type OutreachServiceOptions = {
  /** Tests bound a call's reading so an audience takes several. */
  audienceLimits?: Partial<OutreachAudienceLimits>
  /** Tests put a stub CRM here. */
  resolveProvider?: typeof resolveCustomerProvider
  /** Tests answer for the team's translation here. */
  translatorFor?: OutreachServices['translatorFor']
  /** Tests answer for the SMS price here. */
  quoteFor?: OutreachServices['quoteFor']
}

/**
 * The outreach services over the API's own dependencies. The routes, the
 * approval routes and the maintenance sweep each build one: the CRM reader's
 * cache is per instance, and `sms` is the SMS runtime when the caller has it.
 */
export const createOutreachServices = (
  deps: RouteDeps,
  input: { sms: CommsSmsRuntime | null; logger: { warn: (bindings: unknown, message: string) => void } },
  options: OutreachServiceOptions = {},
): OutreachServices => ({
  audienceLimits: options.audienceLimits ?? {},
  contacts: createContactServiceDeps({
    deepCrm: deepCrmConnectionFor(deps),
    embeddingModel: deps.sharedModelClient?.embeddingModel ?? null,
    encryptionKeyRing: deps.encryptionKeyRing,
    personDisplays: deps.personDisplays,
    prisma: deps.prisma,
    ...(options.resolveProvider ? { resolveProvider: options.resolveProvider } : {}),
  }),
  prisma: deps.prisma,
  quoteFor: options.quoteFor ?? createOutreachQuoter({ assuranceResolver: deps.uoaAssuranceResolver,
    logger: input.logger, prisma: deps.prisma, sms: input.sms }),
  translatorFor: options.translatorFor ?? createOutreachTranslator({ config: deps.config.model,
    ledgerIdentity: deps.ledgerIdentity, logger: input.logger, prisma: deps.prisma }),
})

/**
 * The same services, made the first time an approval effect asks for them:
 * the approval routes and the maintenance sweep need them only for an
 * outreach batch's Send, and build nothing until one is pressed.
 */
export const lazyOutreachServices = (
  deps: RouteDeps,
  input: Parameters<typeof createOutreachServices>[1],
  options: OutreachServiceOptions = {},
): (() => OutreachServices) => {
  let services: OutreachServices | undefined
  return () => (services ??= createOutreachServices(deps, input, options))
}

export type OutreachRouteContext = {
  /** A signed-in person, or null with the reply already sent. */
  actorFor: (request: FastifyRequest, reply: FastifyReply) => AuthorizedActionContext | null
  /** A signed-in person making a change from a permitted origin; `emptyBody` for an action with no input. */
  mutatorFor: (
    request: FastifyRequest, reply: FastifyReply, mutation?: { emptyBody?: boolean },
  ) => AuthorizedActionContext | null
  /** The caller's team, or null when they have selected none they are a live member of. */
  optionalScopeFor: (actor: AuthorizedActionContext) => Promise<OutreachScope | null>
  /** The caller's team, or null with `404` sent. */
  scopeFor: (actor: AuthorizedActionContext, reply: FastifyReply) => Promise<OutreachScope | null>
  /** Answers a named refusal or an upstream failure; anything else is this code's fault and is thrown. */
  fail: (reply: FastifyReply, error: unknown) => FastifyReply
  services: OutreachServices
}

export const createOutreachRouteContext = (deps: RouteDeps, services: OutreachServices): OutreachRouteContext => {
  const actorFor: OutreachRouteContext['actorFor'] = (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    return actor && deps.requireUserActor(actor, reply) ? actor : null
  }
  const optionalScopeFor: OutreachRouteContext['optionalScopeFor'] = async (actor) => {
    const scope = await resolveCommsConversationScope(deps.prisma, actor)
    const teamId = scope?.teamIds[0]
    return scope && teamId ? { actorContext: actor, organizationId: scope.organizationId, teamId,
      userId: scope.actorUserId } : null
  }
  return {
    actorFor,
    fail: outreachRouteFailure,
    mutatorFor: (request, reply, mutation = {}) => {
      const actor = actorFor(request, reply)
      return actor && requireMailMutationRequest(request, reply, deps, mutation) ? actor : null
    },
    optionalScopeFor,
    scopeFor: async (actor, reply) => {
      const scope = await optionalScopeFor(actor)
      if (!scope) sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
      return scope
    },
    services,
  }
}
