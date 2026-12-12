import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import { resolveBoardSourceAdapter } from '@nessie/board-sources'
import { sendApiError } from '../../lib/api.js'
import { hashToken } from './oauth-state.js'

/** A top-level POST keeps the browser proof out of URLs and out of the provider's origin. */
export const registerTrelloBrowserLaunch = (app: FastifyInstance, prisma: PrismaClient, callback: string): void => {
  app.register(async scope => {
    scope.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 512 },
      (_request, body, done) => done(null, new URLSearchParams(String(body))))
    scope.post('/api/board-sources/connections/trello/launch', { config: { public: true } }, async (request, reply) => {
      const form = request.body
      const state = form instanceof URLSearchParams ? form.get('state') : null
      const proof = form instanceof URLSearchParams ? form.get('proof') : null
      if (!state || !proof || !/^[a-f0-9]{64}$/.test(proof)) {
        return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid sign-in request.')
      }
      const row = await prisma.ephemeralAuthToken.findFirst({
        where: { kind: 'board_source_oauth_state', lookupKey: state, subjectId: 'trello', expiresAt: { gt: new Date() } },
        select: { payload: true },
      })
      const grant = row?.payload as { openerOrigin?: string; trelloChallenge?: string } | null
      // A no-referrer admin document sends an opaque Origin on form navigation.
      // The authenticated confirmation already bound the private preimage to its exact origin.
      const origin = request.headers.origin
      if (!grant?.openerOrigin || !origin || (origin !== 'null' && origin !== grant.openerOrigin)
        || grant.trelloChallenge !== hashToken(proof)) {
        return sendApiError(reply, 403, 'OAUTH_STATE_INVALID', 'Connection confirmation expired.')
      }
      const oauth = resolveBoardSourceAdapter('trello').auth.oauth
      if (!oauth) return sendApiError(reply, 503, 'PROVIDER_OAUTH_NOT_CONFIGURED', 'Sign-in is unavailable.')
      const authorizeUrl = oauth.buildAuthorizeUrl({ state, redirectUri: callback })
      const privateGrant = JSON.stringify({ state, proof }).replace(/</g, '\\u003c')
      const destination = JSON.stringify(authorizeUrl).replace(/</g, '\\u003c')
      const script = `try {
        sessionStorage.setItem('nessie.board.trello.return', JSON.stringify(${privateGrant}))
        location.replace(${destination})
      } catch { document.body.textContent = 'Connection could not be completed.' }`
      const hash = createHash('sha256').update(script).digest('base64')
      return reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
        .header('Content-Security-Policy', `default-src 'none'; script-src 'sha256-${hash}'; base-uri 'none'; frame-ancestors 'none'`)
        .type('text/html').send(`<!doctype html><meta charset="utf-8"><title>Trello</title><body><script>${script}</script></body>`)
    })
  })
}
