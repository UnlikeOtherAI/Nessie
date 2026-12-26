import { createHash } from 'node:crypto'
import { requestRecord } from '../../lib/request-input.js'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import {
  CommsImportSourceChoicesSchema,
  CommsImportSourceProviderSchema,
  CommsImportSourcesSchema,
} from '@nessie/schemas'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { resolvePublicOrigin } from '../../lib/public-origin.js'
import { visibleCommsTeamIds } from '../../services/comms/access.js'
import { CustomerImportError } from '../../services/comms/customer-import/errors.js'
import { listHubSpotContactLists } from '../../services/comms/import-sources/hubspot.js'
import type { ImportSourceFetch } from '../../services/comms/import-sources/http.js'
import { exchangeLinkedinCode } from '../../services/comms/import-sources/linkedin.js'
import { exchangeMailchimpCode } from '../../services/comms/import-sources/mailchimp.js'
import { hubSpotImportState, hubSpotImportToken } from '../../services/comms/import-sources/remote-sources.js'
import {
  authorizeImportSourceSession,
  claimImportSourceSession,
  failImportSourceSession,
} from '../../services/comms/import-sources/sessions.js'
import { requireMailMutationRequest } from '../connected-mail-route-context.js'
import type { RouteDeps } from '../types.js'
import { connectImportSource, readImportSourceAudiences, readImportSourceSession,
  type ImportSourceApps } from '../../services/comms/import-sources/connect.js'

export { readImportSourceApps } from '../../services/comms/import-sources/connect.js'

/**
 * Where an import can read people from besides a file
 * (docs/standards/comms-contact-lists.md → "Import sources"). Mailchimp and
 * LinkedIn are a sign-in that lasts one import; HubSpot is the team's own
 * connection. Every route is a person's, for the team they are in.
 */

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

const CALLBACK_PAGE_CSP = `default-src 'none'; script-src 'sha256-${
  createHash('sha256').update('window.close()', 'utf8').digest('base64')
}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`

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

  app.get('/api/v1/comms/import-sources', async (request, reply) => {
    const person = await personFor(request, reply)
    if (!person) return reply
    return createApiResponse(CommsImportSourcesSchema.parse({
      mailchimp: { available: apps.mailchimp !== null },
      linkedin: { available: apps.linkedin !== null },
      hubspot: await hubSpotImportState(prisma, person.actor, person.teamId),
      text: { available: deps.sharedModelClient !== null },
    }))
  })

  app.post('/api/v1/comms/import-sources/:provider/connect', async (request, reply) => {
    const person = await personFor(request, reply, true)
    const params = person && parseInput(ProviderParams, request.params, reply, 'params')
    if (!person || !params || !parseInput(Empty, request.body ?? {}, reply)) return reply
    return answer(reply, async () => createApiResponse(await connectImportSource(
      prisma, apps, person.actor, person.teamId, params.provider, () => resolvePublicOrigin(request, config),
    )))
  })

  // Public, and authenticated by the single-use state alone: the person's
  // session may have rotated while they were signing in elsewhere.
  app.get('/api/comms/import-sources/:provider/callback', { config: { public: true } }, async (request, reply) => {
    const page = (): FastifyReply => reply
      .header('Cache-Control', 'no-store')
      .header('Referrer-Policy', 'no-referrer')
      .header('Content-Security-Policy', CALLBACK_PAGE_CSP)
      .type('text/html')
      .send(CALLBACK_PAGE)
    const params = ProviderParams.safeParse(request.params)
    const query = requestRecord.parse(request.query)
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

  app.get('/api/v1/comms/import-sources/sessions/:id', async (request, reply) => {
    const person = await personFor(request, reply)
    const params = person && parseInput(IdParams, request.params, reply, 'params')
    if (!person || !params) return reply
    return answer(reply, async () => createApiResponse(await readImportSourceSession(prisma, person.actor, params.id)))
  })

  app.get('/api/v1/comms/import-sources/sessions/:id/audiences', async (request, reply) => {
    const person = await personFor(request, reply)
    const params = person && parseInput(IdParams, request.params, reply, 'params')
    if (!person || !params) return reply
    return answer(reply, async () => createApiResponse(await readImportSourceAudiences(
      { prisma, secretResolver, fetchImpl }, person.actor, person.teamId, params.id,
    )))
  })

  app.get('/api/v1/comms/import-sources/hubspot/lists', async (request, reply) => {
    const person = await personFor(request, reply)
    if (!person) return reply
    return answer(reply, async () => createApiResponse(CommsImportSourceChoicesSchema.parse({
      choices: await listHubSpotContactLists({
        accessToken: await hubSpotImportToken({ prisma, encryptionKeyRing }, person.actor, person.teamId), fetchImpl,
      }),
    })))
  })
}
