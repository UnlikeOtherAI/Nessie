import { recordStorageTransferUsage } from '@nessie/runtime'
import { NewsletterPublicUnsubscribeRequestSchema, NewsletterPublicUnsubscribeSchema } from '@nessie/schemas'
import {
  isNewsletterAssetMime,
  readNewsletterAsset,
  readNewsletterLink,
  readNewsletterUnsubscribe,
  readOutreachUnsubscribe,
  recordNewsletterClick,
  recordNewsletterOpen,
  resubscribeNewsletterRecipient,
  resubscribeOutreachRecipient,
  unsubscribeNewsletterRecipient,
  unsubscribeOutreachRecipient,
  verifyNewsletterAssetToken,
  verifyNewsletterRecipientToken,
  verifyOutreachRecipientToken,
} from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply } from 'fastify'

import { createApiResponse, sendApiError } from '../lib/api.js'
import { registerContactFormPublicRoutes } from './contact-form-public.js'
import {
  registerNewsletterSignupPublicRoutes,
  type NewsletterSignupPublicOptions,
} from './newsletter-signup-public.js'
import type { RouteDeps } from './types.js'

/**
 * The addresses a sent newsletter names (docs/standards/newsletter.md →
 * "Public addresses"; `NEWSLETTER_PUBLIC_PATHS`). They are reached by mail
 * apps and by people with no session, so each is authenticated by the signed
 * token in its path and by nothing else. A token that does not verify, and
 * one whose row is gone, answer the same `404`: never a hint which.
 *
 * Each does one thing the email's own holder may do — count an open, follow
 * one of the email's links, leave or rejoin a list, load a picture — and
 * answers no more than that holder already knows.
 */

/** A one-pixel transparent GIF. */
const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')

/** A sent email is kept for years; the copy an address names never changes, so neither does the answer. */
const ASSET_CACHE = 'public, max-age=31536000, immutable'

/** What a mail app's own "unsubscribe" posts, in either encoding a browser form has (RFC 8058). */
const ONE_CLICK_FIELD = 'List-Unsubscribe'
const ONE_CLICK_VALUE = 'One-Click'
const FORM_BYTES = 4096

/** A form body, reduced to the one thing it can say here. */
class OneClickForm {
  constructor(readonly asked: boolean) {}
}

const multipartField = (body: Buffer, contentType: string, name: string): string | null => {
  const boundary = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType)
  const marker = boundary?.[1] ?? boundary?.[2]
  if (!marker) return null
  for (const part of body.toString('utf8').split(`--${marker}`)) {
    const [head, ...value] = part.split('\r\n\r\n')
    if (head?.toLowerCase().includes(`name="${name.toLowerCase()}"`)) return value.join('\r\n\r\n').replace(/\r\n$/, '')
  }
  return null
}

export const registerOutboxPixelRoute = (app: FastifyInstance, prisma: RouteDeps['prisma']): void => {
  app.get<{ Params: { token: string } }>('/api/outbox/open/:token', {
    config: { public: true }, exposeHeadRoute: false, logLevel: 'silent',
  }, async (request, reply) => {
    const token = request.params.token
    if (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(token)) {
      const since = new Date(Date.now() - 90 * 86_400_000)
      await prisma.outboxItem.updateMany({ where: { pixelToken: token, firstOpenedAt: null,
        endpoint: { team: { outboxTrackingEnabled: true } },
        OR: [{ status: 'sent', sentAt: { gt: since } }, { status: 'sending', claimedAt: { gt: since } }],
      }, data: { firstOpenedAt: new Date() } })
    }
    return reply.type('image/gif').header('cache-control', 'no-store').send(PIXEL)
  })
}

