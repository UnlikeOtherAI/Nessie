import type { AuthorizedActionContext } from '@nessie/schemas'
import { NewsletterError, type NewsletterScope } from '@nessie/team-admin'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { sendApiError } from '../../lib/api.js'
import { sendPersonDisplayError } from '../../lib/person-display-errors.js'
import { PublicOriginConfigError, resolvePublicOrigin } from '../../lib/public-origin.js'
import { createContactServiceDeps, type ContactServiceDeps } from '../../services/comms/contacts/deps.js'
import { ContactActionError } from '../../services/comms/contacts/errors.js'
import { CustomerImportError } from '../../services/comms/customer-import/errors.js'
import { resolveCommsConversationScope } from '../../services/comms/conversation-query.js'
import type { resolveCustomerProvider } from '../../services/comms/customer-provider-resolution.js'
import type { NewsletterAudienceLimits } from '../../services/comms/newsletter/audience.js'
import type { NewsletterTeamLogo } from '../../services/comms/newsletter/send-context.js'
import {
  createNewsletterMailboxDeliver,
  type NewsletterMailboxDeliver,
  type NewsletterTestDeps,
} from '../../services/comms/newsletter/test-send.js'
import { fetchUoaTeamAvatar, resolveUoaTeam, UoaAvatarUnavailableError } from '../../services/uoa-avatar.js'
import { requireMailMutationRequest } from '../connected-mail.js'
import { teamAvatarRelayCredentials } from '../team-avatar.js'
import type { RouteDeps } from '../types.js'
import { sendFileServiceError } from '../uploads.js'
import { deepCrmConnectionFor, sendCustomerProviderError } from './customer-read.js'
import { commsAdminBaseUrl } from './oauth-config.js'

/**
 * What every signed-in newsletter route starts from
 * (docs/standards/newsletter.md → "Who may do what"): the person, the team
 * they have selected while they are a live member of it, and the one way a
 * refusal is answered. Built once per registration, so the CRM reader's cache
 * lives in this closure and never at module scope.
 */

export const NEWSLETTER_ROOT = '/api/comms/newsletter'

export const NewsletterIdParams = z.object({ id: z.string().uuid() }).strict()

/** What the admin's client sends with a delete, so a bare cross-site DELETE changes nothing. */
export const NewsletterDeleteSchema = z.object({ delete: z.literal(true) }).strict()

export type NewsletterRouteOptions = {
  /** Tests bound a request's reading so an audience takes several. */
  audienceLimits?: Partial<NewsletterAudienceLimits>
  /** Tests put a mailbox that keeps the message here. */
  deliver?: NewsletterMailboxDeliver
  /** Tests answer for UOA here. */
  fetchTeamLogo?: (actor: AuthorizedActionContext) => Promise<NewsletterTeamLogo | null>
  /** Tests put a stub CRM here. */
  resolveProvider?: typeof resolveCustomerProvider
}

export type NewsletterRouteContext = {
  /** A signed-in person, or null with the reply already sent. */
  actorFor: (request: FastifyRequest, reply: FastifyReply) => AuthorizedActionContext | null
  adminOrigin: () => string
  /** The API's public origin: what a sent email's own addresses are built on. */
  apiOrigin: (request: FastifyRequest) => string
  contacts: ContactServiceDeps
  /** Answers a named refusal or an upstream failure; anything else is this code's fault and is thrown. */
  fail: (reply: FastifyReply, error: unknown) => FastifyReply
  /** A signed-in person making a change from a permitted origin; `emptyBody` for an action with no input. */
  mutatorFor: (
    request: FastifyRequest, reply: FastifyReply, mutation?: { emptyBody?: boolean },
  ) => AuthorizedActionContext | null
  /** The caller's team, or null when they have selected none they are a member of. */
  optionalScopeFor: (actor: AuthorizedActionContext) => Promise<NewsletterScope | null>
  options: NewsletterRouteOptions
  /** The caller's team, or null with `404` sent. */
  scopeFor: (actor: AuthorizedActionContext, reply: FastifyReply) => Promise<NewsletterScope | null>
  sending: NewsletterTestDeps
}

export const createNewsletterRouteContext = (
  deps: RouteDeps,
  options: NewsletterRouteOptions,
): NewsletterRouteContext => {
  const { prisma } = deps
  const actorFor: NewsletterRouteContext['actorFor'] = (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    return actor && deps.requireUserActor(actor, reply) ? actor : null
  }
  const optionalScopeFor: NewsletterRouteContext['optionalScopeFor'] = async (actor) => {
    const scope = await resolveCommsConversationScope(prisma, actor)
    const teamId = scope?.teamIds[0]
    return scope && teamId ? { organizationId: scope.organizationId, teamId,
      userId: scope.actorUserId, actorContext: actor } : null
  }
  return {
    actorFor,
    adminOrigin: () => commsAdminBaseUrl(deps.config),
    apiOrigin: (request) => resolvePublicOrigin(request, deps.config),
    contacts: createContactServiceDeps({
    personDisplays:deps.personDisplays,
      prisma,
      encryptionKeyRing: deps.encryptionKeyRing,
      deepCrm: deepCrmConnectionFor(deps),
      embeddingModel: deps.sharedModelClient?.embeddingModel ?? null,
      ...(options.resolveProvider ? { resolveProvider: options.resolveProvider } : {}),
    }),
    fail: (reply, error) => {
      if (sendPersonDisplayError(reply, error)) return reply
      if (error instanceof NewsletterError) {
        return sendApiError(reply, error.status, error.code, error.message, undefined, error.details)
      }
      if (sendCustomerProviderError(reply, error) || sendFileServiceError(reply, error)) return reply
      // The import's own gate, which a signup form's record is written under, answers as the import does.
      if (error instanceof CustomerImportError) return sendApiError(reply, error.status, error.code, error.message)
      // A form's own new list is refused as any new list is.
      if (error instanceof ContactActionError) {
        return sendApiError(reply, error.status, error.code, error.message, undefined, error.details)
      }
      if (error instanceof UoaAvatarUnavailableError) {
        return sendApiError(reply, 502, 'UOA_AVATAR_UNAVAILABLE', 'The team logo could not be read; try again')
      }
      if (error instanceof PublicOriginConfigError) {
        return sendApiError(reply, 500, 'PUBLIC_ORIGIN_NOT_CONFIGURED',
          'The server cannot determine its public origin; set NESSIE_API_PUBLIC_URL')
      }
      throw error
    },
    mutatorFor: (request, reply, mutation = {}) => {
      const actor = actorFor(request, reply)
      return actor && requireMailMutationRequest(request, reply, deps, mutation) ? actor : null
    },
    optionalScopeFor,
    options,
    scopeFor: async (actor, reply) => {
      const scope = await optionalScopeFor(actor)
      if (!scope) sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
      return scope
    },
    sending: {
      personDisplays: deps.personDisplays,
      authSecret: deps.authSecret,
      deliver: options.deliver ?? createNewsletterMailboxDeliver(prisma, deps.encryptionKeyRing),
      // The logo is the team's picture as UOA holds it, read as the person sending (`GET /api/team/avatar`).
      fetchTeamLogo: options.fetchTeamLogo ?? (async (actor) => {
        const team = await resolveUoaTeam(prisma, {
          organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
        })
        return team ? fetchUoaTeamAvatar(team, await teamAvatarRelayCredentials(actor, team,
          { assuranceResolver: deps.uoaAssuranceResolver })) : null
      }),
      fileService: deps.fileService,
      prisma,
    },
  }
}
