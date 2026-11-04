import {
  MessageTemplateCreateSchema,
  MessageTemplateListQuerySchema,
  MessageTemplateResponseSchema,
  MessageTemplatesResponseSchema,
  MessageTemplateUpdateSchema,
  MessageTemplateVariantTranslateSchema,
  MessageTemplateVariantWriteSchema,
} from '@nessie/schemas'
import { listMessageTemplates, readMessageTemplate } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'

import { createApiResponse, parseInput } from '../../lib/api.js'
import {
  createTemplate,
  translateTemplateVariant,
  updateTemplate,
  writeTemplateVariant,
} from '../../services/comms/outreach/templates.js'
import { OUTREACH_ROOT, OutreachIdParams, type OutreachRouteContext } from './outreach-context.js'

/**
 * The team's message templates (docs/standards/outreach.md → "Templates"):
 * every member reads them, the channel's managers and the organisation's
 * owners and admins write them. A wording is saved per channel and language;
 * Translate variant makes another language's wording from the template's own.
 * Submitting a WhatsApp wording for approval is the WhatsApp routes' own.
 */
export const registerCommsOutreachTemplateRoutes = (app: FastifyInstance, context: OutreachRouteContext): void => {
  const { prisma } = context.services
  const template = `${OUTREACH_ROOT}/templates/:id`

  app.get(`${OUTREACH_ROOT}/templates`, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const query = actor && parseInput(MessageTemplateListQuerySchema, request.query, reply, 'query')
    if (!actor || !query) return reply
    const scope = await context.optionalScopeFor(actor)
    return createApiResponse(MessageTemplatesResponseSchema.parse({
      templates: scope ? await listMessageTemplates(prisma, scope, query) : [],
    }))
  })

  app.post(`${OUTREACH_ROOT}/templates`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const body = actor && parseInput(MessageTemplateCreateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !body || !scope) return reply
    try {
      const created = await createTemplate(context.services, actor, scope, body)
      return reply.code(201).send(createApiResponse(MessageTemplateResponseSchema.parse({ template: created })))
    } catch (error) { return context.fail(reply, error) }
  })

  app.get(template, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const params = actor && parseInput(OutreachIdParams, request.params, reply, 'params')
    const scope = actor && params && await context.scopeFor(actor, reply)
    if (!actor || !params || !scope) return reply
    try {
      return createApiResponse(MessageTemplateResponseSchema.parse({
        template: await readMessageTemplate(prisma, scope, params.id),
      }))
    } catch (error) { return context.fail(reply, error) }
  })

  app.patch(template, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(OutreachIdParams, request.params, reply, 'params')
    const body = params && parseInput(MessageTemplateUpdateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(MessageTemplateResponseSchema.parse({
        template: await updateTemplate(context.services, actor, scope, params.id, body),
      }))
    } catch (error) { return context.fail(reply, error) }
  })

  app.put(`${template}/variants`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(OutreachIdParams, request.params, reply, 'params')
    const body = params && parseInput(MessageTemplateVariantWriteSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(MessageTemplateResponseSchema.parse({
        template: await writeTemplateVariant(context.services, actor, scope, params.id, body),
      }))
    } catch (error) { return context.fail(reply, error) }
  })

  app.post(`${template}/variants/translate`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(OutreachIdParams, request.params, reply, 'params')
    const body = params && parseInput(MessageTemplateVariantTranslateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(MessageTemplateResponseSchema.parse({
        template: await translateTemplateVariant(context.services, actor, scope, params.id, body),
      }))
    } catch (error) { return context.fail(reply, error) }
  })
}
