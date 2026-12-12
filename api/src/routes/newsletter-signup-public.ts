import { NEWSLETTER_SIGNUP_PUBLIC_PATHS, NewsletterSignupFormPublicSchema } from '@nessie/schemas'
import {
  confirmNewsletterSignup,
  loadNewsletterSignupPublicForm,
  newsletterSignupFormPublicView,
  peekNewsletterSignupConfirmation,
  verifyNewsletterSignupToken,
} from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

import { createApiResponse, sendApiError } from '../lib/api.js'
import { rateLimitForRules } from '../services/rate-limit-rules.js'
import { guardAuthRequest } from './auth-rate-limit.js'
import { issuePublicFormChallenge } from '../services/comms/public-forms/challenge.js'
import { subscribeToNewsletterForm, type NewsletterSubscribeAnswer } from '../services/comms/newsletter/signup-public.js'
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
 * The addresses a signup form names (docs/standards/newsletter-signup-forms.md,
 * `NEWSLETTER_SIGNUP_PUBLIC_PATHS`). The snippet is pasted into
 * somebody else's website, so the form read and the script's submit answer any
 * origin — and only they do: their CORS is the route's own over the API's
 * single registration, which every other route still answers by its own
 * allow-list. No session is read; nothing here answers more than the person
 * at the form already knows. The plumbing is every public form's
 * (`public-form-routes.ts`).
 */

/** A submit is a handful of short fields. */
const SIGNUP_BODY_BYTES = 16 * 1024

export type NewsletterSignupPublicOptions = PublicFormRouteOptions

export const registerNewsletterSignupPublicRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  options: NewsletterSignupPublicOptions = {},
): void => {
  const { authSecret, prisma } = deps
  const protection = publicFormProtectionDeps(deps, options)
  const subscribe = (request: FastifyRequest, formId: string | null, body: unknown) =>
    subscribeToNewsletterForm(protection, {
      adminOrigin: commsAdminBaseUrl(deps.config),
      body,
      formId,
      headers: { origin: request.headers.origin, referer: request.headers.referer },
      ip: request.ip,
    })
  const seen = publicFormSeen(deps, 'signup')
  const json = (reply: FastifyReply, answer: NewsletterSubscribeAnswer): FastifyReply =>
    reply.header('cache-control', 'no-store').send(answer.result)

  // The form parser is this scope's alone: what a site's own `<form>` posts.
  app.register(async (scope) => {
    scope.addContentTypeParser('application/x-www-form-urlencoded', { bodyLimit: SIGNUP_BODY_BYTES, parseAs: 'string' },
      (_request, body, done) => { done(null, Object.fromEntries(new URLSearchParams(String(body)))) })

    scope.get<{ Params: { id: string } }>(
      '/api/newsletter/forms/:id/public',
      { config: { cors: ANY_SITE, public: true } },
      async (request, reply) => {
        const params = FormParams.safeParse(request.params)
        const form = params.success ? await loadNewsletterSignupPublicForm(prisma, params.data.id) : null
        reply.header('cache-control', 'no-store')
        if (!form) return sendApiError(reply, 404, 'NEWSLETTER_FORM_NOT_FOUND', 'Signup form not found')
        return createApiResponse(NewsletterSignupFormPublicSchema.parse(newsletterSignupFormPublicView(form)))
      },
    )

    // The proof of work a script solves before it posts: a page with the form fetches one, so any site may.
    scope.get<{ Params: { id: string } }>(
      '/api/newsletter/forms/:id/challenge',
      { config: { cors: ANY_SITE, public: true } },
      async (request, reply) => {
        // It writes where the form is live, so a place asks for only so many.
        if (!await guardAuthRequest(deps.rateLimiter,
          rateLimitForRules(deps.config.api.rateLimit, 'newsletterChallengeIp'), request, reply)) return reply
        const params = FormParams.safeParse(request.params)
        const form = params.success
          ? await prisma.newsletterSignupForm.findUnique({ where: { id: params.data.id }, select: { id: true } })
          : null
        reply.header('cache-control', 'no-store')
        if (!form) return sendApiError(reply, 404, 'NEWSLETTER_FORM_NOT_FOUND', 'Signup form not found')
        // The script asks for one as the page loads, so a page view is enough to say where the form is live.
        await seen(request, form.id)
        return issuePublicFormChallenge(authSecret, form.id)
      },
    )

    // Answered by the CORS hook before it runs; declared so this path's preflight is this route's, not the API's.
    scope.options('/api/newsletter/subscribe/post-json', { config: { cors: ANY_SITE, public: true } },
      async (_request, reply) => reply.code(204).send())

    scope.post('/api/newsletter/subscribe/post-json',
      { bodyLimit: SIGNUP_BODY_BYTES, config: { cors: ANY_SITE, public: true } },
      async (request, reply) => {
        const formId = publicFormIdOf(request.query)
        await seen(request, formId)
        return json(reply, await subscribe(request, formId, request.body))
      })

    // JSONP, for the sites that call Mailchimp's `post-json?c=?`; without a callback it is the JSON answer.
    scope.get('/api/newsletter/subscribe/post-json', { config: { cors: ANY_SITE, public: true } },
      async (request, reply) => {
        const { c: callback, ...fields } = publicFormFields(request.query)
        if (callback !== undefined && (typeof callback !== 'string' || !PUBLIC_FORM_CALLBACK.test(callback))) {
          return sendApiError(reply, 400, 'VALIDATION_ERROR', 'The callback is not a name', 'c')
        }
        await seen(request, publicFormIdOf(request.query))
        const answer = await subscribe(request, publicFormIdOf(request.query), fields)
        if (callback === undefined) return json(reply, answer)
        return sendPublicFormJsonp(reply, callback, answer.result)
      })

    // A site's plain `<form>` with no script: the answer is the hosted page that says it.
    scope.post('/api/newsletter/subscribe/post', { bodyLimit: SIGNUP_BODY_BYTES, config: { public: true } },
      async (request, reply) => {
        const formId = publicFormIdOf(request.query)
        if (!formId) return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Say which form this is', 'f')
        await seen(request, formId)
        const answer = await subscribe(request, formId, request.body)
        const admin = commsAdminBaseUrl(deps.config)
        const where = new URL(`${admin}${answer.outcome.kind === 'accepted'
          ? NEWSLETTER_SIGNUP_PUBLIC_PATHS.sentPage(formId) : NEWSLETTER_SIGNUP_PUBLIC_PATHS.page(formId)}`)
        if (answer.outcome.kind === 'accepted') {
          where.searchParams.set('email', answer.outcome.email)
          if (answer.outcome.already) where.searchParams.set('already', '1')
        } else {
          where.searchParams.set('error', answer.outcome.error)
          if (answer.outcome.field) where.searchParams.set('field', answer.outcome.field)
        }
        return reply.code(303).header('location', where.toString()).header('cache-control', 'no-store').send()
      })

    scope.get<{ Params: { token: string } }>(
      '/api/newsletter/subscribe/confirm/:token',
      { config: { public: true } },
      async (request, reply) => {
        const signupId = verifyNewsletterSignupToken(request.params.token, authSecret)
        // A link checker's HEAD is told where the link leads and confirms nobody.
        const standing = !signupId ? null : request.method === 'GET'
          ? await confirmNewsletterSignup(prisma, signupId)
          : await peekNewsletterSignupConfirmation(prisma, signupId)
        reply.header('cache-control', 'no-store')
        if (!standing) {
          return sendApiError(reply, 404, 'NEWSLETTER_SIGNUP_LINK_INVALID', 'This link is not valid')
        }
        const admin = commsAdminBaseUrl(deps.config)
        if (standing.outcome === 'expired') {
          return reply.code(302).header('location', `${admin}${NEWSLETTER_SIGNUP_PUBLIC_PATHS.invalidPage(standing.formId)}`)
            .send()
        }
        if (standing.redirectUrl) return reply.code(302).header('location', standing.redirectUrl).send()
        const landing = new URL(`${admin}${NEWSLETTER_SIGNUP_PUBLIC_PATHS.confirmedPage(standing.formId)}`)
        landing.searchParams.set('email', standing.email)
        return reply.code(302).header('location', landing.toString()).send()
      },
    )
  })
}
