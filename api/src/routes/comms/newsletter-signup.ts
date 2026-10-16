import {
  NewsletterSignupFormCreateSchema,
  NewsletterSignupFormSchema,
  NewsletterSignupFormsResponseSchema,
  NewsletterSignupFormUpdateSchema,
  NewsletterSignupPageSchema,
  NewsletterSignupPropertiesResponseSchema,
  NewsletterSignupQuerySchema,
  NewsletterSignupSchema,
  NewsletterSignupSettleRequestSchema,
  NewsletterSignupSettleResultSchema,
} from '@nessie/schemas'
import { listNewsletterSignupForms, readNewsletterSignupForm } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput } from '../../lib/api.js'
import {
  createSignupForm,
  deleteSignup,
  deleteSignupForm,
  listSignupProperties,
  listSignups,
  resendSignup,
  updateSignupForm,
} from '../../services/comms/newsletter/signup-service.js'
import { settleNewsletterSignups } from '../../services/comms/newsletter/signup-settle.js'
import type { RouteDeps } from '../types.js'
import {
  NEWSLETTER_ROOT,
  NewsletterDeleteSchema,
  NewsletterIdParams,
  type NewsletterRouteContext,
} from './newsletter-context.js'

/**
 * Clients › Newsletter › Signup forms, signed in (docs/standards/newsletter.md
 * → "Signup forms"): the team's forms, the CRM properties a field may ask for,
 * the people a form staged, and the settle that writes the confirmed ones into
 * the CRM as the person looking. The scope, the change gate and the refusals
 * are every newsletter route's.
 */

const SignupParams = z.object({ id: z.string().uuid(), signupId: z.string().uuid() }).strict()
const EmptySchema = z.object({}).strict()

export const registerCommsNewsletterSignupRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  context: NewsletterRouteContext,
): void => {
  const { prisma } = deps
  const forms = `${NEWSLETTER_ROOT}/forms`
  const form = `${forms}/:id`

  app.get(forms, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    if (!actor) return reply
    // A person outside every Clients team has no forms, which is an empty answer, not a refusal.
    const scope = await context.optionalScopeFor(actor)
    return createApiResponse(NewsletterSignupFormsResponseSchema.parse({
      forms: scope ? await listNewsletterSignupForms(prisma, scope) : [],
    }))
  })

  app.post(forms, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const body = actor && parseInput(NewsletterSignupFormCreateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !body || !scope) return reply
    try {
      const created = await createSignupForm(context.contacts, actor, scope, body)
      return reply.code(201).send(createApiResponse(NewsletterSignupFormSchema.parse(created)))
    } catch (error) { return context.fail(reply, error) }
  })

  app.get(`${forms}/properties`, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const scope = actor && await context.scopeFor(actor, reply)
    if (!actor || !scope) return reply
    try {
      return createApiResponse(NewsletterSignupPropertiesResponseSchema.parse({
        properties: await listSignupProperties(context.contacts, actor, scope),
      }))
    } catch (error) { return context.fail(reply, error) }
  })

  app.post(`${forms}/settle`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply, { emptyBody: true })
    const body = actor && parseInput(NewsletterSignupSettleRequestSchema, request.body ?? {}, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !body || !scope) return reply
    try {
      return createApiResponse(NewsletterSignupSettleResultSchema.parse(
        await settleNewsletterSignups(context.contacts, actor, scope, body.formId ?? null),
      ))
    } catch (error) { return context.fail(reply, error) }
  })

  app.get(form, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const scope = actor && params && await context.scopeFor(actor, reply)
    if (!actor || !params || !scope) return reply
    try {
      return createApiResponse(NewsletterSignupFormSchema.parse(await readNewsletterSignupForm(prisma, scope, params.id)))
    } catch (error) { return context.fail(reply, error) }
  })

  app.patch(form, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const body = params && parseInput(NewsletterSignupFormUpdateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(NewsletterSignupFormSchema.parse(
        await updateSignupForm(context.contacts, actor, scope, params.id, body),
      ))
    } catch (error) { return context.fail(reply, error) }
  })

  app.delete(form, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const body = params && parseInput(NewsletterDeleteSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      await deleteSignupForm(prisma, actor, scope, params.id)
      return reply.code(204).send()
    } catch (error) { return context.fail(reply, error) }
  })

  app.get(`${form}/signups`, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const query = params && parseInput(NewsletterSignupQuerySchema, request.query, reply, 'query')
    const scope = actor && query && await context.scopeFor(actor, reply)
    if (!actor || !params || !query || !scope) return reply
    try {
      return createApiResponse(NewsletterSignupPageSchema.parse(await listSignups(prisma, actor, scope, params.id, query)))
    } catch (error) { return context.fail(reply, error) }
  })

  app.post(`${form}/signups/:signupId/resend`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply, { emptyBody: true })
    const params = actor && parseInput(SignupParams, request.params, reply, 'params')
    const body = params && parseInput(EmptySchema, request.body ?? {}, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(NewsletterSignupSchema.parse(
        await resendSignup(prisma, actor, scope, params.id, params.signupId),
      ))
    } catch (error) { return context.fail(reply, error) }
  })

  app.delete(`${form}/signups/:signupId`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(SignupParams, request.params, reply, 'params')
    const body = params && parseInput(NewsletterDeleteSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      await deleteSignup(prisma, actor, scope, params.id, params.signupId)
      return reply.code(204).send()
    } catch (error) { return context.fail(reply, error) }
  })
}
