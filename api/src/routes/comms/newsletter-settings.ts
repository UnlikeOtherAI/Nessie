import { canReadSpace } from '@nessie/knowledge'
import {
  NewsletterAgentsResponseSchema,
  NewsletterConsentUpdateSchema,
  NewsletterListAgentUpdateSchema,
  NewsletterRecordStandingSchema,
  NewsletterSendersResponseSchema,
  NewsletterSettingsSchema,
  NewsletterSettingsUpdateSchema,
  NewsletterTemplateCreateSchema,
  NewsletterTemplateSchema,
  NewsletterTemplatesResponseSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  listNewsletterAgents,
  listNewsletterSenders,
  listNewsletterTemplates,
  NewsletterError,
  readNewsletterSettings,
} from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput } from '../../lib/api.js'
import { readRecordStanding, setRecordConsent } from '../../services/comms/newsletter/consent.js'
import {
  deleteTemplate,
  removeSuppression,
  saveTemplate,
  setListAgent,
  updateSettings,
} from '../../services/comms/newsletter/service.js'
import { createKnowledgeAccess } from '../knowledge-base-access.js'
import type { RouteDeps } from '../types.js'
import {
  NEWSLETTER_ROOT,
  NewsletterDeleteSchema,
  NewsletterIdParams,
  type NewsletterRouteContext,
} from './newsletter-context.js'

/**
 * What a team's newsletters share and what its pickers offer
 * (docs/standards/newsletter.md): saved designs, the settings, the mailboxes
 * the caller may send through, the agents that may follow up, a CRM record's
 * standing and marketing consent, and the one row of the skip list a person
 * may lift.
 */

const ListParams = z.object({ listId: z.string().uuid() }).strict()
/** A CRM's own id for a record, as a contact list member carries it. */
const RecordParams = z.object({ recordId: z.string().min(1).max(200) }).strict()

export const registerCommsNewsletterSettingsRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  context: NewsletterRouteContext,
): void => {
  const { prisma } = deps
  const documents = createKnowledgeAccess(deps)

  /**
   * Naming a folder as the team's pictures folder is what lets its pictures
   * be shown to the world, so the person naming it must be able to open it:
   * a folder they cannot read answers exactly as one that does not exist.
   */
  const requireReadableFolder = async (actor: AuthorizedActionContext, spaceId: string): Promise<void> => {
    const space = await documents.provider.getSpace(actor.tenant.organizationId, spaceId)
    if (!space || !canReadSpace(space, await documents.buildViewer(actor))) {
      throw new NewsletterError('NEWSLETTER_PICTURES_FOLDER_NOT_FOUND', 'Folder not found')
    }
  }

  app.get(`${NEWSLETTER_ROOT}/templates`, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    if (!actor) return reply
    const scope = await context.optionalScopeFor(actor)
    return createApiResponse(NewsletterTemplatesResponseSchema.parse({
      templates: scope ? await listNewsletterTemplates(prisma, scope) : [],
    }))
  })

  app.post(`${NEWSLETTER_ROOT}/templates`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const body = actor && parseInput(NewsletterTemplateCreateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !body || !scope) return reply
    try {
      const template = await saveTemplate(prisma, actor, scope, body)
      return reply.code(201).send(createApiResponse(NewsletterTemplateSchema.parse(template)))
    } catch (error) { return context.fail(reply, error) }
  })

  app.delete(`${NEWSLETTER_ROOT}/templates/:id`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const body = params && parseInput(NewsletterDeleteSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      await deleteTemplate(prisma, actor, scope, params.id)
      return reply.code(204).send()
    } catch (error) { return context.fail(reply, error) }
  })

  app.get(`${NEWSLETTER_ROOT}/settings`, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const scope = actor && await context.scopeFor(actor, reply)
    if (!actor || !scope) return reply
    return createApiResponse(NewsletterSettingsSchema.parse(await readNewsletterSettings(prisma, scope)))
  })

  app.put(`${NEWSLETTER_ROOT}/settings`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const body = actor && parseInput(NewsletterSettingsUpdateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !body || !scope) return reply
    try {
      if (body.picturesFolder) await requireReadableFolder(actor, body.picturesFolder.spaceId)
      return createApiResponse(NewsletterSettingsSchema.parse(
        await updateSettings(prisma, actor, scope, body, deps.mcpSecretStore),
      ))
    } catch (error) { return context.fail(reply, error) }
  })

  app.put(`${NEWSLETTER_ROOT}/settings/list-agents/:listId`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(ListParams, request.params, reply, 'params')
    const body = params && parseInput(NewsletterListAgentUpdateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(NewsletterSettingsSchema.parse(
        await setListAgent(prisma, actor, scope, params.listId, body.agentId),
      ))
    } catch (error) { return context.fail(reply, error) }
  })

  app.get(`${NEWSLETTER_ROOT}/senders`, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    if (!actor) return reply
    const scope = await context.optionalScopeFor(actor)
    return createApiResponse(NewsletterSendersResponseSchema.parse({
      senders: scope ? await listNewsletterSenders(prisma, scope) : [],
    }))
  })

  app.get(`${NEWSLETTER_ROOT}/agents`, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    if (!actor) return reply
    const scope = await context.optionalScopeFor(actor)
    return createApiResponse(NewsletterAgentsResponseSchema.parse({
      agents: scope ? await listNewsletterAgents(prisma, scope) : [],
    }))
  })

  app.get(`${NEWSLETTER_ROOT}/records/:recordId`, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const params = actor && parseInput(RecordParams, request.params, reply, 'params')
    const scope = actor && params && await context.scopeFor(actor, reply)
    if (!actor || !params || !scope) return reply
    return createApiResponse(NewsletterRecordStandingSchema.parse(
      await readRecordStanding(context.contacts, actor, scope, params.recordId),
    ))
  })

  // A colleague recording the person's marketing consent, as themselves, in the CRM.
  app.put(`${NEWSLETTER_ROOT}/records/:recordId/consent`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(RecordParams, request.params, reply, 'params')
    const body = params && parseInput(NewsletterConsentUpdateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(NewsletterRecordStandingSchema.parse(
        await setRecordConsent(context.contacts, actor, scope, params.recordId, body),
      ))
    } catch (error) { return context.fail(reply, error) }
  })

  app.delete(`${NEWSLETTER_ROOT}/suppressions/:id`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const body = params && parseInput(NewsletterDeleteSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      await removeSuppression(prisma, actor, scope, params.id)
      return reply.code(204).send()
    } catch (error) { return context.fail(reply, error) }
  })
}
