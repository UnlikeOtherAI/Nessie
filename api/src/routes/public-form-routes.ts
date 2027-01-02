import type { FastifyCorsOptions } from '@fastify/cors'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { PUBLIC_FORM_LOCATION_UNKNOWN, type PublicFormLocation } from '@nessie/schemas'
import { recordPublicFormSeen, type PublicFormKind } from '@nessie/team-admin'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import type { ManagedChallengeFetch } from '../services/comms/public-forms/managed-challenge.js'
import { publicFormInstallOrigin, type PublicFormProtectionDeps } from '../services/comms/public-forms/protection.js'
import { commsAdminBaseUrl } from '../services/comms/oauth-config.js'
import type { RouteDeps } from './types.js'

/**
 * What every public form's routes share, whichever kind of form they serve
 * (docs/standards/newsletter-signup-forms.md → "Any site may read and post";
 * docs/standards/contact-forms.md): the CORS the form read, the challenge and
 * the script's post answer any site with, the JSONP answer, the form a query
 * names, and the note of where a form is live.
 */

/**
 * Any site may read the form and post to it, without credentials: the answer
 * carries nothing of anybody's session. `content-type` is the one header the
 * script sends that a browser asks about first.
 */
export const PUBLIC_FORM_ANY_SITE: FastifyCorsOptions = {
  allowedHeaders: ['content-type'],
  credentials: false,
  maxAge: 86_400,
  methods: ['GET', 'POST', 'OPTIONS'],
  origin: '*',
}

/** A JSONP callback is a name, never code: Mailchimp's own clients send `c=?` filled in as one. */
export const PUBLIC_FORM_CALLBACK = /^[A-Za-z_$][\w$]{0,63}$/

export const PublicFormParams = z.object({ id: z.string().uuid() }).strict()
const FormQuery = z.object({ f: z.string().uuid() }).passthrough()

/** The form a post's query names (`?f=`), or null. */
export const publicFormIdOf = (query: unknown): string | null => {
  const parsed = FormQuery.safeParse(query)
  return parsed.success ? parsed.data.f : null
}

/** A body or a query as an object; the submit's own schema decides whether it is one a form posts. */
export const publicFormFields = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

export type PublicFormRouteOptions = {
  /** Tests answer for Turnstile and hCaptcha here. */
  challengeFetch?: ManagedChallengeFetch
  /** The API's city database; without one, every place is unknown. */
  locate?: (ip: string) => PublicFormLocation
}

/** What a submit's protection reads, from the API's own deps. */
export const publicFormProtectionDeps = (
  deps: RouteDeps,
  options: PublicFormRouteOptions,
): PublicFormProtectionDeps => {
  const secrets = createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing)
  return {
    authSecret: deps.authSecret,
    locate: options.locate ?? (() => PUBLIC_FORM_LOCATION_UNKNOWN),
    prisma: deps.prisma,
    rateLimiter: deps.rateLimiter,
    resolveSecret: async (ref) => (await secrets.resolve(ref)) ?? null,
    rules: deps.config.api.rateLimit,
    ...(options.challengeFetch ? { fetchImpl: options.challengeFetch } : {}),
  }
}

/**
 * The snippet ran on a real page: the form is live there. Recording it is a
 * by-product of answering the page, so its failure never fails the request.
 */
export const publicFormSeen = (deps: RouteDeps, kind: PublicFormKind) =>
  async (request: FastifyRequest, formId: string | null): Promise<void> => {
    const origin = formId && publicFormInstallOrigin(
      { origin: request.headers.origin, referer: request.headers.referer },
      commsAdminBaseUrl(deps.config),
      process.env.NODE_ENV === 'production',
    )
    if (!formId || !origin) return
    try {
      await recordPublicFormSeen(deps.prisma, kind, formId, origin)
    } catch (error) {
      request.log.warn({ err: error, formId, kind }, 'public form installation not recorded')
    }
  }

/** A submit's answer as JSONP. The comment keeps a byte-sniffing plugin from reading it as anything but a script. */
export const sendPublicFormJsonp = (reply: FastifyReply, callback: string, result: unknown): FastifyReply =>
  reply.header('cache-control', 'no-store').type('application/javascript; charset=utf-8')
    .send(`/**/${callback}(${JSON.stringify(result)});`)
