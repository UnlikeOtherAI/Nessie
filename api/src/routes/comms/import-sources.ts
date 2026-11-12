import { createMcpSecretResolver } from '@nessie/mcp-manage'
import {
  CommsImportSourceChoicesSchema,
  CommsImportSourceProviderSchema,
  CommsImportSourceSessionSchema,
  CommsImportSourceStartSchema,
  CommsImportSourcesSchema,
  type AuthorizedActionContext,
  type CommsImportSourceProvider,
} from '@nessie/schemas'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { PublicOriginConfigError, resolvePublicOrigin } from '../../lib/public-origin.js'
import { visibleCommsTeamIds } from '../../services/comms/access.js'
import { CustomerImportError } from '../../services/comms/customer-import/errors.js'
import { listHubSpotContactLists } from '../../services/comms/import-sources/hubspot.js'
import type { ImportSourceFetch } from '../../services/comms/import-sources/http.js'
import { exchangeLinkedinCode, linkedinAuthorizeUrl } from '../../services/comms/import-sources/linkedin.js'
import { exchangeMailchimpCode, listMailchimpAudiences, mailchimpAuthorizeUrl } from '../../services/comms/import-sources/mailchimp.js'
import { hubSpotImportState, hubSpotImportToken } from '../../services/comms/import-sources/remote-sources.js'
import {
  authorizeImportSourceSession,
  claimImportSourceSession,
  failImportSourceSession,
  importSourceAccount,
  importSourceSessionView,
  loadOwnImportSourceSession,
  openImportSourceSession,
  startImportSourceSession,
} from '../../services/comms/import-sources/sessions.js'
import { requireMailMutationRequest } from '../connected-mail.js'
import type { RouteDeps } from '../types.js'
import { bindOutboundOAuth } from '../../services/outbound-oauth-binding.js'
import { registerBoundOAuthCallback } from '../outbound-oauth-callback.js'
import { generateOAuthStateToken } from './oauth-config.js'

/**
 * Where an import can read people from besides a file
 * (docs/standards/comms-contact-lists.md → "Import sources"). Mailchimp and
 * LinkedIn are a sign-in that lasts one import; HubSpot is the team's own
 * connection. Every route is a person's, for the team they are in.
 */

/** The app this instance registered with each service; absent, the source is not offered. */
export type ImportSourceApps = Record<CommsImportSourceProvider, { clientId: string; clientSecret: string } | null>

export const readImportSourceApps = (env: NodeJS.ProcessEnv): ImportSourceApps => {
  const app = (id: string | undefined, secret: string | undefined) =>
    id?.trim() && secret?.trim() ? { clientId: id.trim(), clientSecret: secret.trim() } : null
  return {
    mailchimp: app(env.NESSIE_MAILCHIMP_CLIENT_ID, env.NESSIE_MAILCHIMP_CLIENT_SECRET),
    linkedin: app(env.NESSIE_LINKEDIN_CLIENT_ID, env.NESSIE_LINKEDIN_CLIENT_SECRET),
  }
}

const ProviderParams = z.object({ provider: CommsImportSourceProviderSchema }).strict()
const IdParams = z.object({ id: z.string().uuid() }).strict()
const Empty = z.object({}).strict()

/**
 * The page the service sends the person's browser back to. Constant, with no
 * address taken from the request: it closes itself, and says so where a
 * browser will not let it. The waiting dialog reads the outcome from the
 * session, never from this page.
 */
