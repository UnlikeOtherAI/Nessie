import {
  CONTACT_FORM_ROUTES,
  ContactFormCreateSchema,
  ContactFormSchema,
  ContactFormsResponseSchema,
  ContactFormSubmissionPageSchema,
  ContactFormSubmissionQuerySchema,
  ContactFormSubmissionReadSchema,
  ContactFormSubmissionSchema,
  ContactFormUpdateSchema,
} from '@nessie/schemas'
import { listContactForms, readContactForm } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput } from '../../lib/api.js'
import {
  createForm,
  deleteForm,
  deleteSubmission,
  listSubmissions,
  markSubmissionRead,
  readSubmission,
  updateForm,
} from '../../services/comms/contact-forms/service.js'
import type { RouteDeps } from '../types.js'
import { NewsletterDeleteSchema, NewsletterIdParams, type NewsletterRouteContext } from './newsletter-context.js'

/**
 * Clients › Contacts › Contact forms, signed in (docs/standards/contact-forms.md
 * → "Routes"): the team's forms and what they kept. The scope, the change
 * gate and the refusals are the signup forms' — the newsletter route context —
 * so a form of another team answers as a missing one. Nothing here writes a
 * person into the CRM: the worker does, from the submission.
 */

const SubmissionParams = z.object({ id: z.string().uuid(), submissionId: z.string().uuid() }).strict()

export const registerCommsContactFormRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  context: NewsletterRouteContext,
): void => {
  const { prisma } = deps
  const form = CONTACT_FORM_ROUTES.form(':id')
  const submission = CONTACT_FORM_ROUTES.submission(':id', ':submissionId')

  app.get(CONTACT_FORM_ROUTES.forms, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    if (!actor) return reply
    // A person outside every Clients team has no forms, which is an empty answer, not a refusal.
    const scope = await context.optionalScopeFor(actor)
    return createApiResponse(ContactFormsResponseSchema.parse({
      forms: scope ? await listContactForms(prisma, scope) : [],
    }))
  })

  app.post(CONTACT_FORM_ROUTES.forms, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const body = actor && parseInput(ContactFormCreateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !body || !scope) return reply
    try {
      return reply.code(201).send(createApiResponse(ContactFormSchema.parse(
        await createForm(context.contacts, actor, scope, body),
      )))
    } catch (error) { return context.fail(reply, error) }
  })

  app.get(form, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const scope = actor && params && await context.scopeFor(actor, reply)
    if (!actor || !params || !scope) return reply
    try {
      return createApiResponse(ContactFormSchema.parse(await readContactForm(prisma, scope, params.id)))
    } catch (error) { return context.fail(reply, error) }
  })

  app.patch(form, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const body = params && parseInput(ContactFormUpdateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(ContactFormSchema.parse(
        await updateForm(context.contacts, actor, scope, params.id, body),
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
      await deleteForm(prisma, actor, scope, params.id)
      return reply.code(204).send()
    } catch (error) { return context.fail(reply, error) }
  })

  app.get(CONTACT_FORM_ROUTES.submissions(':id'), async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const query = params && parseInput(ContactFormSubmissionQuerySchema, request.query, reply, 'query')
    const scope = actor && query && await context.scopeFor(actor, reply)
    if (!actor || !params || !query || !scope) return reply
    try {
      return createApiResponse(ContactFormSubmissionPageSchema.parse(
        await listSubmissions(prisma, actor, scope, params.id, query),
      ))
    } catch (error) { return context.fail(reply, error) }
  })

  app.get(submission, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const params = actor && parseInput(SubmissionParams, request.params, reply, 'params')
    const scope = actor && params && await context.scopeFor(actor, reply)
    if (!actor || !params || !scope) return reply
    try {
      return createApiResponse(ContactFormSubmissionSchema.parse(
        await readSubmission(prisma, actor, scope, params.id, params.submissionId),
      ))
    } catch (error) { return context.fail(reply, error) }
  })

  // Opening a submission marks it read; there is no way back to unread.
  app.patch(submission, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(SubmissionParams, request.params, reply, 'params')
    const body = params && parseInput(ContactFormSubmissionReadSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(ContactFormSubmissionSchema.parse(
        await markSubmissionRead(prisma, actor, scope, params.id, params.submissionId),
      ))
    } catch (error) { return context.fail(reply, error) }
  })

  app.delete(submission, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(SubmissionParams, request.params, reply, 'params')
    const body = params && parseInput(NewsletterDeleteSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      await deleteSubmission(prisma, actor, scope, params.id, params.submissionId)
      return reply.code(204).send()
    } catch (error) { return context.fail(reply, error) }
  })
}
