import { selectedTeamIdOf } from '@nessie/db'
import {
  CommsContactListDeleteInputSchema,
  CommsContactListInputSchema,
  CommsContactListMembersInputSchema,
  CommsContactListMembersResultSchema,
  CommsContactListSchema,
  CommsContactListsResponseSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import {
  addContactListRecords,
  createContactList,
  deleteContactList,
  listContactLists,
  removeContactListRecords,
  renameContactList,
  readContactList,
} from '../../services/comms/contact-lists/service.js'
import { visibleCommsTeamIds } from '../../services/comms/access.js'
import { publishContactChange } from '../../services/comms/contacts/realtime.js'
import { resolveCommsConversationScope } from '../../services/comms/conversation-query.js'
import type { RouteDeps } from '../types.js'
import type { ContactRouteHelpers } from './contacts.js'

/**
 * Contact lists (docs/standards/comms-contact-lists.md): the selected team's
 * named sets of the people in its CRM. Any live member of the team reads and
 * changes them; every change is a person's, from a permitted browser origin.
 * A list's members are read through `GET /api/v1/comms/contacts?listId=`.
 */

const IdParams = z.object({ id: z.string().uuid() }).strict()

export const registerCommsContactListRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  helpers: ContactRouteHelpers,
): void => {
  const { prisma } = deps
  const { contacts } = helpers

  /** The caller's Clients scope: their selected team while they are a live member of it. */
  const scopeFor = async (actor: AuthorizedActionContext, reply: FastifyReply) => {
    const scope = await resolveCommsConversationScope(prisma, actor)
    if (!scope || scope.teamIds.length === 0) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
      return null
    }
    return scope
  }

  app.get('/api/v1/comms/contact-lists', async (request, reply) => {
    const actor = helpers.actorFor(request, reply)
    if (!actor) return reply
    // A person outside every Clients team has no lists, which is an empty answer, not a refusal.
    const scope = await resolveCommsConversationScope(prisma, actor)
    return createApiResponse(CommsContactListsResponseSchema.parse({
      lists: scope ? await listContactLists(contacts, actor, scope) : [],
    }))
  })

  app.get('/api/v1/comms/contact-lists/:id', async (request, reply) => {
    const actor = helpers.actorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const teams = actor && params && await visibleCommsTeamIds(prisma, actor)
    const scope = actor && teams && { organizationId: actor.tenant.organizationId,
      actorUserId: actor.actor.actorId, teamIds: teams, endpoints: [] }
    if (!actor || !params || !scope) return reply
    try {
      return createApiResponse(CommsContactListSchema.parse(await readContactList(contacts, actor, scope, params.id)))
    }
    catch (error) {
      if (helpers.sendKnownError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/v1/comms/contact-lists', async (request, reply) => {
    const actor = helpers.mutatorFor(request, reply)
    const body = actor && parseInput(CommsContactListInputSchema, request.body, reply)
    const scope = actor && body && await scopeFor(actor, reply)
    if (!actor || !body || !scope) return reply
    try {
      const list = await createContactList(contacts, actor, scope, body.name)
      const teamId = selectedTeamIdOf(actor.tenant) ?? scope.teamIds[0]!
      void publishContactChange(deps.realtimeHub, scope.organizationId, teamId).catch(() => {})
      return reply.code(201).send(createApiResponse(CommsContactListSchema.parse(list)))
    } catch (error) {
      if (helpers.sendKnownError(reply, error)) return reply
      throw error
    }
  })

  app.patch('/api/v1/comms/contact-lists/:id', async (request, reply) => {
    const actor = helpers.mutatorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const body = params && parseInput(CommsContactListInputSchema, request.body, reply)
    const scope = actor && body && await scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      const renamed = await renameContactList(contacts, actor, scope, params.id, body.name)
      const teamId = selectedTeamIdOf(actor.tenant) ?? scope.teamIds[0]!
      void publishContactChange(deps.realtimeHub, scope.organizationId, teamId).catch(() => {})
      return createApiResponse(CommsContactListSchema.parse(renamed))
    } catch (error) {
      if (helpers.sendKnownError(reply, error)) return reply
      throw error
    }
  })

  app.delete('/api/v1/comms/contact-lists/:id', async (request, reply) => {
    const actor = helpers.mutatorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const body = params && parseInput(CommsContactListDeleteInputSchema, request.body, reply)
    const scope = actor && body && await scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      await deleteContactList(contacts, actor, scope, params.id)
      const teamId = selectedTeamIdOf(actor.tenant) ?? scope.teamIds[0]!
      void publishContactChange(deps.realtimeHub, scope.organizationId, teamId).catch(() => {})
      return reply.code(204).send()
    } catch (error) {
      if (helpers.sendKnownError(reply, error)) return reply
      throw error
    }
  })

  for (const [method, change] of [['post', addContactListRecords], ['delete', removeContactListRecords]] as const) {
    app[method]('/api/v1/comms/contact-lists/:id/members', async (request, reply) => {
      const actor = helpers.mutatorFor(request, reply)
      const params = actor && parseInput(IdParams, request.params, reply, 'params')
      const body = params && parseInput(CommsContactListMembersInputSchema, request.body, reply)
      const scope = actor && body && await scopeFor(actor, reply)
      if (!actor || !params || !body || !scope) return reply
      try {
        const result = await change(contacts, actor, scope, params.id, body.recordIds)
        const teamId = selectedTeamIdOf(actor.tenant) ?? scope.teamIds[0]!
        void publishContactChange(deps.realtimeHub, scope.organizationId, teamId).catch(() => {})
        return createApiResponse(CommsContactListMembersResultSchema.parse(result))
      } catch (error) {
        if (helpers.sendKnownError(reply, error)) return reply
        throw error
      }
    })
  }
}
