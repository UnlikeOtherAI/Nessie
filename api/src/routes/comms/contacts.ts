import {
  CommsContactCountsQuerySchema,
  CommsContactCountsSchema,
  CommsContactAssignInputSchema,
  CommsContactAssignResultSchema,
  CommsContactAssignmentsQuerySchema,
  CommsContactAssignmentsResponseSchema,
  CommsContactDetailSchema,
  CommsContactLinkInputSchema,
  CommsContactListQuerySchema,
  CommsContactListResponseSchema,
  CommsContactMergeInputSchema,
  CommsContactMergeResultSchema,
  CommsContactRecordLinkSchema,
  CommsContactSearchQuerySchema,
  CommsContactSearchResponseSchema,
  CommsContactSplitInputSchema,
  CommsContactSplitResultSchema,
  CommsContactUnlinkInputSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { sendUoaAuthorityError } from '../../lib/uoa-authority-errors.js'
import { resolveCommsConversationScope } from '../../services/comms/conversation-query.js'
import type { resolveCustomerProvider } from '../../services/comms/customer-provider-resolution.js'
import type { resolveCrmRecordProvider } from '../../services/comms/crm-records/resolution.js'
import { CrmRecordError } from '../../services/comms/crm-records/provider.js'
import { assignContactIdentity, listIdentitiesForTarget } from '../../services/comms/contacts/assignment.js'
import { contactStandings, loadVisibleContact } from '../../services/comms/contacts/access.js'
import { createContactServiceDeps, type ContactServiceDeps } from '../../services/comms/contacts/deps.js'
import { loadContactDetail } from '../../services/comms/contacts/detail.js'
import { contactNotFound } from '../../services/comms/contacts/errors.js'
import { sendContactActionError, sendContactForbidden } from './contact-http.js'
import { countContacts, listContacts, searchContacts } from '../../services/comms/contacts/list.js'
import { mergeContacts } from '../../services/comms/contacts/merge.js'
import { linkContactRecord, unlinkContactRecord } from '../../services/comms/contacts/record-links.js'
import { splitContactIdentity } from '../../services/comms/contacts/unmerge.js'
import { publishContactChange } from '../../services/comms/contacts/realtime.js'
import type { RouteDeps } from '../types.js'
import { requireMailMutationRequest } from '../connected-mail.js'
import { registerCommsContactListRoutes } from './contact-lists.js'
import { registerCommsContactMergeRoutes } from './contact-merges.js'
import { registerCommsContactSuggestionRoutes } from './contact-suggestions.js'
import { deepCrmConnectionFor, sendCustomerProviderError } from './customer-read.js'

export type ContactRouteDeps = Omit<Pick<RouteDeps,
  'prisma' | 'encryptionKeyRing' | 'requireActorContext' | 'requireUserActor' | 'parseHeaderValue'
  | 'allowedCorsOrigins' | 'isJsonContentType' | 'realtimeHub' | 'localInferenceRelay'
  | 'deepCrmMcpIdentity'>, 'realtimeHub' | 'localInferenceRelay'> & {
  config: { mode: RouteDeps['config']['mode']; integrations: { deepCrmMcpUrl: string } }
  sharedModelClient: { embeddingModel: string } | null
  realtimeHub: Pick<RouteDeps['realtimeHub'], 'publishWs'>
  localInferenceRelay: Pick<RouteDeps['localInferenceRelay'], 'authorizesWorker'>
}

/**
 * Contacts (docs/plans/2026-09-28-comms/contact-identities/api.md). Reading
 * follows the caller's selected Clients team;
 * every change is a person's, from a permitted browser origin, and needs
 * `manager` on every endpoint the contact was reached through.
 */

const IdParams = z.object({ id: z.string().uuid() }).strict()
const SplitParams = z.object({ id: z.string().uuid(), identityId: z.string().uuid() }).strict()

export type ContactRouteHelpers = {
  contacts: ContactServiceDeps
  /** A signed-in person, or null with the reply already sent. */
  actorFor: (request: FastifyRequest, reply: FastifyReply) => AuthorizedActionContext | null
  /** A signed-in person making a change from a permitted origin. */
  mutatorFor: (request: FastifyRequest, reply: FastifyReply) => AuthorizedActionContext | null
  /** Answer a named refusal or a CRM failure; false when the error is neither. */
  sendKnownError: (reply: FastifyReply, error: unknown) => boolean
  publishChange: (organizationId: string, teamId: string) => Promise<void>
}

export const registerCommsContactRoutes = (
  app: FastifyInstance,
  deps: ContactRouteDeps,
  options: { resolveProvider?: typeof resolveCustomerProvider;
    resolveRecordProvider?: typeof resolveCrmRecordProvider } = {},
): void => {
  const contacts = createContactServiceDeps({
    prisma: deps.prisma,
    encryptionKeyRing: deps.encryptionKeyRing,
    deepCrm: deepCrmConnectionFor(deps),
    embeddingModel: deps.sharedModelClient?.embeddingModel ?? null,
    ...(options.resolveProvider ? { resolveProvider: options.resolveProvider } : {}),
    ...(options.resolveRecordProvider ? { resolveRecordProvider: options.resolveRecordProvider } : {}),
  })
  const actorFor: ContactRouteHelpers['actorFor'] = (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    return actor && deps.requireUserActor(actor, reply) ? actor : null
  }
  const helpers: ContactRouteHelpers = {
    contacts,
    actorFor,
    mutatorFor: (request, reply) => {
      const actor = actorFor(request, reply)
      return actor && requireMailMutationRequest(request, reply, deps) ? actor : null
    },
    sendKnownError: (reply, error) => {
      if (sendUoaAuthorityError(reply, error)) return true
      if (sendContactActionError(reply, error) || sendCustomerProviderError(reply, error)) return true
      if (error instanceof CrmRecordError) {
        sendApiError(reply, error.status, error.code, error.code)
        return true
      }
      return false
    },
    publishChange: async (organizationId, teamId) => {
      try { await publishContactChange(deps.realtimeHub, organizationId, teamId) }
      catch (error) { app.log.warn({ error }, 'Contact update broadcast failed') }
    },
  }
  const { prisma } = deps

  /** The caller's scope; answers 404 for a team outside it. */
  const scopeFor = async (actor: AuthorizedActionContext, reply: FastifyReply, teamId?: string) => {
    const scope = await resolveCommsConversationScope(prisma, actor, teamId)
    if (!scope) sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
    return scope
  }

  app.get('/api/comms/contacts', async (request, reply) => {
    const actor = actorFor(request, reply)
    const query = actor && parseInput(CommsContactListQuerySchema, request.query, reply, 'query')
    if (!actor || !query) return reply
    if (query.view === 'suggestions') {
      return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Merge suggestions are listed by /api/comms/contact-suggestions')
    }
    if (query.stage && !query.teamId) {
      return sendApiError(reply, 400, 'VALIDATION_ERROR', 'A lifecycle stage needs a team')
    }
    // A list is one way of narrowing; a stage, an account or a search is another.
    if (query.listId && (query.stage || query.endpointId || query.q?.trim())) {
      return sendApiError(reply, 400, 'VALIDATION_ERROR', 'A contact list is read without another filter')
    }
    // A stage and a list are CRM records; a contact not in the CRM has neither.
    if (query.view === 'unlinked' && (query.stage || query.listId)) {
      return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Contacts not in the CRM have no stage or list')
    }
    const scope = await scopeFor(actor, reply, query.teamId)
    if (!scope) return reply
    if (query.endpointId && !scope.endpoints.some((endpoint) => endpoint.id === query.endpointId)) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    }
    try {
      return createApiResponse(CommsContactListResponseSchema.parse(
        // parseInput types the schema's input side; the defaults have applied.
        // `all` is the People list's older name, kept for saved links.
        await listContacts(contacts, actor, scope, {
          ...query, view: query.view === 'unlinked' ? 'unlinked' : 'people', sort: query.sort ?? 'lastSeen',
        }),
      ))
    } catch (error) {
      if (helpers.sendKnownError(reply, error)) return reply
      throw error
    }
  })

  app.get('/api/comms/contacts/counts', async (request, reply) => {
    const actor = actorFor(request, reply)
    const query = actor && parseInput(CommsContactCountsQuerySchema, request.query, reply, 'query')
    const scope = actor && query && await scopeFor(actor, reply, query.teamId)
    if (!actor || !query || !scope) return reply
    return createApiResponse(CommsContactCountsSchema.parse(
      await countContacts(contacts, actor, query.teamId ? [query.teamId] : scope.teamIds),
    ))
  })

  app.get('/api/comms/contacts/search', async (request, reply) => {
    const actor = actorFor(request, reply)
    const query = actor && parseInput(CommsContactSearchQuerySchema, request.query, reply, 'query')
    const scope = actor && query && await scopeFor(actor, reply, query.teamId)
    if (!actor || !query || !scope) return reply
    return createApiResponse(CommsContactSearchResponseSchema.parse({
      contacts: await searchContacts(contacts, actor, scope, query),
    }))
  })

  app.get('/api/comms/contact-assignments', async (request, reply) => {
    const actor = actorFor(request, reply)
    const query = actor && parseInput(CommsContactAssignmentsQuerySchema, request.query, reply, 'query')
    if (!actor || !query) return reply
    try {
      return createApiResponse(CommsContactAssignmentsResponseSchema.parse(
        await listIdentitiesForTarget(contacts, actor, query.teamId, query),
      ))
    } catch (error) {
      if (helpers.sendKnownError(reply, error)) return reply
      throw error
    }
  })

  app.get('/api/comms/contacts/:id', async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const scope = actor && params && await scopeFor(actor, reply)
    if (!actor || !params || !scope) return reply
    const detail = await loadContactDetail(contacts, actor, scope, params.id)
    if (!detail) {
      helpers.sendKnownError(reply, contactNotFound())
      return reply
    }
    return createApiResponse(CommsContactDetailSchema.parse(detail))
  })

  /** A visible contact the caller may act on, or null with the reply sent. */
  const actionable = async (actor: AuthorizedActionContext, reply: FastifyReply, contactId: string) => {
    const contact = await loadVisibleContact(prisma, actor, contactId)
    if (!contact) {
      helpers.sendKnownError(reply, contactNotFound())
      return null
    }
    const standing = (await contactStandings(prisma, actor, [contact.id])).get(contact.id)!
    if (!standing.canAct) {
      sendContactForbidden(reply, standing)
      return null
    }
    return contact
  }

  app.put('/api/comms/contacts/:id/record-link', async (request, reply) => {
    const actor = helpers.mutatorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const body = params && parseInput(CommsContactLinkInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    const contact = await actionable(actor, reply, params.id)
    if (!contact) return reply
    try {
      const link = await linkContactRecord(contacts, actor, contact, body)
      await helpers.publishChange(contact.organizationId, contact.teamId)
      return reply.code(201).send(createApiResponse(CommsContactRecordLinkSchema.parse(link)))
    } catch (error) {
      if (helpers.sendKnownError(reply, error)) return reply
      throw error
    }
  })

  app.put('/api/comms/contacts/:id/identities/:identityId/assignment', async (request, reply) => {
    const actor = helpers.mutatorFor(request, reply)
    const params = actor && parseInput(SplitParams, request.params, reply, 'params')
    const body = params && parseInput(CommsContactAssignInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    try {
      const result = await assignContactIdentity(contacts, actor, params.id, params.identityId, body)
      if (actor.tenant.teamId) await helpers.publishChange(actor.tenant.organizationId, actor.tenant.teamId)
      return createApiResponse(CommsContactAssignResultSchema.parse(result))
    } catch (error) {
      if (helpers.sendKnownError(reply, error)) return reply
      throw error
    }
  })

  app.delete('/api/comms/contacts/:id/record-link', async (request, reply) => {
    const actor = helpers.mutatorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const body = params && parseInput(CommsContactUnlinkInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    const contact = await actionable(actor, reply, params.id)
    if (!contact) return reply
    try {
      await unlinkContactRecord(contacts, actor, contact)
      await helpers.publishChange(contact.organizationId, contact.teamId)
      return reply.code(204).send()
    } catch (error) {
      if (helpers.sendKnownError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/comms/contacts/:id/merge', async (request, reply) => {
    const actor = helpers.mutatorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const body = params && parseInput(CommsContactMergeInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    const survivor = await loadVisibleContact(prisma, actor, params.id)
    if (!survivor) {
      helpers.sendKnownError(reply, contactNotFound())
      return reply
    }
    try {
      const { result } = await mergeContacts(contacts, actor, survivor, body)
      await helpers.publishChange(survivor.organizationId, survivor.teamId)
      if (result.crm.state === 'approval_required') {
        // The local merge stands; the CRM step waits for DeepCRM's approval.
        return sendApiError(reply, 409, 'CRM_APPROVAL_REQUIRED',
          'The contacts were merged; DeepCRM needs an approval before it merges the records.',
          undefined, CommsContactMergeResultSchema.parse(result))
      }
      return createApiResponse(CommsContactMergeResultSchema.parse(result))
    } catch (error) {
      if (helpers.sendKnownError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/comms/contacts/:id/identities/:identityId/split', async (request, reply) => {
    const actor = helpers.mutatorFor(request, reply)
    const params = actor && parseInput(SplitParams, request.params, reply, 'params')
    const body = params && parseInput(CommsContactSplitInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    const contact = await loadVisibleContact(prisma, actor, params.id)
    if (!contact) {
      helpers.sendKnownError(reply, contactNotFound())
      return reply
    }
    try {
      const created = await splitContactIdentity(contacts, actor, contact, params.identityId)
      await helpers.publishChange(contact.organizationId, contact.teamId)
      return reply.code(201).send(createApiResponse(CommsContactSplitResultSchema.parse(created)))
    } catch (error) {
      if (helpers.sendKnownError(reply, error)) return reply
      throw error
    }
  })

  registerCommsContactSuggestionRoutes(app, deps, helpers)
  registerCommsContactMergeRoutes(app, deps, helpers)
  registerCommsContactListRoutes(app, deps, helpers)
}