const CALLBACK_PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Nessie</title></head>
<body style="font:14px system-ui;padding:2rem">
<p>You can close this window and go back to Nessie.</p>
<script>window.close()</script>
</body></html>`

export const registerCommsImportSourceRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  options: { apps: ImportSourceApps; fetchImpl?: ImportSourceFetch },
): void => {
  const { config, encryptionKeyRing, prisma } = deps
  const { apps, fetchImpl } = options
  const secretResolver = createMcpSecretResolver(prisma, encryptionKeyRing)

  /** A signed-in person in a Clients team, or null with the reply sent. */
  const personFor = async (request: FastifyRequest, reply: FastifyReply, mutation = false) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return null
    if (mutation && !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return null
    const [teamId] = await visibleCommsTeamIds(prisma, actor)
    if (!teamId) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
      return null
    }
    reply.header('Cache-Control', 'no-store')
    return { actor, teamId }
  }
  const answer = async (reply: FastifyReply, operation: () => Promise<unknown>) => {
    try { return await operation() } catch (error) {
      if (error instanceof CustomerImportError) return sendApiError(reply, error.status, error.code, error.message)
      throw error
    }
  }

  app.get('/api/comms/import-sources', async (request, reply) => {
    const person = await personFor(request, reply)
    if (!person) return reply
    return createApiResponse(CommsImportSourcesSchema.parse({
      mailchimp: { available: apps.mailchimp !== null },
      linkedin: { available: apps.linkedin !== null },
      hubspot: await hubSpotImportState(prisma, person.actor, person.teamId),
      text: { available: deps.sharedModelClient !== null },
    }))
  })

  app.post('/api/comms/import-sources/:provider/connect', async (request, reply) => {
    const person = await personFor(request, reply, true)
    const params = person && parseInput(ProviderParams, request.params, reply, 'params')
    if (!person || !params || !parseInput(Empty, request.body ?? {}, reply)) return reply
    const registered = apps[params.provider]
    if (!registered) {
      return sendApiError(reply, 503, 'IMPORT_SOURCE_NOT_CONFIGURED', 'This source is not set up on this server')
    }
    let redirectUri: string
    try {
      redirectUri = `${resolvePublicOrigin(request, config)}/api/comms/import-sources/${params.provider}/callback`
    } catch (error) {
      if (!(error instanceof PublicOriginConfigError)) throw error
      return sendApiError(reply, 500, 'PUBLIC_ORIGIN_NOT_CONFIGURED',
        'The server cannot determine its public origin; set NESSIE_API_PUBLIC_URL')
    }
    const stateToken = generateOAuthStateToken()
    await bindOutboundOAuth(deps, request, reply, person.actor, stateToken, new URL(redirectUri).pathname)
    const session = await startImportSourceSession(prisma, {
      actor: person.actor, teamId: person.teamId, provider: params.provider, stateToken, redirectUri,
    })
    const authorize = params.provider === 'mailchimp' ? mailchimpAuthorizeUrl : linkedinAuthorizeUrl
    return createApiResponse(CommsImportSourceStartSchema.parse({
      authorizeUrl: authorize({ clientId: registered.clientId, redirectUri, state: stateToken }),
      sessionId: session.id,
    }))
  })

  // Public return; the shared boundary proves the initiating client before
  // any state is consumed, including declined consent.
  registerBoundOAuthCallback(app, '/api/comms/import-sources/:provider/callback', deps, async (request, reply, query, native) => {
    const page = (): FastifyReply => native ? reply.send(createApiResponse({ completed: true }))
      : reply.header('Cache-Control', 'no-store').type('text/html').send(CALLBACK_PAGE)
    const params = ProviderParams.safeParse(request.params)
    const registered = params.success ? apps[params.data.provider] : null
    if (!params.success || !registered || typeof query.state !== 'string') return page()
    const { provider } = params.data
    const session = await claimImportSourceSession(prisma, { stateToken: query.state, provider })
    if (!session) return page()
    // A service's own description of an error is its text: never stored, logged or shown.
    if (typeof query.error === 'string') {
      const declined = ['access_denied', 'user_cancelled_login', 'user_cancelled_authorize'].includes(query.error)
      await failImportSourceSession(prisma, session.id, declined ? 'denied' : 'provider_error')
      return page()
    }
    if (typeof query.code !== 'string' || !query.code) {
      await failImportSourceSession(prisma, session.id, 'provider_error')
      return page()
    }
    const exchange = {
      ...registered, redirectUri: session.redirectUri, code: query.code, ...(fetchImpl ? { fetchImpl } : {}),
    }
    try {
      if (provider === 'mailchimp') {
        const grant = await exchangeMailchimpCode(exchange)
        await authorizeImportSourceSession(prisma, deps.mcpSecretStore, session.id, {
          accessToken: grant.accessToken, account: { label: grant.account, dataCenter: grant.dataCenter },
        })
      } else {
        const grant = await exchangeLinkedinCode(exchange)
        await authorizeImportSourceSession(prisma, deps.mcpSecretStore, session.id, {
          accessToken: grant.accessToken, account: { label: null, dataCenter: null },
        })
      }
    } catch (error) {
      if (!(error instanceof CustomerImportError)) throw error
      request.log.warn({ provider, code: error.code }, 'An import source sign-in could not be completed')
      await failImportSourceSession(prisma, session.id, 'provider_error')
    }
    return page()
  })

  /** The caller's own session, or null with a 404 sent: an id never confirms somebody else's. */
  const ownSession = async (actor: AuthorizedActionContext, reply: FastifyReply, id: string) => {
    const session = await loadOwnImportSourceSession(prisma, actor, id)
    if (!session) sendApiError(reply, 404, 'NOT_FOUND', 'Sign-in not found')
    return session
  }

  app.get('/api/comms/import-sources/sessions/:id', async (request, reply) => {
    const person = await personFor(request, reply)
    const params = person && parseInput(IdParams, request.params, reply, 'params')
    const session = person && params && await ownSession(person.actor, reply, params.id)
    if (!person || !params || !session) return reply
    return createApiResponse(CommsImportSourceSessionSchema.parse(importSourceSessionView(session)))
  })

  app.get('/api/comms/import-sources/sessions/:id/audiences', async (request, reply) => {
    const person = await personFor(request, reply)
    const params = person && parseInput(IdParams, request.params, reply, 'params')
    if (!person || !params) return reply
    return answer(reply, async () => {
      const { session, accessToken } = await openImportSourceSession({ prisma, secretResolver }, person.actor,
        { sessionId: params.id, provider: 'mailchimp', teamId: person.teamId })
      const { dataCenter } = importSourceAccount(session)
      if (!dataCenter) throw new CustomerImportError(403, 'IMPORT_REMOTE_UNAUTHORIZED', 'The sign-in has ended. Connect again.')
      return createApiResponse(CommsImportSourceChoicesSchema.parse({
        choices: await listMailchimpAudiences({ accessToken, dataCenter, fetchImpl }),
      }))
    })
  })

  app.get('/api/comms/import-sources/hubspot/lists', async (request, reply) => {
    const person = await personFor(request, reply)
    if (!person) return reply
    return answer(reply, async () => createApiResponse(CommsImportSourceChoicesSchema.parse({
      choices: await listHubSpotContactLists({
        accessToken: await hubSpotImportToken({ prisma, encryptionKeyRing }, person.actor, person.teamId), fetchImpl,
      }),
    })))
  })
}
