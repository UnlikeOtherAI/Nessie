import { CONTACT_FORM_PUBLIC_PATHS, ContactFormPublicSchema } from '@nessie/schemas'
import {
  confirmContactFormMarketing,
  contactFormPublicView,
  loadContactFormPublicForm,
  peekContactFormMarketingConfirmation,
  verifyContactFormMarketingToken,
} from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

import { createApiResponse, sendApiError } from '../lib/api.js'
import { submitContactForm, type ContactFormSubmitAnswer } from '../services/comms/contact-forms/public.js'
import { issuePublicFormChallenge } from '../services/comms/public-forms/challenge.js'
import { rateLimitForRules } from '../services/rate-limit-rules.js'
import { guardAuthRequest } from './auth-rate-limit.js'
import { commsAdminBaseUrl } from '../services/comms/oauth-config.js'
import {
  PUBLIC_FORM_ANY_SITE as ANY_SITE,
  PUBLIC_FORM_CALLBACK,
  PublicFormParams as FormParams,
  publicFormFields,
  publicFormIdOf,
  publicFormProtectionDeps,
  publicFormSeen,
  sendPublicFormJsonp,
  type PublicFormRouteOptions,
} from './public-form-routes.js'
import type { RouteDeps } from './types.js'

/**
 * The addresses a contact form names (docs/standards/contact-forms.md,
 * `CONTACT_FORM_PUBLIC_PATHS`), on the plumbing every public form shares
 * (`public-form-routes.ts`): the form read, the challenge and the script's
 * post answer any site without credentials, and nothing else here does. No
 * session is read; nothing answers more than the person at the form knows.
 */

/** A submit with a message: five thousand characters and a handful of other fields. */
const CONTACT_BODY_BYTES = 64 * 1024

/** A plain form's body, keeping every value of a field posted more than once (`checkboxes`). */
const formBody = (body: string): Record<string, string | string[]> => {
  const fields: Record<string, string | string[]> = {}
  for (const [key, value] of new URLSearchParams(body)) {
    const had = fields[key]
    fields[key] = had === undefined ? value : Array.isArray(had) ? [...had, value] : [had, value]
  }
  return fields
}