export const registerNewsletterPublicRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  options: NewsletterSignupPublicOptions = {},
): void => {
  const { authSecret, fileService, prisma } = deps
  const gone = (reply: FastifyReply): FastifyReply => reply.code(404).send()
  const linkInvalid = (reply: FastifyReply): FastifyReply =>
    sendApiError(reply, 404, 'NEWSLETTER_UNSUBSCRIBE_LINK_INVALID', 'This link is not valid')
  const recipientOf = (token: string): string | null => verifyNewsletterRecipientToken(token, authSecret)
  // An outreach email's way out is this page and route too, under its `o:` token (docs/standards/outreach.md).
  const outreachOf = (token: string): string | null => verifyOutreachRecipientToken(token, authSecret)

  registerOutboxPixelRoute(app, prisma)

  app.get<{ Params: { file: string } }>(
    '/api/newsletter/o/:file',
    // No HEAD: a request that only asks whether the picture is there is not a reader's mail app showing it.
    { config: { public: true }, exposeHeadRoute: false, logLevel: 'silent' },
    async (request, reply) => {
      const recipientId = request.params.file.endsWith('.gif') ? recipientOf(request.params.file.slice(0, -4)) : null
      if (!recipientId || await recordNewsletterOpen(prisma, recipientId) === 'missing') return gone(reply)
      // Never cached: the next time the email is opened must ask again to be counted.
      return reply.header('content-type', 'image/gif').header('cache-control', 'no-store').send(PIXEL)
    },
  )

  app.get<{ Params: { index: string; token: string } }>(
    '/api/newsletter/c/:token/:index',
    { config: { public: true } },
    async (request, reply) => {
      const recipientId = recipientOf(request.params.token)
      if (!recipientId || !/^\d{1,4}$/.test(request.params.index)) return gone(reply)
      // The place in the campaign's own link table is all a request can name: this is not a redirector.
      // A link checker's HEAD is told where the link leads and is not counted as somebody pressing it.
      const index = Number(request.params.index)
      const url = request.method === 'GET'
        ? await recordNewsletterClick(prisma, recipientId, index)
        : await readNewsletterLink(prisma, recipientId, index)
      if (!url) return gone(reply)
      return reply.code(302).header('location', url).header('cache-control', 'no-store').send()
    },
  )

  app.get<{ Params: { token: string } }>(
    '/api/newsletter/assets/:token',
    { config: { public: true } },
    async (request, reply) => {
      const startedAt = Date.now()
      const assetId = verifyNewsletterAssetToken(request.params.token, authSecret)
      const asset = assetId ? await readNewsletterAsset(prisma, assetId) : null
      // The type is the one recorded when the copy was made, and only ever a picture's.
      if (!asset || !isNewsletterAssetMime(asset.mime)) return gone(reply)
      const opened = await fileService.openStream(asset.attachmentId, asset.organizationId)
      if (!opened) return gone(reply)
      reply.header('content-type', asset.mime)
      reply.header('x-content-type-options', 'nosniff')
      reply.header('cache-control', ASSET_CACHE)
      void recordStorageTransferUsage(prisma, {
        attribution: { organizationId: asset.organizationId, actorId: 'public', actorType: 'system' },
        bytes: Number(opened.attachment.sizeBytes),
        latencyMs: Date.now() - startedAt,
        metadata: { attachmentId: opened.attachment.id, source: 'api.newsletter.asset' },
        operation: 'download',
      }).catch(() => undefined)
      return reply.send(opened.stream)
    },
  )

  // The form parsers are this scope's alone: no other route of the API takes a form body.
  app.register(async (scope) => {
    scope.addContentTypeParser('application/x-www-form-urlencoded', { bodyLimit: FORM_BYTES, parseAs: 'string' },
      (_request, body, done) => {
        done(null, new OneClickForm(new URLSearchParams(String(body)).get(ONE_CLICK_FIELD) === ONE_CLICK_VALUE))
      })
    // Uploads have their own reader for this type elsewhere; here it is only ever the one-field form.
    if (scope.hasContentTypeParser('multipart/form-data')) scope.removeContentTypeParser('multipart/form-data')
    scope.addContentTypeParser('multipart/form-data', { bodyLimit: FORM_BYTES, parseAs: 'buffer' },
      (request, body, done) => {
        const field = multipartField(body as Buffer, String(request.headers['content-type'] ?? ''), ONE_CLICK_FIELD)
        done(null, new OneClickForm(field === ONE_CLICK_VALUE))
      })

    scope.get<{ Params: { token: string } }>(
      '/api/newsletter/unsubscribe/:token',
      { config: { public: true } },
      async (request, reply) => {
        const outreachId = outreachOf(request.params.token)
        const recipientId = outreachId ? null : recipientOf(request.params.token)
        const view = outreachId ? await readOutreachUnsubscribe(prisma, outreachId)
          : recipientId ? await readNewsletterUnsubscribe(prisma, recipientId) : null
        if (!view) return linkInvalid(reply)
        reply.header('cache-control', 'no-store')
        return createApiResponse(NewsletterPublicUnsubscribeSchema.parse(view))
      },
    )

    scope.post<{ Params: { token: string } }>(
      '/api/newsletter/unsubscribe/:token',
      { config: { public: true } },
      async (request, reply) => {
        const outreachId = outreachOf(request.params.token)
        const recipientId = outreachId ? null : recipientOf(request.params.token)
        if (!outreachId && !recipientId) return linkInvalid(reply)
        // A mail app's own button leaves the list the email was sent to; the page says which and why.
        const written = NewsletterPublicUnsubscribeRequestSchema.safeParse(request.body)
        const choice = request.body instanceof OneClickForm
          ? (request.body.asked ? { reason: null, scope: 'list' as const } : null)
          : (written.success ? written.data : null)
        if (!choice) return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Say what to unsubscribe from', 'body')
        const view = outreachId
          ? await unsubscribeOutreachRecipient(prisma, { reason: choice.reason, recipientId: outreachId })
          : recipientId ? await unsubscribeNewsletterRecipient(prisma, { ...choice, recipientId }) : null
        if (!view) return linkInvalid(reply)
        reply.header('cache-control', 'no-store')
        return createApiResponse(NewsletterPublicUnsubscribeSchema.parse(view))
      },
    )

    scope.post<{ Params: { token: string } }>(
      '/api/newsletter/unsubscribe/:token/resubscribe',
      { config: { public: true } },
      async (request, reply) => {
        const outreachId = outreachOf(request.params.token)
        const recipientId = outreachId ? null : recipientOf(request.params.token)
        const view = outreachId ? await resubscribeOutreachRecipient(prisma, outreachId)
          : recipientId ? await resubscribeNewsletterRecipient(prisma, recipientId) : null
        if (!view) return linkInvalid(reply)
        reply.header('cache-control', 'no-store')
        return createApiResponse(NewsletterPublicUnsubscribeSchema.parse(view))
      },
    )
  })

  registerNewsletterSignupPublicRoutes(app, deps, options)
  // A contact form's addresses share the signup forms' plumbing and protection.
  registerContactFormPublicRoutes(app, deps, options)
}