export const registerContactFormPublicRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  options: PublicFormRouteOptions = {},
): void => {
  const { authSecret, prisma } = deps
  const protection = publicFormProtectionDeps(deps, options)
  const admin = () => commsAdminBaseUrl(deps.config)
  const submit = (request: FastifyRequest, formId: string | null, body: unknown) => submitContactForm(protection, {
    adminOrigin: admin(),
    body,
    formId,
    headers: { origin: request.headers.origin, referer: request.headers.referer },
    ip: request.ip,
  })
  const seen = publicFormSeen(deps, 'contact')
  const json = (reply: FastifyReply, answer: ContactFormSubmitAnswer): FastifyReply =>
    reply.header('cache-control', 'no-store').send(answer.result)
  const notFound = (reply: FastifyReply): FastifyReply =>
    sendApiError(reply, 404, 'CONTACT_FORM_NOT_FOUND', 'Contact form not found')

  app.register(async (scope) => {
    scope.addContentTypeParser('application/x-www-form-urlencoded', { bodyLimit: CONTACT_BODY_BYTES, parseAs: 'string' },
      (_request, body, done) => { done(null, formBody(String(body))) })

    scope.get<{ Params: { id: string } }>('/api/contact/forms/:id/public', { config: { cors: ANY_SITE, public: true } },
      async (request, reply) => {
        const params = FormParams.safeParse(request.params)
        const form = params.success ? await loadContactFormPublicForm(prisma, params.data.id) : null
        reply.header('cache-control', 'no-store')
        if (!form) return notFound(reply)
        return createApiResponse(ContactFormPublicSchema.parse(contactFormPublicView(form)))
      })

    // The proof of work a script solves before it posts; a page with the form fetches one as it loads.
    scope.get<{ Params: { id: string } }>('/api/contact/forms/:id/challenge', { config: { cors: ANY_SITE, public: true } },
      async (request, reply) => {
        // It writes where the form is live, so a place asks for only so many.
        if (!await guardAuthRequest(deps.rateLimiter,
          rateLimitForRules(deps.config.api.rateLimit, 'contactChallengeIp'), request, reply)) return reply
        const params = FormParams.safeParse(request.params)
        const form = params.success
          ? await prisma.contactForm.findUnique({ where: { id: params.data.id }, select: { id: true } })
          : null
        reply.header('cache-control', 'no-store')
        if (!form) return notFound(reply)
        await seen(request, form.id)
        return issuePublicFormChallenge(authSecret, form.id)
      })

    // Answered by the CORS hook before it runs; declared so this path's preflight is this route's, not the API's.
    scope.options('/api/contact/post-json', { config: { cors: ANY_SITE, public: true } },
      async (_request, reply) => reply.code(204).send())

    scope.post('/api/contact/post-json', { bodyLimit: CONTACT_BODY_BYTES, config: { cors: ANY_SITE, public: true } },
      async (request, reply) => {
        const formId = publicFormIdOf(request.query)
        await seen(request, formId)
        return json(reply, await submit(request, formId, request.body))
      })

    // JSONP, for a site that calls the address as Mailchimp's `post-json?c=?`; without a callback it is JSON.
    scope.get('/api/contact/post-json', { config: { cors: ANY_SITE, public: true } }, async (request, reply) => {
      const { c: callback, ...fields } = publicFormFields(request.query)
      if (callback !== undefined && (typeof callback !== 'string' || !PUBLIC_FORM_CALLBACK.test(callback))) {
        return sendApiError(reply, 400, 'VALIDATION_ERROR', 'The callback is not a name', 'c')
      }
      const formId = publicFormIdOf(request.query)
      await seen(request, formId)
      const answer = await submit(request, formId, fields)
      return callback === undefined ? json(reply, answer) : sendPublicFormJsonp(reply, callback, answer.result)
    })

    // A site's plain `<form>` with no script: the answer is the form's own page, or the hosted one that says it.
    scope.post('/api/contact/post', { bodyLimit: CONTACT_BODY_BYTES, config: { public: true } }, async (request, reply) => {
      const formId = publicFormIdOf(request.query)
      if (!formId) return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Say which form this is', 'f')
      await seen(request, formId)
      const answer = await submit(request, formId, request.body)
      const { outcome } = answer
      const where = outcome.kind === 'accepted' && outcome.redirectUrl
        ? new URL(outcome.redirectUrl)
        : new URL(`${admin()}${outcome.kind === 'accepted'
          ? CONTACT_FORM_PUBLIC_PATHS.sentPage(formId) : CONTACT_FORM_PUBLIC_PATHS.page(formId)}`)
      if (outcome.kind === 'refused') {
        where.searchParams.set('error', outcome.error)
        if (outcome.field) where.searchParams.set('field', outcome.field)
      } else if (!outcome.redirectUrl) {
        where.searchParams.set('email', outcome.email)
      }
      return reply.code(303).header('location', where.toString()).header('cache-control', 'no-store').send()
    })

    // The marketing confirmation email's link. A link checker's HEAD is told where it leads and confirms nothing.
    scope.get<{ Params: { token: string } }>('/api/contact/confirm/:token', { config: { public: true } },
      async (request, reply) => {
        const submissionId = verifyContactFormMarketingToken(request.params.token, authSecret)
        const standing = !submissionId ? null : request.method === 'GET'
          ? await confirmContactFormMarketing(prisma, submissionId)
          : await peekContactFormMarketingConfirmation(prisma, submissionId)
        reply.header('cache-control', 'no-store')
        if (!standing) return sendApiError(reply, 404, 'CONTACT_FORM_SUBMISSION_NOT_FOUND', 'This link is not valid')
        if (standing.outcome === 'lapsed') {
          return reply.code(302).header('location', `${admin()}${CONTACT_FORM_PUBLIC_PATHS.invalidPage(standing.formId)}`)
            .send()
        }
        const landing = new URL(`${admin()}${CONTACT_FORM_PUBLIC_PATHS.confirmedPage(standing.formId)}`)
        landing.searchParams.set('email', standing.email)
        return reply.code(302).header('location', landing.toString()).send()
      })
  })
}
